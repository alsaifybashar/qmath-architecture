import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import type { Logger, MetricName } from '@qmath/server/obs';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { createAnalyticsApi } from './handlers.js';
import type { AnalyticsApiDeps, AnalyticsHandler, ApiContext } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const PSEUDO = '6f1c1e9a-3c2b-4a7e-9d51-0b0c1d2e3f40';
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', role: 'authenticated' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

const consentRow = (analytics: boolean, deviceSignals = false, tombstoned = false) => [{ analytics, device_signals: deviceSignals, tombstoned }];

function setup(respond: Responder = () => [], options: { maintenance?: boolean; token?: string | undefined; pauseOptionalTracking?: boolean } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const metrics: { name: MetricName; dimensions: unknown; value: number | undefined }[] = [];
  const logs: { msg: string; fields: unknown }[] = [];
  const log = (msg: string, fields?: unknown) => void logs.push({ msg, fields });
  const logger: Logger = { debug: log, info: log, warn: log, error: log, child: () => logger };
  const deps: AnalyticsApiDeps = {
    db,
    maintenance: new MaintenanceChecker({ module: 'analytics', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    metrics: {
      increment: (name, dimensions, value) => void metrics.push({ name, dimensions, value }),
      gauge: () => undefined,
      observe: () => undefined,
    },
    logger,
    configured: () => true,
    version: 'abc123',
    pauseOptionalTracking: options.pauseOptionalTracking ?? false,
    now: () => Date.parse('2026-12-12T10:00:00Z'),
  };
  return { api: createAnalyticsApi(deps), calls, metrics, logs };
}

async function call(handler: AnalyticsHandler, init: { path?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test${init.path ?? '/api/analytics/v1/events'}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
  });
  try {
    return { result: await handler(request, ctx, undefined), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string; status?: number } };
  }
}

const ev = (category: string) => ({ name: 'lesson.viewed', ts: '2026-12-12T09:59:00Z', category, sessionId: 's1', props: {}, device: { w: 390 } });
const batch = { events: [ev('essential'), ev('analytics'), ev('deviceSignals')] };
/** The insert stores every row it is given. */
const stored: Responder = (text, values) =>
  text.includes('insert into analytics.events_raw') ? (JSON.parse(values[2] as string) as unknown[]).map(() => ({})) : undefined;
const withPseudo: Responder = (text, values) => {
  if (text.includes('from analytics.pseudonyms')) return [{ pseudo_id: PSEUDO }];
  return stored(text, values);
};

