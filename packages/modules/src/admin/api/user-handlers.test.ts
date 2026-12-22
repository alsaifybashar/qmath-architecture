import { describe, expect, it } from 'vitest';
import { problems } from '@qmath/server';
import type { Claims } from '@qmath/authz';
import type { ProfileAdminPort } from '../../profile/admin/index.js';
import { ADMIN_ID, NOW, NOW_SEC, adminClaims, allUnknownPorts, fakeAdminDb, invoke } from './admin.test-helper.js';
import { createAdminApi } from './index.js';

const USER = '01JTESTVSER0000000000000AA';
const ORIGIN = 'https://admin.qmath.invalid';
const overview = { userId: USER, tier: 'free', status: 'active', locale: 'sv', createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-12-01T00:00:00.000Z' } as const;
const args = (userId = USER) => ({ params: Promise.resolve({ userId }) });

function build(options: { roles?: string[] | undefined; claims?: Claims; port?: Partial<ProfileAdminPort> } = {}) {
  const fake = fakeAdminDb({ roles: 'roles' in options ? options.roles : ['admin-support'] });
  const calls: unknown[][] = [];
  const record = <T>(name: string, value: T) => async (...a: unknown[]) => {
    calls.push([name, ...a.slice(1)]);
    return value;
  };
  const port: ProfileAdminPort = {
    searchUsers: record('searchUsers', [{ userId: USER, tier: 'free', status: 'active' }]),
    getUser: record('getUser', overview),
    suspendUser: record('suspendUser', { ...overview, status: 'suspended' }),
    reinstateUser: record('reinstateUser', overview),
    requestExport: record('requestExport', { exportRequestId: '01JTESTEXP0RT000000000000A' }),
    ...options.port,
  } as ProfileAdminPort;
  let n = 0;
  const api = createAdminApi({
    db: fake.db,
    verifyToken: async (token) => {
      if (token === 'good') return options.claims ?? adminClaims();
      throw problems.unauthenticated();
    },
    healthPorts: allUnknownPorts(),
    aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) },
    userSupport: port,
    now: () => NOW,
    newId: () => `01JTESTID${String(++n).padStart(17, '0')}`,
    log: () => undefined,
  });
  return { api, portCalls: calls, ...fake };
}

