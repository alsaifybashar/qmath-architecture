import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createAdminApi, unavailableHealthPorts } from '../../../src/admin/index.js';
import { adminClaims, invoke, NOW, req } from '../../../src/admin/api/admin.test-helper.js';
import { createProfileAdmin } from '../../../src/profile/admin/index.js';
import { rolledBackAdminDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in one rolled-back
// transaction, so now() is fixed and request ages are set relative to it.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('ADR-0048 GDPR erasure self-approval, against Postgres', () => {
  it('lets the only active admin approve their own request from 24 h, audited, and keeps four-eyes otherwise', async () => {
    const { db, dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const solo = ulid();
      const second = ulid();
      await owner.query('update admin.admins set disabled_at = now() where disabled_at is null');
      await owner.query(`insert into admin.admins (admin_id, user_id, roles) values ($1, $2, '{admin-super}')`, [ulid(), solo]);
      const tokens: Record<string, ReturnType<typeof adminClaims>> = {
        solo: adminClaims({ 'qm:uid': solo }),
        second: adminClaims({ 'qm:uid': second }),
      };
      const api = createAdminApi({
        db,
        verifyToken: async (token) => tokens[token as string] as ReturnType<typeof adminClaims>,
        healthPorts: unavailableHealthPorts,
        aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) },
        userSupport: createProfileAdmin(dbFor('profile')),
        now: () => NOW,
        log: () => undefined,
      });

      const request = async (ageSql: string) => {
        const userId = ulid();
        const auth = (await owner.query<{ id: string }>(`insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id`, [`${userId}@example.invalid`])).rows[0]?.id;
        await owner.query('insert into profile.identity_map (auth_user_id, user_id) values ($1, $2)', [auth, userId]);
        await owner.query('insert into profile.users (user_id) values ($1)', [userId]);
        const requestId = ulid();
        await owner.query(`insert into admin.erasure_requests (request_id, user_id, requested_by, created_at) values ($1, $2, $3, now() - $4::interval)`, [
          requestId,
          userId,
          solo,
          ageSql,
        ]);
        return requestId;
      };
      const approve = (requestId: string, token: string) =>
        invoke(api.approveGdprRequest, req(`/v1/gdpr/requests/${requestId}/approve`, { token, method: 'POST' }), { params: Promise.resolve({ requestId }) });
      const state = async (requestId: string) =>
        (await owner.query<{ s: string }>(`select status || ':' || coalesce(approved_by, '') as s from admin.erasure_requests where request_id = $1`, [requestId])).rows[0]?.s;
      const outcome = async (requestId: string) =>
        (await owner.query<{ result: string; reason: string | null }>(
          `select result, reason from admin.audit_log where action = 'gdpr.erasure.approve' and phase = 'outcome' and target_id = $1 order by seq desc limit 1`,
          [requestId],
        )).rows[0];

      const early = await request('23 hours 59 minutes');
      expect(await approve(early, 'solo')).toMatchObject({ status: 403, code: 'FORBIDDEN' });
      expect(await state(early)).toBe('PENDING_APPROVAL:');
      expect(await outcome(early)).toEqual({ result: 'FAILURE', reason: null });

      const due = await request('24 hours');
      expect(await approve(due, 'solo')).toMatchObject({ status: 200, body: { requestId: due, status: 'GRACE' } });
      expect(await state(due)).toBe(`APPROVED:${solo}`);
      expect(await outcome(due)).toEqual({ result: 'SUCCESS', reason: expect.stringContaining('Self-approval') });

      await owner.query(`insert into admin.admins (admin_id, user_id, roles) values ($1, $2, '{admin-super}')`, [ulid(), second]);
      const pair = await request('2 days');
      expect(await approve(pair, 'solo')).toMatchObject({ status: 403, code: 'FORBIDDEN' });
      expect(await state(pair)).toBe('PENDING_APPROVAL:');
      expect(await approve(pair, 'second')).toMatchObject({ status: 200, body: { requestId: pair, status: 'GRACE' } });
      expect(await state(pair)).toBe(`APPROVED:${second}`);
      expect(await outcome(pair)).toEqual({ result: 'SUCCESS', reason: null });
    } finally {
      await rollback();
    }
  });
});
