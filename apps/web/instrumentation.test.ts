import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Envelope = [{ trace?: Record<string, unknown> }, [{ type: string }, Record<string, unknown>][]];

const OURS = { release: 'deadbeef', environment: 'production' };

/** Through the installed SDK: it decides what it collects and whether our scrubber runs, and both can change with a version. */
describe.each(['node', 'edge'])('what Sentry gets from the %s runtime', (runtime) => {
  const probe = resolve(import.meta.dirname, '../../packages/server/src/obs/test/sentry-probe.mjs');
  const out = execFileSync('node', [probe, runtime], { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const { envelopes, outgoingHeaders } = JSON.parse(out) as { envelopes: Envelope[]; outgoingHeaders: Record<string, string> };
  const items = envelopes.flatMap(([, list]) => list);
  const all = (type: string) => items.filter(([header]) => header.type === type).map(([, item]) => item);
  const only = (type: string, transaction: string) => {
    const found = all(type).filter((item) => item['transaction'] === transaction);
    expect(found).toHaveLength(1);
    return found[0];
  };

  it('is errors and traces, each through the scrubber, and counts without a user', () => {
    expect(items.map(([header]) => header.type).filter((type) => !['client_report', 'sessions'].includes(type)).sort()).toEqual([...Array<string>(4).fill('event'), 'transaction', 'transaction']);
    for (const item of all('client_report')) expect(item).toEqual({ timestamp: expect.any(Number), discarded_events: expect.any(Array) });
    // With a release, the SDK for Node.js also counts the requests of each minute by outcome.
    const minute = { started: expect.any(String), exited: expect.any(Number), errored: expect.any(Number), crashed: expect.any(Number) };
    if (runtime === 'node') expect(all('sessions').length).toBeGreaterThan(0);
    for (const item of all('sessions')) {
      expect(item).toEqual({ aggregates: expect.any(Array), attrs: OURS });
      for (const counts of item['aggregates'] as unknown[]) expect(counts).toEqual(minute);
    }
  });

  it('keeps the route, the module, the times and the error', () => {
    const name = 'GET /api/planner/v1/ical/[token]';
    expect(only('transaction', name)).toMatchObject({
      tags: { app: 'web', module: 'planner' },
      request: { method: 'GET', url: '/api/planner/v1/ical/[token]' },
      contexts: { trace: { op: 'http.server', data: { 'http.method': 'GET', 'http.route': '/api/planner/v1/ical/[token]' } } },
      spans: expect.arrayContaining([
        expect.objectContaining({ op: 'http.client', data: expect.objectContaining({ 'http.response.status_code': 200 }) }),
        expect.objectContaining({ op: 'db', description: 'select', status: 'internal_error' }),
      ]),
    });
    expect(only('event', name)).toMatchObject({
      tags: { app: 'web', module: 'planner', method: 'GET', correlationId: 'corr-12345678' },
      exception: { values: [{ type: 'Error', value: 'no user_[id] ([email], [ip], [ip], [id]) at https://qmath.example/api/planner/v1/ical/[token]', stacktrace: { frames: expect.any(Array) } }] },
    });
  });

  it('has no correlation ID on a trace, which starts before the middleware adds one, and none that the middleware would refuse', () => {
    expect(all('transaction').map((item) => (item['tags'] as Record<string, unknown>)['correlationId'])).toEqual([undefined, undefined]);
    expect(only('event', 'GET /en/people/[id]/[id]/[id]/[id]/[id]/[id]/act')?.['tags']).toEqual({ app: 'web', method: 'GET' });
  });

  it('masks a path without a known route whole, whatever characters are in it', () => {
    const path = '/en/people/[id]/[id]/[id]/[id]/[id]/[id]/act';
    for (const type of ['event', 'transaction']) expect(only(type, `GET ${path}`)?.['request']).toEqual({ method: 'GET', url: expect.stringMatching(/\/en\/people(\/\[id\]){6}\/act$/) });
    expect(only('event', `GET ${path}`)).toMatchObject({ exception: { values: [{ value: expect.stringMatching(/ at https:\/\/qmath\.example\/en\/people(\/\[id\]){6}\/act$/) }] } });
  });

  it('takes release and environment from our options, also when the client sends others', () => {
    for (const item of [...all('event'), ...all('transaction')]) expect(item).toMatchObject(OURS);
    const headers = envelopes.flatMap(([header]) => (header.trace ? [header.trace] : []));
    expect(headers).toHaveLength(6);
    for (const header of headers) expect(header).toMatchObject(OURS);
    // The trace of the client goes on, so its `baggage` was read.
    expect(headers.filter((header) => header['trace_id'] === '0af7651916cd43dd8448eb211c80319c')).toHaveLength(2);
  });

  it('sends the alert of each module as its own message, without the stack trace they share', () => {
    const alerts = all('event').filter((item) => (item['tags'] as Record<string, unknown>)['alert'] === 'dead-letter-depth');
    expect(alerts.map((item) => [item['message'], item['exception']])).toEqual([
      ['RB-07: dead-letter queue not empty (dead-letter-depth, exams)', undefined],
      ['RB-07: dead-letter queue not empty (dead-letter-depth, billing)', undefined],
    ]);
  });

  it('has no address, header, cookie, query, user or secret path in it', () => {
    // The lines of our source around an error are public; the probe has the made-up secrets in its own.
    const sent = JSON.stringify(envelopes, (key, value: unknown) => (['pre_context', 'context_line', 'post_context'].includes(key) ? undefined : value));
    expect(sent.match(/\w*SECRET\w*|OUT(QUERY|HEADER)|example\.se|9\.8\.7\.6|127\.0\.0\.1|2a02:|ffff:|ip_address|user.agent|cookie|x-forwarded-for/gi)).toBeNull();
  });

  it('adds no trace header to a request to a vendor', () => {
    expect(Object.keys(outgoingHeaders).filter((name) => /baggage|trace/i.test(name))).toEqual([]);
  });
});
