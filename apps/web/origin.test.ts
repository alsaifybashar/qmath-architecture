import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { allowedOrigins, originProblem } from './origin';

const APP = 'https://app.qmath.invalid';
const allowed = allowedOrigins({ APP_BASE_URL: `${APP}/`, VERCEL_URL: 'qmath-web-abc123.vercel.app' });
const req = (path: string, init: { method?: string; origin?: string; authorization?: string } = {}) =>
  new Request(`${APP}${path}`, {
    method: init.method ?? 'POST',
    headers: {
      cookie: 'sb-access-token=x',
      ...(init.origin === undefined ? {} : { origin: init.origin }),
      ...(init.authorization === undefined ? {} : { authorization: init.authorization }),
    },
  });
const code = (request: Request) => originProblem(request, allowed)?.code;

describe('originProblem', () => {
  it('lets a cookie write from the app origin, or from the preview deployment origin, through', () => {
    expect(code(req('/api/exams/v1/exams', { origin: APP }))).toBeUndefined();
    expect(code(req('/api/planner/v1/items/x', { method: 'DELETE', origin: 'https://qmath-web-abc123.vercel.app' }))).toBeUndefined();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses a %s from a foreign, opaque or missing Origin with 403 FORBIDDEN', (method) => {
    for (const origin of ['https://evil.qmath.invalid', 'null', undefined]) {
      const problem = originProblem(req('/api/profile/v1/me', { method, ...(origin === undefined ? {} : { origin }) }), allowed);
      expect(problem).toBeInstanceOf(ProblemError);
      expect(problem?.code).toBe('FORBIDDEN');
    }
  });

  it('leaves reads, pages, Bearer requests, jobs, consumers and webhooks alone', () => {
    const evil = 'https://evil.qmath.invalid';
    expect(code(req('/api/exams/v1/exams', { method: 'GET', origin: evil }))).toBeUndefined();
    expect(code(req('/api/exams/v1/exams', { method: 'HEAD' }))).toBeUndefined();
    expect(code(req('/auth/callback', { origin: evil }))).toBeUndefined();
    expect(code(req('/api/exams/v1/exams', { origin: evil, authorization: 'Bearer token' }))).toBeUndefined();
    expect(code(req('/api/internal/jobs/exams-symbolic'))).toBeUndefined();
    expect(code(req('/api/internal/consumers/admin'))).toBeUndefined();
    expect(code(req('/api/billing/v1/webhooks/stripe'))).toBeUndefined();
    expect(code(req('/api/notifications/v1/webhooks/resend'))).toBeUndefined();
    expect(code(req('/api/notifications/v1/unsubscribe?token=abc'))).toBeUndefined();
  });

  it('checks sign-out, and paths that only look exempt', () => {
    const evil = 'https://evil.qmath.invalid';
    expect(code(req('/auth/signout', { origin: evil }))).toBe('FORBIDDEN');
    expect(code(req('/auth/signout', { origin: APP }))).toBeUndefined();
    expect(code(req('/api//internal/x'))).toBe('FORBIDDEN');
    expect(code(req('/api/internal/%2e%2e/profile/v1/me'))).toBe('FORBIDDEN');
    expect(code(req('/api/notifications/v1/unsubscribe/x'))).toBe('FORBIDDEN');
  });

  it('accepts the analytics batch sent with fetch(keepalive) from the app, which carries its Origin', () => {
    expect(code(req('/api/analytics/v1/events', { origin: APP }))).toBeUndefined();
  });

  it('allows localhost only in development', () => {
    expect(allowedOrigins({ NODE_ENV: 'development' }).has('http://localhost:3000')).toBe(true);
    expect(allowedOrigins({ NODE_ENV: 'production' }).has('http://localhost:3000')).toBe(false);
  });

  it('allows nothing when no origin is configured', () => {
    expect(allowedOrigins({}).size).toBe(0);
    expect(originProblem(req('/api/exams/v1/exams', { origin: APP }), allowedOrigins({}))?.code).toBe('FORBIDDEN');
  });
});
