import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler } from '../src/handler.js';
import type { HandlerOptions } from '../src/handler.js';
import type { HttpEvent } from '../src/http.js';
import { MaintenanceChecker } from '../src/maintenance.js';
import { problems } from '../src/problem.js';
import { InMemoryPersistenceLayer, flagFetch, lambdaContext, quietMetrics, silentLogger } from './helpers.js';

const KEY = '0f8fad5b-d9cb-469f-a165-70867728950e';

function event(overrides: Partial<HttpEvent> = {}): HttpEvent {
  return {
    rawPath: '/exams/v1/exams',
    requestContext: { http: { method: 'GET' } },
    headers: {},
    ...overrides,
  };
}

function post(headers: Record<string, string>, body = '{"n":1}', uid = 'user-1'): HttpEvent {
  return event({
    requestContext: { http: { method: 'POST' }, authorizer: { jwt: { claims: { 'qm:uid': uid } } } },
    headers,
    body,
  });
}

function setup(handle: Parameters<typeof createHandler>[1], overrides: Partial<HandlerOptions> = {}) {
  const metrics = quietMetrics();
  const addMetric = vi.spyOn(metrics, 'addMetric');
  const store = new InMemoryPersistenceLayer();
  const handler = createHandler(
    { module: 'exams', logger: silentLogger(), metrics, maintenance: false, idempotency: { persistenceStore: store }, ...overrides },
    handle,
  );
  return { handler, addMetric, store };
}

