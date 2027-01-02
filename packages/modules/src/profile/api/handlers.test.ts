import { describe, expect, it } from 'vitest';
import { MaintenanceChecker, ProblemError, problems, type IdempotentCall } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createProfileApi } from './handlers.js';

const UID = '01JTESTSTVDENTA00000000000';
const NOW = new Date('2026-12-11T12:00:00Z');
const recentAmr = [{ method: 'password', timestamp: NOW.getTime() / 1000 - 60 }];
const claims = { 'qm:uid': UID, 'qm:tenant': 'b2c', role: 'authenticated', amr: recentAmr };
const userRow = { display_name: null, locale: 'sv', timezone: 'Europe/Stockholm', theme: 'system', tier: 'free', created_at: NOW };

function setup(options: { rows?: (text: string) => unknown[]; claims?: Record<string, unknown>; maintenance?: boolean; factor?: () => Promise<boolean> } = {}) {
  const { db, calls } = fakeDb((text) => options.rows?.(text) ?? (text.includes('from profile.users') ? [userRow] : []));
  const idempotentCalls: IdempotentCall[] = [];
  const api = createProfileApi({
    db,
    verify: async (token) => {
      if (token !== 'good') throw problems.unauthenticated();
      return options.claims ?? claims;
    },
    token: async (request) => request.headers.get('authorization')?.replace('Bearer ', ''),
    hasVerifiedFactor: options.factor ?? (async () => false),
    idempotency: async (call, fn) => (idempotentCalls.push(call), fn()),
    maintenance: new MaintenanceChecker({ module: 'profile', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    signExportUrl: async (userId, id, ttl) => `https://storage.example/${userId}/${id}?ttl=${ttl}`,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls, idempotentCalls, outbox: () => calls.filter((c) => c.text.includes('.outbox')).map((c) => c.values[2]) };
}

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://qmath.test/api/profile/v1${path}`, {
    method,
    headers: { authorization: 'Bearer good', ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ctx = (headers: Record<string, string> = {}) => ({ correlationId: '01JTESTC0RRE1AT10N00000000', headers });

async function problem(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error.code;
    throw error;
  }
  throw new Error('expected a problem');
}

describe('profile routes', () => {
  it('rejects a request without a valid token', async () => {
    const { api } = setup();
    expect(await problem(api.getMe(new Request('https://qmath.test/api/profile/v1/me')))).toBe('UNAUTHENTICATED');
  });

  it('serves GET /me as the student, creating the profile row on first use', async () => {
    const { api, calls } = setup();
    const res = await api.getMe(req('GET', '/me'));
    expect(res).toEqual({
      status: 200,
      body: {
        userId: UID,
        displayName: '',
        locale: 'sv',
        timezone: 'Europe/Stockholm',
        theme: 'system',
        tier: 'free',
        consent: { analytics: false, deviceSignals: false, marketingEmail: false, policyVersion: '' },
        createdAt: '2026-12-11T12:00:00Z',
      },
    });
    expect(calls[0]?.text).toContain('insert into profile.users');
    expect(calls.every((c) => c.actor.kind === 'student')).toBe(true);
  });

  it('asks for the second step before account data and deletion when the account has one', async () => {
    const ready = { request_id: UID, status: 'READY', created_at: NOW, expires_at: new Date(NOW.getTime() + 60_000), execute_at: null };
    const rows = (text: string) => (text.includes('dsr') ? [ready] : text.includes('from profile.users') ? [userRow] : []);
    const attempts = (api: ReturnType<typeof setup>['api']) => [
      api.requestExport(req('POST', '/me/exports'), ctx()),
      api.getExport(req('GET', `/me/exports/${UID}`), UID),
      api.deleteMe(req('DELETE', '/me', { confirm: 'DELETE' }), ctx()),
    ];
    const blocked = setup({ rows, factor: async () => true });
    for (const attempt of attempts(blocked.api)) expect(await problem(attempt)).toBe('STEP_UP_REQUIRED');
    const down = setup({ rows, factor: async () => Promise.reject(problems.dependencyUnavailable()) });
    for (const attempt of attempts(down.api)) expect(await problem(attempt)).toBe('DEPENDENCY_UNAVAILABLE');
    expect([...blocked.outbox(), ...down.outbox()]).toEqual([]);

    const passed = setup({ rows, claims: { ...claims, aal: 'aal2' }, factor: async () => true });
    expect((await passed.api.getExport(req('GET', `/me/exports/${UID}`), UID)).body).toHaveProperty('downloadUrl');
  });

  it('returns 503 MAINTENANCE except on health', async () => {
    const { api } = setup({ maintenance: true });
    expect(await problem(api.getMe(req('GET', '/me')))).toBe('MAINTENANCE');
    expect((await api.health()).body).toEqual({ status: 'ok', module: 'profile', version: 'abc123' });
  });

  it('PATCH /me validates the body and emits user.updated only for event fields', async () => {
    const { api, outbox } = setup();
    expect(await problem(api.patchMe(req('PATCH', '/me', { userId: 'x' }), ctx()))).toBe('VALIDATION_FAILED');
    expect(await problem(api.patchMe(req('PATCH', '/me', {}), ctx()))).toBe('VALIDATION_FAILED');
    expect(await problem(api.patchMe(req('PATCH', '/me', { timezone: 'Mars/Base' }), ctx()))).toBe('VALIDATION_FAILED');
    await api.patchMe(req('PATCH', '/me', { theme: 'dark' }), ctx());
    expect(outbox()).toEqual([]);
    await api.patchMe(req('PATCH', '/me', { locale: 'en', theme: 'dark' }), ctx());
    expect(outbox()).toEqual(['user.updated']);
  });

  it('PATCH /me stores the student details without an event, and refuses wrong ones', async () => {
    const { api, outbox, calls } = setup();
    const details = { firstName: ' Ada ', lastName: 'Lovelace', dateOfBirth: '2004-02-29', university: 'KTH', studyYear: 2, program: 'Technical Physics' };
    await api.patchMe(req('PATCH', '/me', details), ctx());
    expect(calls.find((c) => c.text.includes('update profile.users'))?.values.slice(5)).toEqual(['Ada', 'Lovelace', '2004-02-29', 'KTH', 2, 'Technical Physics']);
    expect(outbox()).toEqual([]);
    for (const wrong of [{ firstName: ' ' }, { dateOfBirth: '2005-02-29' }, { dateOfBirth: '2999-01-01' }, { dateOfBirth: '1899-12-31' }, { studyYear: 7 }, { studyYear: 1.5 }, { program: 'x'.repeat(121) }]) {
      expect(await problem(api.patchMe(req('PATCH', '/me', wrong), ctx()))).toBe('VALIDATION_FAILED');
    }
  });

  it('refuses a body over 16 KB', async () => {
    const { api } = setup();
    expect(await problem(api.patchMe(req('PATCH', '/me', JSON.stringify({ displayName: 'x'.repeat(17_000) })), ctx()))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('PUT /me/consent appends to the ledger and emits user.consent.changed, idempotently when keyed', async () => {
    const { api, outbox, idempotentCalls } = setup();
    const consent = { analytics: true, deviceSignals: false, marketingEmail: false, policyVersion: '2026-12', bannerHash: 'h1' };
    await api.putConsent(req('PUT', '/me/consent', consent), ctx({ 'idempotency-key': '01JTESTKEY0000000000000000' }));
    expect(outbox()).toEqual(['user.consent.changed']);
    expect(idempotentCalls[0]?.scope).toBe(UID);
    expect(await problem(api.putConsent(req('PUT', '/me/consent', { ...consent, bannerHash: undefined }), ctx()))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('POST /me/exports needs a recent sign-in and allows one export at a time', async () => {
    const stale = setup({ claims: { ...claims, amr: [{ method: 'password', timestamp: NOW.getTime() / 1000 - 3600 }] } });
    expect(await problem(stale.api.requestExport(req('POST', '/me/exports'), ctx()))).toBe('REAUTH_REQUIRED');

    const fresh = setup();
    const res = await fresh.api.requestExport(req('POST', '/me/exports'), ctx());
    expect(res.status).toBe(202);
    expect(fresh.outbox()).toEqual(['user.export.requested']);

    const busy = setup({ rows: (text) => (text.includes('status = any') ? [{ request_id: 'x' }] : []) });
    expect(await problem(busy.api.requestExport(req('POST', '/me/exports'), ctx()))).toBe('RATE_LIMITED');
  });

  const exportRow = (expires_at: Date) => (text: string) =>
    text.includes('from profile.dsr') ? [{ request_id: EXP, kind: 'export', status: 'READY', execute_at: null, expires_at, created_at: NOW }] : [];
  const EXP = '01JTESTEXP0RT0000000000000';

  it('GET /me/exports/{id} answers 404 for unknown ids and signs the URL when READY', async () => {
    const { api } = setup({ rows: exportRow(new Date(NOW.getTime() + 86_400_000)) });
    expect(await problem(api.getExport(req('GET', '/me/exports/x'), 'not-a-ulid'))).toBe('NOT_FOUND');
    const res = await api.getExport(req('GET', `/me/exports/${EXP}`), EXP);
    expect(res.body).toEqual({
      exportRequestId: EXP, status: 'READY', requestedAt: '2026-12-11T12:00:00Z', expiresAt: '2026-12-12T12:00:00Z',
      downloadUrl: `https://storage.example/${UID}/${EXP}?ttl=900`,
    });
  });

  it('GET /me/exports lists only the caller\'s exports, newest first, without URLs, with a cursor for the next page', async () => {
    const ids = ['01JTESTEXP0RT0000000000003', '01JTESTEXP0RT0000000000002', '01JTESTEXP0RT0000000000001'];
    const { api, calls } = setup({
      rows: (text) =>
        text.includes("kind = 'export' and ($2::text is null")
          ? ids.map((request_id, i) => ({ request_id, kind: 'export', status: i === 0 ? 'READY' : 'EXPIRED', execute_at: null, expires_at: new Date(NOW.getTime() + 1000), created_at: NOW }))
          : [],
    });
    const page = await api.listExports(req('GET', '/me/exports?limit=2'));
    expect(page.body).toEqual({
      items: [
        { exportRequestId: ids[0], status: 'READY', requestedAt: '2026-12-11T12:00:00Z', expiresAt: '2026-12-11T12:00:01Z' },
        { exportRequestId: ids[1], status: 'EXPIRED', requestedAt: '2026-12-11T12:00:00Z', expiresAt: '2026-12-11T12:00:01Z' },
      ],
      nextCursor: expect.any(String),
    });
    const list = calls.find((c) => c.text.includes('order by request_id desc'));
    expect(list?.values).toEqual([UID, null, 3]);
    expect(list?.actor.kind).toBe('student');

    const cursor = String((page.body as { nextCursor: string }).nextCursor);
    await api.listExports(req('GET', `/me/exports?cursor=${cursor}`));
    expect(calls.filter((c) => c.text.includes('order by request_id desc')).at(-1)?.values).toEqual([UID, ids[1], 21]);
  });

  it('GET /me/exports rejects a bad limit or a forged cursor', async () => {
    const { api } = setup();
    expect(await problem(api.listExports(req('GET', '/me/exports?limit=51')))).toBe('VALIDATION_FAILED');
    expect(await problem(api.listExports(req('GET', '/me/exports?cursor=eyJpZCI6IngifQ')))).toBe('VALIDATION_FAILED');
    expect(await problem(api.listExports(new Request('https://qmath.test/api/profile/v1/me/exports')))).toBe('UNAUTHENTICATED');
  });

  it('GET /me/exports/{id} signs no link that outlives the archive', async () => {
    const { api } = setup({ rows: exportRow(new Date(NOW.getTime() + 60_000)) });
    expect((await api.getExport(req('GET', `/me/exports/${EXP}`), EXP)).body).toMatchObject({ downloadUrl: `https://storage.example/${UID}/${EXP}?ttl=60` });
  });

  it('GET /me/exports/{id} answers EXPIRED without a URL once expires_at has passed, before the job has run', async () => {
    const { api } = setup({ rows: exportRow(NOW) });
    const res = await api.getExport(req('GET', `/me/exports/${EXP}`), EXP);
    expect(res.body).toEqual({ exportRequestId: EXP, status: 'EXPIRED', requestedAt: '2026-12-11T12:00:00Z', expiresAt: '2026-12-11T12:00:00Z' });
  });

  it('DELETE /me needs the typed confirmation and schedules erasure 7 days out with its critical event', async () => {
    const { api, outbox } = setup();
    expect(await problem(api.deleteMe(req('DELETE', '/me', { confirm: 'yes' }), ctx()))).toBe('VALIDATION_FAILED');
    const res = await api.deleteMe(req('DELETE', '/me', { confirm: 'DELETE' }), ctx());
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ executeAt: '2026-12-18T12:00:00Z' });
    expect(outbox()).toEqual(['user.deletion.requested']);
  });

  it('DELETE /me locks the user, records the participants and bans the account in the same transaction', async () => {
    const { api, calls } = setup();
    await api.deleteMe(req('DELETE', '/me', { confirm: 'DELETE' }), ctx());
    const order = calls.map((c) => c.text);
    const lock = order.findIndex((t) => t.includes('pg_advisory_xact_lock'));
    const check = order.findIndex((t) => t.includes('status = any'));
    const ban = order.findIndex((t) => t.includes('ban_for_erasure'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(check);
    expect(ban).toBeGreaterThan(check);
    expect(calls.find((c) => c.text.includes('into profile.dsr'))?.values[4]).toContain('billing');
  });

  it('treats a user whose erasure was finalised as signed out', async () => {
    const { api } = setup({ rows: (text) => (text.includes('profile.caller_erased()') ? [{ erased: true }] : []) });
    expect(await problem(api.getMe(req('GET', '/me')))).toBe('UNAUTHENTICATED');
  });

  it('DELETE /me returns the erasure already in grace instead of a second one', async () => {
    const executeAt = new Date('2026-12-15T00:00:00Z');
    const { api, outbox } = setup({
      rows: (text) => (text.includes('status = any') ? [{ request_id: '01JTESTERASE0000000000000A', execute_at: executeAt }] : []),
    });
    const res = await api.deleteMe(req('DELETE', '/me', { confirm: 'DELETE' }), ctx());
    expect(res.body).toEqual({ erasureRequestId: '01JTESTERASE0000000000000A', executeAt: '2026-12-15T00:00:00Z' });
    expect(outbox()).toEqual([]);
  });
});
