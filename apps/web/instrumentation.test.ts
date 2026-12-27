import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Envelope = [{ trace?: Record<string, unknown> }, [{ type: string }, Record<string, unknown>][]];

/** Through the installed SDK: it decides what it collects and whether our scrubber runs, and both can change with a version. */
describe.each(['node', 'edge'])('what Sentry gets from the %s runtime', (runtime) => {
  const probe = resolve(import.meta.dirname, '../../packages/server/src/obs/sentry-probe.mjs');
  const out = execFileSync('node', [probe, runtime], { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const { envelopes, outgoingHeaders } = JSON.parse(out) as { envelopes: Envelope[]; outgoingHeaders: Record<string, string> };
  const items = envelopes.flatMap(([, list]) => list);
  const only = (type: string) => {
    const found = items.filter(([header]) => header.type === type);
    expect(found).toHaveLength(1);
    return found[0]?.[1];
  };

  it('is one error and one trace, each through the scrubber, and nothing of another kind', () => {
    expect(items.map(([header]) => header.type).filter((type) => type !== 'client_report').sort()).toEqual(['event', 'transaction']);
    expect(only('transaction')).toMatchObject({
      transaction: 'GET /api/planner/v1/ical/[token]',
      tags: { app: 'web', module: 'planner' },
      contexts: { trace: { op: 'http.server', data: { 'http.method': 'GET', 'http.route': '/api/planner/v1/ical/[token]' } } },
      spans: expect.arrayContaining([
        expect.objectContaining({ op: 'http.client', data: expect.objectContaining({ 'http.response.status_code': 200 }) }),
        expect.objectContaining({ op: 'db', description: 'select', status: 'internal_error' }),
      ]),
    });
    expect(only('event')).toMatchObject({
      transaction: 'GET /api/planner/v1/ical/[token]',
      tags: { app: 'web', module: 'planner', method: 'GET', correlationId: 'corr-12345678' },
      exception: { values: [{ type: 'Error', value: 'no user [id] ([email], [ip]) at https://qmath.example/api/planner/v1/ical/[token]' }] },
    });
  });

  it('has no address, header, cookie, query, user or secret path in it', () => {
    // The lines of our source around an error are public; the probe has the made-up secrets in its own.
    const sent = JSON.stringify(envelopes, (key, value: unknown) => (['pre_context', 'context_line', 'post_context'].includes(key) ? undefined : value));
    expect(sent.match(/\w*SECRET\w*|OUT(QUERY|HEADER)|example\.se|9\.8\.7\.6|127\.0\.0\.1|ip_address|user.agent|cookie|x-forwarded-for/gi)).toBeNull();
  });

  it('adds no trace header to a request to a vendor', () => {
    expect(Object.keys(outgoingHeaders).filter((name) => /baggage|trace/i.test(name))).toEqual([]);
  });
});