describe('POST /v1/events', () => {
  it('drops all signed browser batches during the signup pilot without looking up consent or storing data', async () => {
    const { api, calls } = setup(undefined, { pauseOptionalTracking: true });
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result?.body).toEqual({ accepted: 0, dropped: 3 });
    expect(calls).toEqual([]);
  });

  it('stores consented events under the pseudonym as the system actor, never the user ID', async () => {
    const { api, calls, metrics } = setup((text, values) => (text.includes('analytics.consent') ? consentRow(true) : withPseudo(text, values)));
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result?.status).toBe(202);
    expect(contractErrors('IngestResult', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ accepted: 2, dropped: 1 });
    const insert = calls.find((q) => q.text.includes('insert into analytics.events_raw'));
    expect(insert?.actor).toEqual({ kind: 'system' });
    expect(insert?.values.slice(0, 2)).toEqual([PSEUDO, 'b2c']);
    expect(insert?.values[2]).not.toContain(USER);
    expect(JSON.parse(insert?.values[2] as string)[1]).toMatchObject({ category: 'analytics', device: null });
    expect(metrics).toEqual([{ name: 'analytics_events_dropped_total', dimensions: { drop_reason: 'no_consent' }, value: 1 }]);
  });

  it('counts events the insert filters out as oversized', async () => {
    const { api, metrics } = setup((text, values) =>
      text.includes('analytics.consent') ? consentRow(true) : text.includes('insert into') ? [{}] : withPseudo(text, values),
    );
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result?.body).toEqual({ accepted: 1, dropped: 2 });
    expect(metrics).toContainEqual({ name: 'analytics_events_dropped_total', dimensions: { drop_reason: 'oversized' }, value: 1 });
  });

  it('drops events over the per-user budget as rate_limited and still answers 202', async () => {
    const { api, metrics } = setup((text, values) => (text.includes('analytics.consent') ? consentRow(true, true) : withPseudo(text, values)));
    const full = { events: Array.from({ length: 50 }, () => ev('essential')) };
    for (let i = 0; i < 6; i++) await call(api.ingestEvents, { body: full });
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result).toMatchObject({ status: 202, body: { accepted: 0, dropped: 3 } });
    expect(metrics).toContainEqual({ name: 'analytics_events_dropped_total', dimensions: { drop_reason: 'rate_limited' }, value: 3 });
  });

  it('caches the consent lookup for 60 s', async () => {
    const { api, calls } = setup((text, values) => (text.includes('analytics.consent') ? consentRow(false) : withPseudo(text, values)));
    await call(api.ingestEvents, { body: batch });
    await call(api.ingestEvents, { body: batch });
    expect(calls.filter((q) => q.text.includes('analytics.consent'))).toHaveLength(1);
  });

  it('drops everything for a tombstoned user and creates no pseudonym', async () => {
    const { api, calls } = setup((text) => (text.includes('analytics.consent') ? consentRow(true, true, true) : undefined));
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result?.body).toEqual({ accepted: 0, dropped: 3 });
    expect(calls.some((q) => q.text.includes('pseudonyms'))).toBe(false);
  });

  it('answers 202 with everything dropped when the database fails', async () => {
    const { api, logs } = setup(() => new Error('db down'));
    const { result } = await call(api.ingestEvents, { body: batch });
    expect(result).toMatchObject({ status: 202, body: { accepted: 0, dropped: 3 } });
    expect(logs[0]?.msg).toBe('analytics consent lookup failed');
    const insertFails = setup((text) => (text.includes('analytics.consent') ? consentRow(true) : text.includes('insert') ? new Error('x') : withPseudo(text, [])));
    expect((await call(insertFails.api.ingestEvents, { body: batch })).result?.body).toEqual({ accepted: 0, dropped: 3 });
  });

  it('rejects contract violations, a body over 64 KB and a missing token', async () => {
    const { api } = setup();
    expect((await call(api.ingestEvents, { body: { events: [{ ...ev('essential'), userId: USER }] } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(api.ingestEvents, { body: '{' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(api.ingestEvents, { body: { events: [{ ...ev('essential'), props: { x: 'y'.repeat(65 * 1024) } }] } })).error?.status).toBe(400);
    const anonymous = setup(() => [], { token: undefined });
    expect((await call(anonymous.api.ingestEvents, { body: batch })).error?.code).toBe('UNAUTHENTICATED');
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const { api, calls } = setup((text, values) => (text.includes('analytics.consent') ? consentRow(true) : withPseudo(text, values)));
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await call(api.ingestEvents, { headers, body: batch });
    const again = await call(api.ingestEvents, { headers, body: batch });
    expect(again.result).toEqual(first.result);
    expect(calls.filter((q) => q.text.includes('insert into analytics.events_raw'))).toHaveLength(1);
    expect((await call(api.ingestEvents, { headers, body: { events: [ev('essential')] } })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 503 MAINTENANCE before authenticating', async () => {
    const { api } = setup(() => [], { maintenance: true, token: undefined });
    expect((await call(api.ingestEvents, { body: batch })).error?.code).toBe('MAINTENANCE');
  });
});

describe('POST /v1/anonymous-events', () => {
  it('stores essential events under the anonymous pseudonym without a token, and logs the release only', async () => {
    const { api, calls, logs } = setup(stored, { token: undefined });
    const body = { events: [{ name: 'web.vitals', ts: '2026-12-12T09:59:00Z', props: { lcp: 1800, release: 'sha1' } }] };
    const { result } = await call(api.ingestAnonymousEvents, { path: '/api/analytics/v1/anonymous-events', body });
    expect(result?.body).toEqual({ accepted: 1, dropped: 0 });
    const insert = calls.find((q) => q.text.includes('insert into analytics.events_raw'));
    expect(insert?.values[0]).toBe('00000000-0000-0000-0000-000000000000');
    expect(insert?.values[2]).not.toContain('sha1');
    expect(logs).toEqual([{ msg: 'client beacon', fields: { releases: 'sha1', events: 1 } }]);
  });

  it('rejects identifiers in the batch', async () => {
    const { api } = setup();
    const body = { events: [{ name: 'x', ts: '2026-12-12T09:59:00Z', props: {}, sessionId: 's1' }] };
    expect((await call(api.ingestAnonymousEvents, { path: '/api/analytics/v1/anonymous-events', body })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/health', () => {
  it('reports health from the database only and works in maintenance', async () => {
    const { api } = setup(() => [], { maintenance: true });
    const { result } = await call(api.getHealth, { path: '/api/analytics/v1/health' });
    expect(result?.body).toEqual({ status: 'ok', module: 'analytics', version: 'abc123' });
    expect(contractErrors('Health', result?.body, 'shared')).toEqual([]);
    const down = setup(() => new Error('db down'));
    expect((await call(down.api.getHealth, { path: '/api/analytics/v1/health' })).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
