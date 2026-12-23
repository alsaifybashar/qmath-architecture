import { describe, expect, it } from 'vitest';
import { problems } from '@qmath/server';
import type { ErasureTracker, ProfileAdminPort } from '../../profile/admin/index.js';
import { ADMIN_ID, NOW, OTHER_ID, adminClaims, allUnknownPorts, fakeAdminDb, invoke } from './admin.test-helper.js';
import { createAdminApi } from './index.js';

const USER = '01JTESTGDPRVSER000000000A1';
const REQ = '01JTESTGDPRREQ0000000000A1';
const ORIGIN = 'https://admin.qmath.invalid';
const tracker = (requestId: string, status: ErasureTracker['status'] = 'GRACE'): ErasureTracker => ({
  requestId, userId: USER, status, modules: [{ module: 'exams', status: 'PENDING' }],
  requestedAt: '2026-12-01T00:00:00Z', executeAt: '2026-12-08T00:00:00Z', stuck: false,
});
const pendingRow = (over: Record<string, unknown> = {}) => ({
  request_id: REQ, user_id: USER, status: 'PENDING_APPROVAL', requested_by: OTHER_ID, created_at: new Date('2026-12-01T00:00:00Z'), ...over,
});

function build(roles: string[] = ['admin-super'], options: { rows?: (text: string) => unknown[] | Error | undefined; port?: Partial<ProfileAdminPort> } = {}) {
  const fake = fakeAdminDb({ roles, rows: (text) => options.rows?.(text) as unknown[] | undefined });
  const portCalls: unknown[][] = [];
  const port = new Proxy({} as ProfileAdminPort, {
    get: (_t, name: string) =>
      (options.port as Record<string, unknown> | undefined)?.[name] ??
      (async (...a: unknown[]) => {
        portCalls.push([name, ...a.slice(1)]);
        if (name === 'getUser') return { userId: USER, status: 'active' };
        if (name === 'listErasures') return [];
        return name === 'redriveErasure' ? undefined : tracker(a[1] as string);
      }),
  });
  let n = 0;
  const api = createAdminApi({
    db: fake.db,
    verifyToken: async (t) => (t === 'good' ? adminClaims() : Promise.reject(problems.unauthenticated())),
    healthPorts: allUnknownPorts(),
    aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) },
    userSupport: port,
    now: () => NOW,
    newId: () => `01JTESTID${String(++n).padStart(17, '0')}`,
    log: () => undefined,
  });
  return { api, portCalls, ...fake };
}