const get = (path: string) => new Request(`${ORIGIN}/api/admin${path}`, { headers: { authorization: 'Bearer good' } });
const post = (path: string, body?: unknown) =>
  new Request(`${ORIGIN}/api/admin${path}`, {
    method: 'POST',
    headers: { authorization: 'Bearer good', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('GET /v1/users', () => {
  it('searches through profile, returns one page, audited as account.search', async () => {
    const { api, portCalls: calls, audits } = build();
    const result = await invoke(api.searchUsers, get('/v1/users?q=student%40example.invalid&limit=5'));
    expect(result).toMatchObject({ status: 200, body: { items: [{ userId: USER, tier: 'free', status: 'active' }], nextCursor: null } });
    expect(calls).toEqual([['searchUsers', 'student@example.invalid']]);
    expect(audits.map((a) => [a.phase, a.action, a.result])).toEqual([['intent', 'account.search', null], ['outcome', 'account.search', 'SUCCESS']]);
  });

  it('needs q, and rejects unknown or repeated parameters and a bad limit', async () => {
    const { api, portCalls: calls } = build();
    for (const query of ['', '?q=', '?q=a&x=1', '?q=a&q=b', '?q=a&limit=99']) {
      await expect(invoke(api.searchUsers, get(`/v1/users${query}`))).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    }
    expect(calls).toEqual([]);
  });

  it('refuses a wrong admin role and a student identity before calling profile', async () => {
    for (const setup of [{ roles: ['grader'] }, { roles: undefined }]) {
      const { api, portCalls: calls } = build(setup);
      expect((await invoke(api.searchUsers, get('/v1/users?q=a'))).status).toBe(403);
      expect(calls).toEqual([]);
    }
  });

  it('answers 503 when profile is not wired', async () => {
    const fake = fakeAdminDb({ roles: ['admin-support'] });
    const api = createAdminApi({ db: fake.db, verifyToken: async () => adminClaims(), healthPorts: allUnknownPorts(), aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) }, now: () => NOW, log: () => undefined });
    await expect(invoke(api.searchUsers, get('/v1/users?q=a'))).resolves.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  });
});

describe('GET /v1/users/{userId}', () => {
  it('returns the overview, audited as pii.view on the user', async () => {
    const { api, audits } = build();
    expect(await invoke(api.getUser, get(`/v1/users/${USER}`), args())).toMatchObject({ status: 200, body: overview });
    expect(audits.map((a) => [a.action, a.targetType, a.targetId])).toEqual([['pii.view', 'user', USER], ['pii.view', 'user', USER]]);
  });

  it('answers 404 for an ID that is not a ULID', async () => {
    const { api, portCalls: calls } = build();
    expect((await invoke(api.getUser, get('/v1/users/nope'), args('nope'))).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe('POST suspend, reinstate', () => {
  it('suspends with a reason that goes to the audit row and not to profile', async () => {
    const { api, portCalls: calls, audits } = build();
    const result = await invoke(api.suspendUser, post(`/v1/users/${USER}/suspend`, { reason: 'Ticket 42' }), args());
    expect(result).toMatchObject({ status: 200, body: { status: 'suspended' } });
    expect(calls).toEqual([['suspendUser', USER, { correlationId: 'corr-12345678' }]]);
    expect(audits[1]).toMatchObject({ action: 'user.suspend', reason: 'Ticket 42', result: 'SUCCESS' });
  });

  it('requires a reason to suspend and refuses extra fields; reinstate takes no body', async () => {
    const { api, portCalls: calls } = build();
    for (const body of [undefined, {}, { reason: '' }, { reason: 'x'.repeat(501) }, { reason: 'ok', userId: USER }]) {
      expect((await invoke(api.suspendUser, post(`/v1/users/${USER}/suspend`, body), args())).status).toBe(400);
    }
    expect(calls).toEqual([]);
    expect((await invoke(api.reinstateUser, post(`/v1/users/${USER}/reinstate`), args())).status).toBe(200);
    expect(calls).toEqual([['reinstateUser', USER, { correlationId: 'corr-12345678' }]]);
  });

  it('needs a TOTP step-up in the last 10 minutes', async () => {
    const stale = adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 3600 }] });
    const { api, portCalls: calls } = build({ claims: stale });
    const result = await invoke(api.suspendUser, post(`/v1/users/${USER}/suspend`, { reason: 'Ticket 42' }), args());
    expect(result).toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    expect(calls).toEqual([]);
  });
});

describe('POST /v1/users/{userId}/exports', () => {
  it('requests the export through profile and records an admin job: 202 {jobId, exportRequestId}', async () => {
    const { api, portCalls, calls, audits } = build();
    const result = await invoke(api.exportUser, post(`/v1/users/${USER}/exports`), args());
    const jobId = (result.body as { jobId: string }).jobId;
    expect(result).toMatchObject({ status: 202, body: { jobId: expect.stringMatching(/^01JTESTID/), exportRequestId: '01JTESTEXP0RT000000000000A' } });
    expect(portCalls).toEqual([['requestExport', USER, { correlationId: 'corr-12345678' }]]);
    const insert = calls.find((c) => c.text.includes('insert into admin.jobs'));
    expect(audits.map((a) => [a.phase, a.result])).toEqual([['intent', null], ['outcome', 'SUCCESS']]);
    expect(insert?.values).toEqual([jobId, 'export', ADMIN_ID, expect.any(String), JSON.stringify({ userId: USER }), JSON.stringify({ exportRequestId: '01JTESTEXP0RT000000000000A' })]);
  });

  it('passes a profile refusal through and records no job', async () => {
    const { api, calls } = build({ port: { requestExport: async () => { throw problems.rateLimited(60); } } });
    expect((await invoke(api.exportUser, post(`/v1/users/${USER}/exports`), args())).status).toBe(429);
    expect(calls.some((c) => c.text.includes('insert into admin.jobs'))).toBe(false);
  });
});

