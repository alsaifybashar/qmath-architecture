import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, middleware } from '../middleware';

const request = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`https://app.example${path}`, { headers });

describe('web middleware', () => {
  it('redirects the root to the negotiated locale, with correlation id and security headers', async () => {
    const response = await middleware(request('/', { 'accept-language': 'sv-SE,sv;q=0.9' }));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://app.example/sv');
    expect(response.headers.get('vary')).toContain('Accept-Language');
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  });

  it('passes prefixed pages through to Next with the locale on the forwarded request', async () => {
    const response = await middleware(request('/sv'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-request-x-qmath-locale')).toBe('sv');
    expect(response.headers.get('x-middleware-request-x-nonce')).toBeTruthy();
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
  });

  it('does not redirect API routes', async () => {
    const response = await middleware(request('/api/profile/v1/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('runs on the Node.js runtime, which Vercel executes in the pinned arn1 region', () => {
    expect(config.runtime).toBe('nodejs');
  });

  it('skips static lesson bundles and framework assets', () => {
    const matcher = new RegExp(`^${config.matcher[0] ?? ''}$`);
    expect(matcher.test('/content/v1/en/catalog.json')).toBe(false);
    expect(matcher.test('/content/v1/premium/en/lesson.json')).toBe(true);
    expect(matcher.test('/_next/static/chunks/a.js')).toBe(false);
    expect(matcher.test('/api/exams/v1/exams')).toBe(true);
    expect(matcher.test('/sv/courses')).toBe(true);
  });
});
