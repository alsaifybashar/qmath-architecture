import { describe, expect, it, vi } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { CostSourceError, normaliseLines, runCostSnapshot, snapshotDay, type CostSource } from './cost-snapshot.js';
import { vercelCostSource } from './vercel-costs.js';

interface Write {
  actor: Actor;
  values: readonly unknown[];
}

/** One row per scope, unpacked from the multi-row upsert's arrays: [day, source, scope, amount]. */
const rows = (writes: Write[]) =>
  writes.flatMap((w) => (w.values[3] as string[]).map((scope, i) => [w.values[0], w.values[1], scope, (w.values[4] as string[])[i]]));

function fakeDb(failFor?: string) {
  const writes: Write[] = [];
  const db: ModuleDb = {
    async run(actor, fn) {
      const pending: Write[] = [];
      const result = await fn({
        query: async (text: string, values?: readonly unknown[]) => {
          expect(text).toContain('on conflict (period_date, source, scope) do update');
          if (values?.[1] === failFor) throw new Error('connection reset');
          pending.push({ actor, values: values ?? [] });
          return { rows: [] };
        },
      });
      writes.push(...pending);
      return result;
    },
    end: async () => undefined,
  };
  return { db, writes };
}

const source = (name: CostSource['name'], daily: CostSource['daily']): CostSource => ({ name, daily });
const now = new Date('2026-12-13T07:00:00Z');
const noSleep = { sleep: async () => undefined };

describe('snapshotDay', () => {
  it('is the previous UTC day, across a month and a year boundary', () => {
    expect(snapshotDay(now)).toBe('2026-12-12');
    expect(snapshotDay(new Date('2027-01-01T00:30:00Z'))).toBe('2026-12-31');
  });
});

describe('normaliseLines', () => {
  it('sums lines per scope', () => {
    expect([...normaliseLines([{ scope: 'total', amountUsd: 1.5 }, { scope: 'total', amountUsd: 2 }, { scope: 'tutor', amountUsd: 3 }])])
      .toEqual([['total', 3.5], ['tutor', 3]]);
  });
  it.each([
    [{ scope: 'nope', amountUsd: 1 }],
    [{ scope: 'total', amountUsd: -1 }],
    [{ scope: 'total', amountUsd: Number.NaN }],
    [{ scope: 'total', amountUsd: 1e9 }],
  ])('rejects %o', (line) => {
    expect(() => normaliseLines([line])).toThrow();
  });
});

