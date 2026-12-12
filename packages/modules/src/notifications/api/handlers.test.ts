import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { createNotificationsApi } from './handlers.js';
import type { ApiContext, NotificationsHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const N1 = '01JF9A0000000000000000000A';
const N2 = '01JF9A00000000000000000009';
const NOW = Date.parse('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', role: 'authenticated' };
const PREFS = { reminders: false, digest: true, achievements: true, examResults: true, billing: true, product: false };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; configured?: boolean; token?: string | undefined } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const api = createNotificationsApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls };
}

async function call<P>(handler: NotificationsHandler<P>, params: P, init: { path?: string; method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test/api/notifications/v1${init.path ?? '/x'}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  try {
    return { result: await handler(request, ctx, params), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string } };
  }
}

const row = (id: string, read: boolean) => ({
  notification_id: id, kind: 'examResults', title: { en: 'Graded', sv: 'Rättad' }, body: { en: 'Your exam is graded.', sv: 'Din tenta är rättad.' },
  link: id === N1 ? '/exams/1' : null, read_at: read ? new Date(NOW) : null, created_at: new Date(NOW),
});

describe('GET /v1/inbox', () => {
  it('pages the verified user’s inbox newest first', async () => {
    const { api, calls } = setup((text) => (text.includes('from notifications.inbox') ? [row(N1, false), row(N2, true)] : undefined));
    const { result } = await call(api.listInbox, undefined, { path: '/inbox?limit=1' });
    expect(contractErrors('InboxPage', result?.body)).toEqual([]);
    const page = result?.body as { items: { notificationId: string; read: boolean }[]; nextCursor: string | null };
    expect(page.items).toMatchObject([{ notificationId: N1, read: false, link: '/exams/1' }]);
    expect(page.nextCursor).not.toBeNull();
    expect(calls[0]).toMatchObject({ actor: { kind: 'student', claims }, values: [USER, null, 2] });
    await call(api.listInbox, undefined, { path: `/inbox?cursor=${page.nextCursor}` });
    expect(calls[1]?.values).toEqual([USER, N1, 21]);
  });

  it('refuses a missing token, a bad limit and maintenance', async () => {
    expect((await call(setup(undefined, { token: undefined }).api.listInbox, undefined)).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup().api.listInbox, undefined, { path: '/inbox?limit=51' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(setup(undefined, { maintenance: true }).api.listInbox, undefined)).error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/inbox/unread-count', () => {
  it('counts the caller’s unread notifications', async () => {
    const { result } = await call(setup((text) => (text.includes('count(*)') ? [{ n: 3 }] : undefined)).api.getUnreadCount, undefined);
    expect(result?.body).toEqual({ unread: 3 });
    expect(contractErrors('UnreadCount', result?.body)).toEqual([]);
  });
});

describe('POST /v1/inbox/{notificationId}/read and /read-all', () => {
  it('marks the caller’s own notification read', async () => {
    const { api, calls } = setup((text) => (text.includes('update notifications.inbox') ? [{}] : undefined));
    const { result } = await call(api.markRead, { notificationId: N1 }, { method: 'POST' });
    expect(result?.status).toBe(204);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER, N1] });
  });

  it('answers 404 for another user’s, an unknown or a malformed ID', async () => {
    expect((await call(setup().api.markRead, { notificationId: N1 }, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup().api.markRead, { notificationId: 'nope' }, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
  });

  it('marks all unread notifications of the caller read', async () => {
    const { api, calls } = setup();
    expect((await call(api.markAllRead, undefined, { method: 'POST' })).result?.status).toBe(204);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
  });
});

describe('/v1/preferences', () => {
  it('returns the column defaults before the user saved any', async () => {
    const { result } = await call(setup().api.getPreferences, undefined);
    expect(result?.body).toEqual({ reminders: true, digest: true, achievements: true, examResults: true, billing: true, product: false });
    expect(contractErrors('Preferences', result?.body)).toEqual([]);
  });

  it('maps stored columns to the contract', async () => {
    const stored = { reminders: false, digest: true, achievements: false, exam_results: false, billing: true, product: true };
    const { result } = await call(setup((text) => (text.includes('from notifications.preferences') ? [stored] : undefined)).api.getPreferences, undefined);
    expect(result?.body).toEqual({ reminders: false, digest: true, achievements: false, examResults: false, billing: true, product: true });
  });

  it('saves the switches as the student and never touches the consent copy', async () => {
    const { api, calls } = setup();
    const { result } = await call(api.putPreferences, undefined, { method: 'PUT', body: PREFS });
    expect(result?.body).toEqual(PREFS);
    expect(calls[0]?.actor).toMatchObject({ kind: 'student' });
    expect(calls[0]?.values).toEqual([USER, 'b2c', false, true, true, true, true, false]);
    expect(calls[0]?.text).not.toContain('marketing_consent');
  });

  it('refuses unknown fields, missing kinds and non-booleans', async () => {
    const { api, calls } = setup();
    for (const body of [{ ...PREFS, marketingConsent: true }, { reminders: true }, { ...PREFS, digest: 'yes' }]) {
      expect((await call(api.putPreferences, undefined, { method: 'PUT', body })).error?.code).toBe('VALIDATION_FAILED');
    }
    expect(calls).toEqual([]);
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const { api, calls } = setup();
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await call(api.putPreferences, undefined, { method: 'PUT', body: PREFS, headers });
    expect((await call(api.putPreferences, undefined, { method: 'PUT', body: PREFS, headers })).result).toEqual(first.result);
    expect(calls.length).toBe(1);
    expect((await call(api.putPreferences, undefined, { method: 'PUT', body: { ...PREFS, product: true }, headers })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('GET /v1/health', () => {
  it('checks Postgres and configuration only, even in maintenance', async () => {
    const { api, calls } = setup(undefined, { maintenance: true });
    expect((await call(api.getHealth, undefined)).result?.body).toEqual({ status: 'ok', module: 'notifications', version: 'abc123' });
    expect(calls).toEqual([expect.objectContaining({ actor: { kind: 'system' } })]);
  });

  it('answers 503 on missing configuration or a failed probe', async () => {
    expect((await call(setup(undefined, { configured: false }).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect((await call(setup(() => new Error('down')).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
