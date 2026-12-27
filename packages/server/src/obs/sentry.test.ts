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
      attachStacktrace: false,
    });
    // On exit it sends a session with the user ID in it, past the scrubber.
    expect(result.options.integrations([{ name: 'Http' }, { name: 'ProcessSession' }])).toEqual([{ name: 'Http' }]);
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
  it('drops user, cookies, headers, body, query string and extra, and keeps the correlation id as a tag', () => {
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
      request: { url: 'https://qmath.example/api/exams/v1/exams' },
      exception: { values: [{ value: 'cannot send to [email]' }] },
      contexts: {},
      breadcrumbs: [{ message: 'mail [email]', data: { url: '/x' } }],
      tags: { module: 'exams', correlationId: 'corr-12345678' },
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

describe('scrubSentryEvent text and paths', () => {
  const text = (message: string) => scrubSentryEvent({ message }).message;

  it.each([
    ['GET /en/courses/01JDEVSEED0C0VRSE000000000/lessons?x=1#y', 'GET /en/courses/[id]/lessons'],
    ['render route (app) /[locale]/(app)/courses/[courseId]', 'render route (app) /[locale]/(app)/courses/[courseId]'],
    ['POST https://user:pass@api.stripe.com/v1/customers/cus_1', 'POST https://api.stripe.com/v1/customers/[id]'],
    ['GET /eva@example.se', 'GET /[id]'],
    ['GET https://x.example', 'GET https://x.example'],
    ['user 0b0f7c1e-1111-4222-8333-444455556666 from 2001:db8:0:0:0:0:0:1 and 10.0.0.7', 'user [id] from [ip] and [ip]'],
    ['at 12:30:45, 3 and/or 4', 'at 12:30:45, 3 and/or 4'],
    ["cannot open /en/people/O'Brien?s='x now", 'cannot open /en/people/[id] now'],
    ['user_01JDEVSEED0C0VRSE000000000 has cus_NffrFeUfNV2Hib and sub_1NffrFeUfNV2Hib', 'user_[id] has [id] and [id]'],
    ['no exercise_attempts in progress_percentage', 'no exercise_attempts in progress_percentage'],
  ])('%s', (from, to) => expect(text(from)).toBe(to));

  it.each(['1.2.3.4', '::ffff:1.2.3.4', '::1', 'fe80::1', '2a02::5', '2a02:1:2::', '2001:db8:0:0:0:0:0:1', '2001:DB8::A:1'])('masks the address %s', (ip) => {
    expect([text(ip), text(`from ${ip}, port 1`), text(`[${ip}]:443`), text(`ip_${ip}`)]).toEqual(['[ip]', 'from [ip], port 1', '[[ip]]:443', 'ip_[ip]']);
  });

  it.each([
    ['connect ECONNREFUSED ::ffff:9.8.7.6:443', 'connect ECONNREFUSED [ip]'],
    ['2a02:1:2:3:4:5:6:7:443', '[ip]'],
    ['2a02:1:2:3:4:5:6:7: refused', '[ip]: refused'],
    ['9.8.7.6:443', '[ip]:443'],
    ['[2a02::1]:443', '[[ip]]:443'],
    ['2a02::1:443', '[ip]'],
  ])('masks the whole address in %s', (from, to) => expect(text(from)).toBe(to));

  it.each(['12:30:45', '12:30:45:123', '2026-12-27T12:30:45Z', '1.2.3', 'std::sort', "'a'::text", 'a :: b', '00:1b:44:11:3a:b7'])('keeps %s, which is no address', (value) => {
    expect(text(value)).toBe(value);
  });

  it.each(["O'SECRET", '"SECRET', '`SECRET', '[SECRET', '(SECRET', '<SECRET>', 'a SECRET', '%20SECRET', 'åSECRET', '\\SECRET', 'x;SECRET', 'x\nSECRET', "x?a='SECRET", 'x?a=1?b="SECRET', 'x#SECRET'])(
    'masks %s in a URL and in a name that ends in one',
    (part) => {
      for (const url of [`/en/people/${part}`, `https://qmath.example/en/people/${part}`]) {
        const out = scrubSentryEvent({
          transaction: `GET ${url}`,
          request: { url },
          breadcrumbs: [{ data: { url } }],
          contexts: { trace: { data: { 'http.route': url } }, nextjs: { router_path: url } },
          spans: [{ op: 'http.client', description: `GET ${url}` }],
        });
        expect(JSON.stringify(out)).not.toContain('SECRET');
        expect(out.transaction).toMatch(/^GET (https:\/\/qmath\.example)?\/en\/people\/(\[id\]|x)$/);
      }
    },
  );

  it('masks an address or an odd host in a URL', () => {
    const url = (value: string) => scrubSentryEvent({ request: { url: value } }).request?.url;
    expect(['http://9.8.7.6:80/en', 'http://[2a02::5]:80/en', 'http://a:b@x.example/en', 'http://x\\SECRET/en'].map(url)).toEqual(['http://[ip]:80/en', 'http://[host]/en', 'http://x.example/en', 'http://[host]/en']);
  });

  it('uses the route in place of the path when Next.js knows it', () => {
    const request = { url: 'https://qmath.example/en/people/anna-svensson' };
    expect(scrubSentryEvent({ request, contexts: { nextjs: { router_path: '/[locale]/people/[name]' } } }).request?.url).toBe('/[locale]/people/[name]');
    expect(scrubSentryEvent({ request, contexts: { trace: { data: { 'http.route': '/[locale]/people/[name]' } } } }).request?.url).toBe('/[locale]/people/[name]');
  });

  it('keeps the page that failed when the route is the error page or the name of the middleware', () => {
    const request = { url: 'https://qmath.example/en/courses/01JDEVSEED0C0VRSE000000000?s=SECRET' };
    for (const route of ['/_error', 'middleware GET /en/act']) {
      const out = scrubSentryEvent({ request, contexts: { trace: { data: { 'http.route': route } } } });
      expect(out.request?.url).toBe('https://qmath.example/en/courses/[id]');
      expect(out.contexts).toEqual({ trace: { data: { 'http.route': route } } });
    }
    expect(scrubSentryEvent({ transaction: 'GET /_not-found' }).transaction).toBe('GET /_not-found');
  });

  it.each([
    ['resolve page server component "/en/people/[name]"', 'resolve page server component "/en/people/[name]"'],
    ['resolve page server component "/en/people/O\'SECRET"', 'resolve page server component "/en/people/[id]"'],
    ['component "/en/people/a"SECRET"', 'component "/en/people/[id]"'],
    ['component "/en/people" SECRET', 'component "/en/[id]'],
  ])('keeps the closing quote of a quoted route: %s', (from, to) => expect(scrubSentryEvent({ transaction: from }).transaction).toBe(to));

  it('drops a correlation ID that the middleware would refuse, from the tag and from the header', () => {
    const ids = (tag: string, header: string) => scrubSentryEvent({ tags: { correlationId: tag }, request: { headers: { 'x-correlation-id': header } } }).tags?.['correlationId'];
    expect(ids('eva@example.se', 'a b c d e f')).toBeUndefined();
    expect(ids('eva@example.se', 'corr-12345678')).toBe('corr-12345678');
  });

  it('leaves out local variables, console lines, unknown fields and the name in the header of the envelope', () => {
    const out = scrubSentryEvent({
      exception: { values: [{ type: 'Error', mechanism: { type: 'generic', synthetic: true, data: 'SECRET' }, stacktrace: { frames: [{ lineno: 3, vars: { answer: 'SECRET' }, ...{ later: 'SECRET' } }] } }] },
      breadcrumbs: [{ category: 'console', message: 'SECRET' }, { category: 'http', data: { method: 'GET', 'url.query': 'SECRET' } }],
      contexts: { nextjs: { request_path: '/SECRET', router_path: '/[locale]' }, other: 'SECRET' },
      sdkProcessingMetadata: { dynamicSamplingContext: { trace_id: '0af7651916cd43dd8448eb211c80319c', public_key: 'SECRET', release: 'SECRET', transaction: 'GET /SECRET' } },
      ...{ added_later: 'SECRET' },
    });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out).toMatchObject({
      exception: { values: [{ mechanism: { type: 'generic', synthetic: true }, stacktrace: { frames: [{ lineno: 3 }] } }] },
      contexts: { nextjs: { router_path: '/[locale]' } },
      sdkProcessingMetadata: { dynamicSamplingContext: { trace_id: '0af7651916cd43dd8448eb211c80319c' } },
    });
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
    const url = 'https://qmath.example/api/notifications/v1/unsubscribe?token=SECRETSECRETSECRET';
    const out = scrubSentryEvent({
      message: `failed ${url}`,
      request: { url, query_string: 'token=SECRETSECRETSECRET' },
      transaction: `POST ${url}`,
      exception: { values: [{ value: `fetch ${url}` }] },
      breadcrumbs: [{ message: url, data: { url } }],
      spans: [{ description: `POST ${url}`, data: { 'url.full': url } }],
    });
    expect(JSON.stringify(out)).not.toContain('SECRETSECRETSECRET');
  });
});