describe('runCostSnapshot', () => {
  it('writes each source as the system actor for yesterday', async () => {
    const { db, writes } = fakeDb();
    const result = await runCostSnapshot(
      db,
      [
        source('vercel', async (day) => (day === '2026-12-12' ? [{ scope: 'total', amountUsd: 12.345678 }] : [])),
        source('bedrock', async () => [{ scope: 'total', amountUsd: 4 }, { scope: 'tutor', amountUsd: 4 }]),
      ],
      { now, ...noSleep },
    );
    expect(result).toEqual({
      day: '2026-12-12',
      sources: [
        { source: 'vercel', status: 'ok', lines: 1 },
        { source: 'bedrock', status: 'ok', lines: 2 },
      ],
    });
    expect(writes.every((w) => w.actor.kind === 'system')).toBe(true);
    expect(rows(writes)).toEqual([
      ['2026-12-12', 'vercel', 'total', '12.3457'],
      ['2026-12-12', 'bedrock', 'total', '4.0000'],
      ['2026-12-12', 'bedrock', 'tutor', '4.0000'],
    ]);
  });

  it('retries a failing source with backoff and then succeeds', async () => {
    const { db, writes } = fakeDb();
    const daily = vi.fn<CostSource['daily']>()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValue([{ scope: 'total', amountUsd: 1 }]);
    const sleep = vi.fn(async () => undefined);
    const result = await runCostSnapshot(db, [source('supabase', daily)], { now, sleep, backoffMs: 100 });
    expect(result.sources[0]).toMatchObject({ status: 'ok' });
    expect(daily).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[100], [200]]);
    expect(writes).toHaveLength(1);
  });

  it('isolates a source that keeps failing, and a write that fails, from the others', async () => {
    const { db, writes } = fakeDb('supabase');
    const result = await runCostSnapshot(
      db,
      [
        source('vercel', async () => {
          throw new CostSourceError('vercel billing HTTP 503');
        }),
        source('supabase', async () => [{ scope: 'total', amountUsd: 2 }]),
        source('bedrock', async () => [{ scope: 'total', amountUsd: 3 }]),
      ],
      { now, ...noSleep },
    );
    expect(result.sources).toEqual([
      { source: 'vercel', status: 'failed', lines: 0, error: 'vercel billing HTTP 503' },
      { source: 'supabase', status: 'failed', lines: 0, error: 'Error' },
      { source: 'bedrock', status: 'ok', lines: 1 },
    ]);
    expect(rows(writes).map((r) => r[1])).toEqual(['bedrock']);
  });

  it('does not retry or write a reply that fails validation', async () => {
    const { db, writes } = fakeDb();
    const daily = vi.fn<CostSource['daily']>().mockResolvedValue([{ scope: 'total', amountUsd: 1 }, { scope: 'x', amountUsd: 1 }]);
    const result = await runCostSnapshot(db, [source('other', daily)], { now, ...noSleep });
    expect(result.sources[0]).toEqual({ source: 'other', status: 'failed', lines: 0, error: 'invalid: unknown scope "x"' });
    expect(daily).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it('does not retry a permanent failure', async () => {
    const { db } = fakeDb();
    const daily = vi.fn<CostSource['daily']>().mockRejectedValue(new CostSourceError('vercel billing HTTP 403', false));
    const result = await runCostSnapshot(db, [source('vercel', daily)], { now, ...noSleep });
    expect(result.sources[0]).toMatchObject({ status: 'failed', error: 'vercel billing HTTP 403' });
    expect(daily).toHaveBeenCalledTimes(1);
  });

  it('gives a hanging source an abortable signal per attempt', async () => {
    const { db } = fakeDb();
    const hang: CostSource['daily'] = (_day, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const result = await runCostSnapshot(db, [source('vercel', hang)], { now, timeoutMs: 5, attempts: 2, ...noSleep });
    expect(result.sources[0]).toEqual({ source: 'vercel', status: 'failed', lines: 0, error: 'TimeoutError' });
  });

  it('is idempotent: a rerun upserts the same day', async () => {
    const { db, writes } = fakeDb();
    const sources = [source('vercel', async () => [{ scope: 'total', amountUsd: 5 }])];
    await runCostSnapshot(db, sources, { now, ...noSleep });
    await runCostSnapshot(db, sources, { now, ...noSleep });
    expect(rows(writes)).toEqual([
      ['2026-12-12', 'vercel', 'total', '5.0000'],
      ['2026-12-12', 'vercel', 'total', '5.0000'],
    ]);
  });
});

describe('vercelCostSource', () => {
  const reply = (body: string, status = 200) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it('sums BilledCost over the FOCUS records of the day', async () => {
    const fetch = reply('{"BilledCost":1.25,"BillingCurrency":"USD"}\n{"BilledCost":"0.75","BillingCurrency":"USD"}\n\n');
    const lines = await vercelCostSource({ token: 'tok', teamId: 'team_1', fetch }).daily('2026-12-12', AbortSignal.timeout(1000));
    expect(lines).toEqual([{ scope: 'total', amountUsd: 2 }]);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      'https://api.vercel.com/v1/billing/charges?teamId=team_1&from=2026-12-12T00%3A00%3A00.000Z&to=2026-12-13T00%3A00%3A00.000Z',
    );
    expect(init?.headers).toEqual({ authorization: 'Bearer tok' });
  });

  it.each([
    ['an HTTP error', reply('nope', 403), 'vercel billing HTTP 403'],
    ['a non-JSON line', reply('<html>'), 'vercel billing: a line is not JSON'],
    ['another currency', reply('{"BilledCost":1,"BillingCurrency":"EUR"}'), 'vercel billing: currency is not USD'],
    ['a missing cost', reply('{"BillingCurrency":"USD"}'), 'vercel billing: BilledCost is not a number'],
  ])('fails on %s without leaking the body', async (_case, fetch, message) => {
    await expect(vercelCostSource({ token: 'tok', teamId: 't', fetch }).daily('2026-12-12', AbortSignal.timeout(1000)))
      .rejects.toMatchObject({ name: 'CostSourceError', message });
  });

  it.each([[503, true], [429, true], [401, false]])('marks HTTP %i retryable=%s', async (status, retryable) => {
    const error = await vercelCostSource({ token: 'tok', teamId: 't', fetch: reply('x', status) })
      .daily('2026-12-12', AbortSignal.timeout(1000))
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ retryable });
  });
});
