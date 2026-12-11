import { describe, expect, it, vi } from 'vitest';
import { problems } from '../problem.js';
import { notFoundRoute, route } from './route.js';

const request = (headers: Record<string, string> = {}) => new Request('https://app.example/api/exams/v1/x', { headers });

describe('route', () => {
  it('adds x-correlation-id to a Response, keeping a valid client-supplied id', async () => {
    const handler = route(() => Response.json({ ok: true }));
    const response = await handler(request({ 'x-correlation-id': 'client-corr-1234' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-correlation-id')).toBe('client-corr-1234');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('serialises an HttpResult', async () => {
    const handler = route((_req, ctx) => ({ status: 201, body: { id: ctx.correlationId } }));
    const response = await handler(request());
    expect(response.status).toBe(201);
    const body = (await response.json()) as { id: string };
    expect(body.id).toBe(response.headers.get('x-correlation-id'));
  });

  it('turns a thrown ProblemError into problem+json with the correlation id', async () => {
    const handler = route(() => {
      throw problems.quotaExceeded('daily', { retryAfterSec: 60 });
    });
    const response = await handler(request());
    expect(response.status).toBe(429);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(response.headers.get('retry-after')).toBe('60');
    const body = (await response.json()) as { code: string; correlationId: string };
    expect(body.code).toBe('QUOTA_EXCEEDED');
    expect(body.correlationId).toBe(response.headers.get('x-correlation-id'));
  });

  it('hides unexpected errors behind a 500 INTERNAL_ERROR', async () => {
    const handler = route(() => {
      throw new Error('secret connection string');
    });
    const response = await handler(request());
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).toContain('INTERNAL_ERROR');
    expect(text).not.toContain('secret');
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
  });

  it('passes extra arguments such as route params through', async () => {
    const handler = route((_req, _ctx, context: { params: Promise<{ id: string }> }) => context.params.then((p) => ({ status: 200, body: p })));
    const response = await handler(request(), { params: Promise.resolve({ id: 'abc' }) });
    expect(await response.json()).toEqual({ id: 'abc' });
  });

  it('never logs the request path, which can carry a token (api.md §2.1)', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const handler = route(() => {
        throw new Error('boom');
      });
      const response = await handler(new Request('https://app.example/api/planner/v1/ical/secret-token-123.ics'));
      expect(response.status).toBe(500);
      const logged = write.mock.calls.map((call) => String(call[0])).join('');
      expect(logged).toContain('route handler failed');
      expect(logged).not.toContain('secret-token-123');
      expect(logged).not.toContain('/api/planner');
    } finally {
      write.mockRestore();
    }
  });

  it('answers unknown API paths with problem+json NOT_FOUND', async () => {
    const response = await notFoundRoute(request());
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(((await response.json()) as { code: string }).code).toBe('NOT_FOUND');
  });
});