const req = (path: string, method = 'POST', body?: unknown) =>
  new Request(`${ORIGIN}/api/admin/v1${path}`, {
    method,
    headers: { authorization: 'Bearer good', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const user = { params: Promise.resolve({ userId: USER }) };
const request = { params: Promise.resolve({ requestId: REQ }) };

describe('DELETE /v1/users/{userId}', () => {
  it('records a pending request with the requester, keeps the reason in the audit row, 202', async () => {
    const { api, calls, audits } = build(['admin-support'], { rows: (t) => (t.includes('insert into admin.erasure_requests') ? [pendingRow({ requested_by: ADMIN_ID })] : undefined) });
    const result = await invoke(api.requestUserErasure, req(`/users/${USER}`, 'DELETE', { reason: 'Ticket 7' }), user);
    expect(result).toMatchObject({ status: 202, body: { requestId: REQ, status: 'PENDING_APPROVAL' } });
    expect(calls.find((c) => c.text.includes('insert into admin.erasure_requests'))?.values.slice(1)).toEqual([USER, ADMIN_ID]);
    expect(audits[1]).toMatchObject({ action: 'gdpr.erasure.request', targetId: USER, reason: 'Ticket 7', result: 'SUCCESS' });
  });

  it('refuses without a reason, and with 409 when an erasure is already open', async () => {
    expect((await invoke(build(['admin-support']).api.requestUserErasure, req(`/users/${USER}`, 'DELETE', {}), user)).status).toBe(400);
    const open = build(['admin-support'], { port: { getUser: async () => ({ status: 'erasure_pending' }) as never } });
    expect((await invoke(open.api.requestUserErasure, req(`/users/${USER}`, 'DELETE', { reason: 'x' }), user)).status).toBe(409);
  });
});

describe('POST /v1/gdpr/requests/{requestId}/approve', () => {
  it('opens the grace through profile under the same request ID and marks the request approved', async () => {
    const { api, portCalls, calls, audits } = build(['admin-super'], { rows: (t) => (t.includes('for update') ? [pendingRow()] : undefined) });
    const result = await invoke(api.approveGdprRequest, req(`/gdpr/requests/${REQ}/approve`), request);
    expect(result).toMatchObject({ status: 200, body: { requestId: REQ, kind: 'erasure', status: 'GRACE' } });
    expect(portCalls).toEqual([['approveErasure', REQ, USER, { correlationId: 'corr-12345678' }]]);
    expect(calls.find((c) => c.text.includes('update admin.erasure_requests'))?.values).toEqual([REQ, 'APPROVED', ADMIN_ID]);
    expect(calls.some((c) => c.text.includes('may_self_approve'))).toBe(false);
    expect(audits[1]).toMatchObject({ action: 'gdpr.erasure.approve', reason: null, result: 'SUCCESS' });
  });

  it('lets the requester approve when the database allows a self-approval (ADR-0048), and marks the audit row', async () => {
    const own = build(['admin-super'], {
      rows: (t) => (t.includes('for update') ? [pendingRow({ requested_by: ADMIN_ID })] : t.includes('may_self_approve') ? [{ ok: true }] : undefined),
    });
    expect((await invoke(own.api.approveGdprRequest, req(`/gdpr/requests/${REQ}/approve`), request)).status).toBe(200);
    expect(own.calls.find((c) => c.text.includes('may_self_approve'))?.values).toEqual([REQ]);
    expect(own.calls.find((c) => c.text.includes('update admin.erasure_requests'))?.values).toEqual([REQ, 'APPROVED', ADMIN_ID]);
    expect(own.audits[1]).toMatchObject({ action: 'gdpr.erasure.approve', reason: expect.stringContaining('Self-approval'), result: 'SUCCESS' });
  });

  it('refuses the requester before 24 h or with a second active admin, a cancelled request, and a non-super', async () => {
    const own = build(['admin-super'], {
      rows: (t) => (t.includes('for update') ? [pendingRow({ requested_by: ADMIN_ID })] : t.includes('may_self_approve') ? [{ ok: false }] : undefined),
    });
    expect((await invoke(own.api.approveGdprRequest, req(`/gdpr/requests/${REQ}/approve`), request)).status).toBe(403);
    expect(own.portCalls).toEqual([]);
    expect(own.calls.some((c) => c.text.includes('update admin.erasure_requests'))).toBe(false);
    expect(own.audits[1]).toMatchObject({ reason: null, result: 'FAILURE' });
    const gone = build(['admin-super'], { rows: (t) => (t.includes('for update') ? [pendingRow({ status: 'CANCELLED' })] : undefined) });
    expect((await invoke(gone.api.approveGdprRequest, req(`/gdpr/requests/${REQ}/approve`), request)).status).toBe(409);
    const support = build(['admin-support']);
    expect((await invoke(support.api.approveGdprRequest, req(`/gdpr/requests/${REQ}/approve`), request)).status).toBe(403);
    expect(support.portCalls).toEqual([]);
  });
});

describe('POST /v1/gdpr/requests/{requestId}/cancel', () => {
  it('cancels a pending approval on the admin side only', async () => {
    const { api, portCalls } = build(['admin-support'], { rows: (t) => (t.includes('for update') ? [pendingRow()] : undefined) });
    expect(await invoke(api.cancelGdprRequest, req(`/gdpr/requests/${REQ}/cancel`), request)).toMatchObject({ status: 200, body: { status: 'CANCELLED', modules: [] } });
    expect(portCalls).toEqual([]);
  });

  it('answers a repeated cancel of a pending approval with the cancelled request, not 404', async () => {
    const { api, portCalls } = build(['admin-support'], { rows: (t) => (t.includes('for update') ? [pendingRow({ status: 'CANCELLED' })] : undefined) });
    expect(await invoke(api.cancelGdprRequest, req(`/gdpr/requests/${REQ}/cancel`), request)).toMatchObject({ status: 200, body: { status: 'CANCELLED' } });
    expect(portCalls).toEqual([]);
  });

  it('cancels an approved or self-service erasure through profile', async () => {
    const { api, portCalls } = build(['admin-support']);
    expect((await invoke(api.cancelGdprRequest, req(`/gdpr/requests/${REQ}/cancel`), request)).status).toBe(200);
    expect(portCalls).toEqual([['cancelErasure', REQ, { correlationId: 'corr-12345678' }]]);
  });
});

describe('GET /v1/gdpr/requests', () => {
  it('merges pending approvals with profile trackers, newest request first, and pages by request ID', async () => {
    const newer = '01JTESTGDPRREQ0000000000B1';
    const older = '01JTESTGDPRREQ0000000000A0';
    const { api, portCalls } = build(['admin-support'], {
      rows: (t) => (t.includes('from admin.erasure_requests') ? [pendingRow()] : undefined),
      port: { listErasures: async () => [tracker(newer, 'EXECUTING'), tracker(older, 'STUCK')] },
    });
    const result = await invoke(api.listGdprRequests, req('/gdpr/requests?limit=2', 'GET'));
    const body = result.body as { items: { requestId: string; status: string }[]; nextCursor: string | null };
    expect(body.items.map((i) => [i.requestId, i.status])).toEqual([[newer, 'EXECUTING'], [REQ, 'PENDING_APPROVAL']]);
    expect(body.nextCursor).not.toBeNull();
    void portCalls;
  });

  it('refuses unknown query parameters and a bad limit', async () => {
    const { api } = build(['admin-support']);
    expect((await invoke(api.listGdprRequests, req('/gdpr/requests?x=1', 'GET'))).status).toBe(400);
    expect((await invoke(api.listGdprRequests, req('/gdpr/requests?limit=0', 'GET'))).status).toBe(400);
  });
});

describe('POST /v1/gdpr/requests/{requestId}/redrive', () => {
  it('re-emits through profile and answers 202 with a recorded job', async () => {
    const { api, portCalls, calls } = build(['admin-super']);
    const result = await invoke(api.redriveGdprRequest, req(`/gdpr/requests/${REQ}/redrive`), request);
    expect(result).toMatchObject({ status: 202, body: { jobId: expect.stringMatching(/^01JTESTID/) } });
    expect(portCalls).toEqual([['redriveErasure', REQ, { correlationId: 'corr-12345678' }]]);
    expect(calls.find((c) => c.text.includes('insert into admin.jobs'))?.values[1]).toBe('redrive');
  });
});
