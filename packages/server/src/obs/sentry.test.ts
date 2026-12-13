import { describe, expect, it } from 'vitest';
import { buildSentryOptions, isEuSentryDsn, requestTags, scrubSentryEvent } from './sentry.js';

const EU_DSN = 'https://abc123@o4500.ingest.de.sentry.io/4511';

describe('isEuSentryDsn', () => {
  it('accepts only EU ingest hosts over https', () => {
    expect(isEuSentryDsn(EU_DSN)).toBe(true);
    expect(isEuSentryDsn('https://abc@o1.ingest.us.sentry.io/1')).toBe(false);
    expect(isEuSentryDsn('https://abc@o1.ingest.sentry.io/1')).toBe(false);
    expect(isEuSentryDsn('https://abc@evil.example/1?x=.ingest.de.sentry.io')).toBe(false);
    expect(isEuSentryDsn('http://abc@o1.ingest.de.sentry.io/1')).toBe(false);
    expect(isEuSentryDsn('not a url')).toBe(false);
  });
});

describe('buildSentryOptions', () => {
  it('is off without a DSN and refuses a non-EU DSN', () => {
    expect(buildSentryOptions({ app: 'web', env: {} })).toEqual({ ok: false, reason: 'no_dsn' });
    expect(buildSentryOptions({ app: 'web', env: { SENTRY_DSN: ' ' } })).toEqual({ ok: false, reason: 'no_dsn' });
    expect(buildSentryOptions({ app: 'web', env: { SENTRY_DSN: 'https://k@o1.ingest.us.sentry.io/1' } })).toEqual({ ok: false, reason: 'non_eu_dsn' });
  });

  it('builds options with no default PII, the app tag and the environment', () => {
    const result = buildSentryOptions({
      app: 'admin',
      env: { SENTRY_DSN: EU_DSN, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_SHA: 'deadbeef', SENTRY_TRACES_SAMPLE_RATE: '0.25' },
    });
    if (!result.ok) throw new Error('expected options');
    expect(result.options).toMatchObject({
      dsn: EU_DSN,
      environment: 'production',
      release: 'deadbeef',
      sendDefaultPii: false,
      tracesSampleRate: 0.25,
      initialScope: { tags: { app: 'admin' } },
    });
  });

  it('clamps and defaults the trace sample rate', () => {
    const rate = (raw: string | undefined) => {
      const r = buildSentryOptions({ app: 'web', env: { SENTRY_DSN: EU_DSN, SENTRY_TRACES_SAMPLE_RATE: raw } });
      return r.ok ? r.options.tracesSampleRate : -1;
    };
    expect(rate('7')).toBe(1);
    expect(rate('-1')).toBe(0);
    expect(rate('abc')).toBe(0.1);
    expect(rate(undefined)).toBe(0.1);
  });
});

describe('scrubSentryEvent', () => {
  it('drops user, cookies, body and query string and keeps only the correlation id header', () => {
    const out = scrubSentryEvent({
      user: { id: 'u1', email: 'eva@example.se', ip_address: '1.2.3.4' },
      server_name: 'host',
      message: 'failed for eva@example.se',
      request: {
        url: 'https://qmath.example/api/exams/v1/exams?token=abc',
        cookies: { sb: 'x' },
        headers: { authorization: 'Bearer abcdefghij', cookie: 'a=b', 'x-correlation-id': 'corr-12345678' },
        data: { answer: '42' },
        query_string: 'token=abc',
      },
      exception: { values: [{ value: 'cannot send to eva@example.se' }] },
      extra: { prompt: 'secret', examId: 'E1' },
      breadcrumbs: [{ message: 'mail eva@example.se', data: { email: 'eva@example.se', url: '/x' } }],
      tags: { module: 'exams' },
    });
    expect(out).toEqual({
      message: 'failed for [email]',
      request: { url: 'https://qmath.example/api/exams/v1/exams', headers: { 'x-correlation-id': 'corr-12345678' } },
      exception: { values: [{ value: 'cannot send to [email]' }] },
      extra: { prompt: '[redacted]', examId: 'E1' },
      breadcrumbs: [{ message: 'mail [email]', data: { email: '[redacted]', url: '/x' } }],
      tags: { module: 'exams' },
    });
    expect(JSON.stringify(out)).not.toContain('eva@example.se');
  });
});

describe('scrubSentryEvent spans', () => {
  it('strips query strings and masks personal data in spans and the transaction name', () => {
    const out = scrubSentryEvent({
      transaction: 'GET /api/profile/v1/me?token=abc',
      spans: [{ description: 'GET https://x.example/a?email=eva@example.se', data: { 'http.url': 'x', email: 'eva@example.se' } }],
    });
    expect(out.transaction).toBe('GET /api/profile/v1/me');
    expect(out.spans?.[0]?.description).toBe('GET https://x.example/a');
    expect(JSON.stringify(out)).not.toContain('eva@example.se');
  });
});

describe('requestTags', () => {
  it('derives the module from the API path and reads the correlation id', () => {
    expect(requestTags({ path: '/api/exams/v1/exams/E1/submit?x=1', method: 'POST', headers: { 'x-correlation-id': 'corr-12345678' } })).toEqual({
      method: 'POST',
      module: 'exams',
      correlationId: 'corr-12345678',
    });
  });

  it('omits the module for non-module paths and takes the first of repeated headers', () => {
    expect(requestTags({ path: '/en/lessons', method: 'GET', headers: { 'x-correlation-id': ['one-12345678', 'two'] } })).toEqual({
      method: 'GET',
      correlationId: 'one-12345678',
    });
    expect(requestTags({ path: '/api/admin/v1/ops', method: 'GET', headers: {} })).toEqual({ method: 'GET', module: 'admin' });
  });

  it('masks the unsubscribe token wherever the URL lands (CON-06)', () => {
    const url = 'https://qmath.example/api/notifications/v1/unsubscribe?token=01JF8Z.reminders.unsub-secret-456';
    const out = scrubSentryEvent({
      message: `failed ${url}`,
      request: { url, query_string: 'token=01JF8Z.reminders.unsub-secret-456' },
      transaction: `POST ${url}`,
      exception: { values: [{ value: `fetch ${url}` }] },
      breadcrumbs: [{ message: url, data: { url } }],
      spans: [{ description: `POST ${url}`, data: { 'url.full': url } }],
    });
    expect(JSON.stringify(out)).not.toContain('unsub-secret-456');
  });
});
