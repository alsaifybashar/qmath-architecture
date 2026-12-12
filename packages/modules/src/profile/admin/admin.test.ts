import { describe, expect, it } from 'vitest';
import type { AdminIdentity } from '@qmath/authz';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createProfileAdmin } from './index.js';

const ADMIN: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['admin-support'] };
const USER = '01JTESTSTVDENTA00000000000';
const ctx = { correlationId: '01JTESTC0RRE1AT10N00000000' };
const T = new Date('2026-12-12T10:00:00Z');
const userRow = (over: Record<string, unknown> = {}) => ({
  user_id: USER, tier: 'free', status: 'active', locale: 'sv', created_at: T, last_active_at: T, erasure_pending: false, ...over,
});

function setup(respond: (text: string) => unknown[] = (text) => (text.includes('from profile.users') ? [userRow()] : [])) {
  const { db, calls } = fakeDb((text) => respond(text));
  const outbox = () => calls.filter((c) => c.text.includes('.outbox')).map((c) => String(c.values[3]));
  return { port: createProfileAdmin(db), calls, outbox };
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error.code;
    throw error;
  }
  throw new Error('expected a problem');
}

describe('profile admin port', () => {
  it('refuses a student identity and a role without admin-support before touching the database', async () => {
    const { port, calls } = setup();
    const student = { adminId: USER, groups: [] } as AdminIdentity;
    const studentClaims = { qmathUserId: USER } as unknown as AdminIdentity;
    const cms: AdminIdentity = { adminId: ADMIN.adminId, groups: ['cms-editor'] };
    for (const who of [student, studentClaims, cms]) {
      expect(await code(port.searchUsers(who, USER))).toBe('FORBIDDEN');
      expect(await code(port.getUser(who, USER))).toBe('FORBIDDEN');
      expect(await code(port.suspendUser(who, USER, ctx))).toBe('FORBIDDEN');
      expect(await code(port.reinstateUser(who, USER, ctx))).toBe('FORBIDDEN');
      expect(await code(port.requestExport(who, USER, ctx))).toBe('FORBIDDEN');
    }
    expect(calls).toHaveLength(0);
  });

  it('lets admin-super through and runs as the module system actor', async () => {
    const { port, calls } = setup();
    await port.getUser({ adminId: ADMIN.adminId, groups: ['admin-super'] }, USER);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('searches by userId or exact email, and ignores anything else', async () => {
    const { port, calls } = setup((text) => (text.includes('admin_user_by_email') ? [{ user_id: USER }] : text.includes('from profile.users') ? [userRow()] : []));
    expect(await port.searchUsers(ADMIN, USER)).toEqual([{ userId: USER, tier: 'free', status: 'active' }]);
    expect(await port.searchUsers(ADMIN, ' a@b.test ')).toHaveLength(1);
    expect(calls.find((c) => c.text.includes('admin_user_by_email'))?.values).toEqual(['a@b.test']);
    expect(await port.searchUsers(ADMIN, 'cus_123')).toEqual([]);
  });

  it('finds nobody for an unknown email', async () => {
    const { port } = setup((text) => (text.includes('admin_user_by_email') ? [{ user_id: null }] : []));
    expect(await port.searchUsers(ADMIN, 'x@y.test')).toEqual([]);
  });

  it('reports a pending erasure as the status and 404s an unknown or malformed user', async () => {
    const pending = setup((text) => (text.includes('from profile.users') ? [userRow({ erasure_pending: true })] : []));
    expect(await pending.port.getUser(ADMIN, USER)).toEqual({
      userId: USER, tier: 'free', status: 'erasure_pending', locale: 'sv', createdAt: '2026-12-12T10:00:00Z', lastActiveAt: '2026-12-12T10:00:00Z',
    });
    expect(await code(setup(() => []).port.getUser(ADMIN, USER))).toBe('NOT_FOUND');
    expect(await code(setup().port.getUser(ADMIN, 'not-a-ulid'))).toBe('NOT_FOUND');
  });

  it('suspends: updates the status, syncs the auth ban and emits user.suspended without free text', async () => {
    const { port, calls, outbox } = setup();
    expect((await port.suspendUser(ADMIN, USER, ctx)).status).toBe('suspended');
    expect(calls[0]?.text).toContain('pg_advisory_xact_lock');
    expect(calls.some((c) => c.text.includes('apply_suspension'))).toBe(true);
    const [event] = outbox();
    expect(event).toContain('user.suspended');
    expect(event).toContain(`"actor":"${ADMIN.adminId}"`);
  });

  it('reinstates a suspended user and does nothing for one already in that state', async () => {
    const suspended = setup((text) => (text.includes('from profile.users') ? [userRow({ status: 'suspended' })] : []));
    expect((await suspended.port.reinstateUser(ADMIN, USER, ctx)).status).toBe('active');
    expect(JSON.stringify(suspended.outbox())).toContain('user.reinstated');
    const active = setup();
    expect((await active.port.reinstateUser(ADMIN, USER, ctx)).status).toBe('active');
    expect(active.outbox()).toHaveLength(0);
  });

  it('will not suspend or reinstate while an erasure is pending', async () => {
    const { port, outbox } = setup((text) => (text.includes('from profile.users') ? [userRow({ erasure_pending: true })] : []));
    expect(await code(port.suspendUser(ADMIN, USER, ctx))).toBe('CONFLICT');
    expect(await code(port.reinstateUser(ADMIN, USER, ctx))).toBe('CONFLICT');
    expect(outbox()).toHaveLength(0);
  });

  it('requests an export on the user’s behalf in the same transaction as user.export.requested', async () => {
    const { port, calls, outbox } = setup((text) => (text.includes('select tenant_id') ? [{ tenant_id: 'b2c' }] : []));
    const { exportRequestId } = await port.requestExport(ADMIN, USER, ctx);
    expect(exportRequestId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(calls.find((c) => c.text.includes('insert into profile.dsr'))?.text).toContain(`'admin'`);
    expect(JSON.stringify(outbox())).toContain(exportRequestId);
  });

  it('refuses a second export while one is in progress, and an unknown user', async () => {
    const busy = setup((text) => (text.includes('select tenant_id') ? [{ tenant_id: 'b2c' }] : text.includes("kind = 'export'") ? [{}] : []));
    expect(await code(busy.port.requestExport(ADMIN, USER, ctx))).toBe('RATE_LIMITED');
    expect(busy.outbox()).toHaveLength(0);
    expect(await code(setup(() => []).port.requestExport(ADMIN, USER, ctx))).toBe('NOT_FOUND');
  });
});
