import { describe, expect, it, vi } from 'vitest';
import { NONCE_HEADER, createPlaneMiddleware } from './middleware.js';
import type { PlaneMiddlewareOptions } from './middleware.js';

function setup(overrides: Partial<PlaneMiddlewareOptions> = {}) {
  const forwarded: Headers[] = [];
  const middleware = createPlaneMiddleware({
    plane: 'web',
    forward: (headers) => {
      forwarded.push(headers);
      return new Response('page', { status: 200 });
    },
    supabaseUrl: 'https://proj.supabase.co',
    ...overrides,
  });
  return { middleware, forwarded };
}

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`https://app.example${path}`, { method, headers });

describe('createPlaneMiddleware', () => {
  it('forwards with a correlation id, nonce and CSP, and decorates the response', async () => {
    const { middleware, forwarded } = setup();
    const response = await middleware(get('/en'));
    expect(response.status).toBe(200);
    const id = response.headers.get('x-correlation-id');
    expect(id).toBeTruthy();
    expect(forwarded[0]?.get('x-correlation-id')).toBe(id);
    const nonce = forwarded[0]?.get(NONCE_HEADER);
    expect(nonce).toBeTruthy();
    expect(response.headers.get('content-security-policy')).toContain(`'nonce-${nonce}'`);
    expect(forwarded[0]?.get('content-security-policy')).toBe(response.headers.get('content-security-policy'));
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  });

  it('keeps a valid client correlation id and replaces a hostile one', async () => {
    const { middleware } = setup();
    expect((await middleware(get('/en', { 'x-correlation-id': 'client-corr-1234' }))).headers.get('x-correlation-id')).toBe('client-corr-1234');
    const replaced = (await middleware(get('/en', { 'x-correlation-id': 'bad id\twith spaces' }))).headers.get('x-correlation-id');
    expect(replaced).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('uses the report-only header when configured', async () => {
    const { middleware } = setup({ reportOnly: true });
    const response = await middleware(get('/en'));
    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(response.headers.get('content-security-policy-report-only')).toContain('script-src');
  });

  it('adds the extra request headers from the app', async () => {
    const { middleware, forwarded } = setup({ requestHeaders: () => ({ 'x-qmath-locale': 'sv' }) });
    await middleware(get('/sv'));
    expect(forwarded[0]?.get('x-qmath-locale')).toBe('sv');
  });

  it('forwards the refreshed session cookie and sets it on the response', async () => {
    const session = vi.fn(async () => ({ cookie: 'sb-x=new', setCookie: ['sb-x=new; HttpOnly', 'sb-x.1=; Max-Age=0'] }));
    const { middleware, forwarded } = setup({ session });
    const response = await middleware(get('/en', { cookie: 'sb-x=old' }));
    expect(forwarded[0]?.get('cookie')).toBe('sb-x=new');
    expect(response.headers.getSetCookie()).toEqual(['sb-x=new; HttpOnly', 'sb-x.1=; Max-Age=0']);
  });

  it('serves the iCal feed with no referrer and never refreshes the session on it', async () => {
    const session = vi.fn(async () => ({ cookie: 'sb-x=new', setCookie: ['sb-x=new; HttpOnly'] }));
    const { middleware, forwarded } = setup({ session });
    const response = await middleware(get('/api/planner/v1/ical/tok.ics', { cookie: 'sb-x=old' }));
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(session).not.toHaveBeenCalled();
    expect(forwarded[0]?.get('cookie')).toBe('sb-x=old');
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
    expect((await middleware(get('/api/planner/v1/ical-feed'))).headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  });

  it('serves the request with the old cookies when the session refresh fails', async () => {
    const { middleware, forwarded } = setup({ session: () => Promise.reject(new Error('auth down')) });
    const response = await middleware(get('/en', { cookie: 'sb-x=old' }));
    expect(response.status).toBe(200);
    expect(forwarded[0]?.get('cookie')).toBe('sb-x=old');
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('lets the app answer the request itself, still adding correlation id and security headers', async () => {
    const { middleware, forwarded } = setup({ intercept: () => new Response(null, { status: 307, headers: { location: '/en' } }) });
    const response = await middleware(get('/'));
    expect(response.status).toBe(307);
    expect(forwarded).toHaveLength(0);
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
    expect(response.headers.get('content-security-policy')).toBeTruthy();
  });

  describe('maintenance', () => {
    const maintenanceSource = vi.fn((module: string) =>
      Promise.resolve(module === 'exams' ? { enabled: true, until: null, message_en: 'Back soon', message_sv: 'Tillbaka snart' } : undefined),
    );

    it('returns 503 MAINTENANCE problem+json for a module in maintenance', async () => {
      const { middleware, forwarded } = setup({ maintenanceSource });
      const response = await middleware(get('/api/exams/v1/exams', {}, 'POST'));
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
      expect(response.headers.get('retry-after')).toBe('60');
      expect(response.headers.get('x-correlation-id')).toBeTruthy();
      expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      const body = (await response.json()) as { code: string; message: { en: string; sv: string }; extra: { module: string } };
      expect(body.code).toBe('MAINTENANCE');
      expect(body.message).toEqual({ en: 'Back soon', sv: 'Tillbaka snart' });
      expect(body.extra.module).toBe('exams');
      expect(forwarded).toHaveLength(0);
    });

    it('serves health, other modules and pages during maintenance', async () => {
      const { middleware, forwarded } = setup({ maintenanceSource });
      expect((await middleware(get('/api/exams/v1/health'))).status).toBe(200);
      expect((await middleware(get('/api/profile/v1/me'))).status).toBe(200);
      expect((await middleware(get('/en'))).status).toBe(200);
      expect(forwarded).toHaveLength(3);
    });

    it('does not look up unknown modules or non-API paths', async () => {
      const source = vi.fn(() => Promise.resolve(undefined));
      const { middleware } = setup({ maintenanceSource: source });
      await middleware(get('/api/nonsense/v1/x'));
      await middleware(get('/en'));
      expect(source).not.toHaveBeenCalled();
    });

    it('serves traffic when the flag cannot be read', async () => {
      const failing = vi.fn(() => Promise.reject(new Error('db down')));
      const { middleware } = setup({ maintenanceSource: failing });
      expect((await middleware(get('/api/exams/v1/exams'))).status).toBe(200);
    });

    it('never checks maintenance on the admin plane', async () => {
      const { middleware } = setup({ plane: 'admin', maintenanceSource });
      expect((await middleware(get('/api/exams/v1/exams'))).status).toBe(200);
      expect(maintenanceSource).not.toHaveBeenCalledWith('admin');
    });
  });

  it('answers a failure with a 500 problem+json instead of throwing', async () => {
    const { middleware } = setup({
      forward: () => {
        throw new Error('boom');
      },
    });
    const response = await middleware(get('/en'));
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    const body = (await response.json()) as { code: string; correlationId: string };
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.correlationId).toBe(response.headers.get('x-correlation-id'));
    expect(response.headers.get('content-security-policy')).toBeTruthy();
  });
});