describe('createHandler', () => {
  it('returns the route result as JSON with a generated correlation id', async () => {
    const { handler } = setup(() => Promise.resolve({ statusCode: 200, body: { hello: 'world' } }));
    const res = await handler(event(), lambdaContext);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body ?? '')).toEqual({ hello: 'world' });
    expect(res.headers['x-correlation-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('echoes a client correlation id and exposes request details to the route', async () => {
    const seen: Record<string, unknown> = {};
    const { handler } = setup((ctx) => {
      Object.assign(seen, { id: ctx.correlationId, locale: ctx.locale, method: ctx.method, path: ctx.path, q: ctx.query });
      return Promise.resolve({ statusCode: 204 });
    });
    const res = await handler(
      event({ headers: { 'X-Correlation-Id': 'client-corr-1', 'Accept-Language': 'sv-SE,sv;q=0.9' }, queryStringParameters: { a: '1' } }),
      lambdaContext,
    );
    expect(res.headers['x-correlation-id']).toBe('client-corr-1');
    expect(seen).toEqual({ id: 'client-corr-1', locale: 'sv', method: 'GET', path: '/exams/v1/exams', q: { a: '1' } });
  });

  it('maps a thrown ProblemError to problem+json with the correlation id', async () => {
    const { handler } = setup(() => Promise.reject(problems.quotaExceeded('daily', { retryAfterSec: 3600, detail: 'Daily tutor quota reached' })));
    const res = await handler(event({ headers: { 'x-correlation-id': 'client-corr-1' } }), lambdaContext);
    expect(res.statusCode).toBe(429);
    expect(res.headers['content-type']).toBe('application/problem+json');
    expect(JSON.parse(res.body ?? '')).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      status: 429,
      correlationId: 'client-corr-1',
      retryAfterSec: 3600,
      extra: { scope: 'daily' },
    });
  });

  it('hides unexpected errors behind a generic 500 problem', async () => {
    const { handler } = setup(() => Promise.reject(new Error('secret table name qmath-prod-x')));
    const res = await handler(event(), lambdaContext);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
    expect(JSON.parse(res.body ?? '')).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
  });

  it('turns a malformed body into VALIDATION_FAILED via ctx.json()', async () => {
    const { handler } = setup((ctx) => Promise.resolve({ statusCode: 200, body: ctx.json() }));
    const res = await handler(post({}, '{oops'), lambdaContext);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body ?? '').code).toBe('VALIDATION_FAILED');
  });

  it('emits request, error and latency metrics', async () => {
    const { handler, addMetric } = setup(() => Promise.reject(problems.dependencyUnavailable()));
    await handler(event(), lambdaContext);
    const names = addMetric.mock.calls.map((c) => c[0]);
    expect(names).toEqual(['HttpRequests', 'HttpServerErrors', 'HttpLatency']);
  });

  it('does not count client errors as server errors', async () => {
    const { handler, addMetric } = setup(() => Promise.reject(problems.notFound()));
    await handler(event(), lambdaContext);
    expect(addMetric.mock.calls.map((c) => c[0])).toEqual(['HttpRequests', 'HttpLatency']);
  });

  it('gzips large responses for clients that accept it', async () => {
    const body = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, title: 'exercise title' })) };
    const { handler } = setup(() => Promise.resolve({ statusCode: 200, body }));
    const res = await handler(event({ headers: { 'accept-encoding': 'gzip' } }), lambdaContext);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(Buffer.from(res.body ?? '', 'base64')).toString())).toEqual(body);
  });

  describe('maintenance mode', () => {
    beforeEach(() => {
      vi.stubEnv('QMATH_ENV', 'dev');
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    const flag = { enabled: true, until: new Date(Date.now() + 120_000).toISOString(), message_en: 'Back soon', message_sv: 'Snart tillbaka' };
    const withFlag = (value: unknown) => ({ maintenance: new MaintenanceChecker({ module: 'exams', fetchFn: flagFetch(value) }) });

    it('answers 503 MAINTENANCE without calling the route', async () => {
      const route = vi.fn(() => Promise.resolve({ statusCode: 200 }));
      const { handler } = setup(route, withFlag(flag));
      const res = await handler(event({ headers: { 'x-correlation-id': 'client-corr-1' } }), lambdaContext);
      expect(route).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(503);
      expect(res.headers['content-type']).toBe('application/problem+json');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(120);
      expect(JSON.parse(res.body ?? '')).toMatchObject({
        code: 'MAINTENANCE',
        status: 503,
        correlationId: 'client-corr-1',
        message: { en: 'Back soon', sv: 'Snart tillbaka' },
        extra: { module: 'exams', until: flag.until },
      });
    });

    it('keeps GET /v1/health and admin routes available', async () => {
      const { handler } = setup(() => Promise.resolve({ statusCode: 200, body: { status: 'ok' } }), withFlag(flag));
      expect((await handler(event({ rawPath: '/v1/health' }), lambdaContext)).statusCode).toBe(200);
      const admin = event({ rawPath: '/admin/v1/exams', requestContext: { http: { method: 'POST' } } });
      expect((await handler(admin, lambdaContext)).statusCode).toBe(200);
    });

    it('serves traffic when the flag cannot be read (bundled default)', async () => {
      const failing = new MaintenanceChecker({ module: 'exams', fetchFn: () => Promise.reject(new Error('down')), onError: () => undefined });
      const { handler } = setup(() => Promise.resolve({ statusCode: 200 }), { maintenance: failing });
      expect((await handler(event(), lambdaContext)).statusCode).toBe(200);
    });
  });

  describe('ctx.idempotent', () => {
    it('replays the first response for the same key and body', async () => {
      const route = vi.fn((ctx: Parameters<Parameters<typeof createHandler>[1]>[0]) =>
        ctx.idempotent(() => Promise.resolve({ statusCode: 201, body: { id: route.mock.calls.length } }), { required: true }),
      );
      const { handler } = setup(route);
      const first = await handler(post({ 'idempotency-key': KEY }), lambdaContext);
      const second = await handler(post({ 'idempotency-key': KEY }), lambdaContext);
      expect(first.statusCode).toBe(201);
      expect(second.body).toBe(first.body);
    });

    it('returns 409 IDEMPOTENCY_KEY_REUSED for the same key with a different body', async () => {
      const { handler } = setup((ctx) => ctx.idempotent(() => Promise.resolve({ statusCode: 201 }), { required: true }));
      await handler(post({ 'idempotency-key': KEY }, '{"n":1}'), lambdaContext);
      const res = await handler(post({ 'idempotency-key': KEY }, '{"n":2}'), lambdaContext);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body ?? '').code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('scopes keys to the caller', async () => {
      const fn = vi.fn(() => Promise.resolve({ statusCode: 201 }));
      const { handler } = setup((ctx) => ctx.idempotent(fn, { required: true }));
      await handler(post({ 'idempotency-key': KEY }, '{"n":1}', 'user-1'), lambdaContext);
      const other = await handler(post({ 'idempotency-key': KEY }, '{"n":2}', 'user-2'), lambdaContext);
      expect(other.statusCode).toBe(201);
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it('rejects a missing key on mandatory routes and a malformed key anywhere', async () => {
      const { handler } = setup((ctx) => ctx.idempotent(() => Promise.resolve({ statusCode: 201 }), { required: true }));
      const missing = await handler(post({}), lambdaContext);
      expect(missing.statusCode).toBe(400);
      expect(JSON.parse(missing.body ?? '')).toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'Idempotency-Key' }] } });
      const bad = await handler(post({ 'idempotency-key': 'nope' }), lambdaContext);
      expect(bad.statusCode).toBe(400);
    });

    it('just runs the function when the key is optional and absent', async () => {
      const fn = vi.fn(() => Promise.resolve({ statusCode: 200 }));
      const { handler, store } = setup((ctx) => ctx.idempotent(fn));
      await handler(post({}), lambdaContext);
      await handler(post({}), lambdaContext);
      expect(fn).toHaveBeenCalledTimes(2);
      expect(store.records.size).toBe(0);
    });
  });
});
