import { MODULE_EVENT_MATRIX, eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { analyticsEventHandlers } from './handlers.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

const noWrite = async () => undefined;
const run = async <K extends keyof typeof eventFixtures>(
  detailType: K,
  tx: Sql,
  over: Partial<HandlerContext> = {},
  write: (key: string, body: string) => Promise<void> = noWrite,
) => {
  const handler = analyticsEventHandlers(write)[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  const f = eventFixtures[detailType];
  const event = { detailType, source: 'qmath.test', meta: f.meta, data: f.data } as unknown as ConsumedEvent<K>;
  await handler(event as never, { tx, replayName: null, sideEffects: true, ...over });
};

describe('analyticsEventHandlers', () => {
  it('registers every detail-type analytics consumes, so none is archived as ignored', () => {
    expect(Object.keys(analyticsEventHandlers(noWrite)).sort()).toEqual([...MODULE_EVENT_MATRIX.analytics.consumes].sort());
  });

  it('stores a learning event through the ANL-04 fact handler, which stops at the consent check without consent', async () => {
    const { tx, calls } = recorder();
    await run('lesson.completed', tx);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.some((c) => c.text.includes('analytics.events_raw'))).toBe(false);
  });
});

describe('user.consent.changed', () => {
  it('upserts the consent copy, guarded by event time so an older change loses', async () => {
    const { tx, calls } = recorder();
    await run('user.consent.changed', tx);
    expect(calls[0]?.text).toContain('insert into analytics.consent');
    expect(calls[0]?.text).toContain('where c.source_event_at < excluded.source_event_at');
    const meta = eventFixtures['user.consent.changed'].meta;
    expect(calls[0]?.values).toEqual([USER, 'b2c', true, false, '2026-12-01', meta.occurredAt]);
  });
});

describe('user.deleted', () => {
  it('erases rows by pseudonym, then the mapping and consent, then outbox traces and tombstone, then reports', async () => {
    const { tx, calls } = recorder((t) => (t.includes('erase_outbox') ? [{ n: 1 }] : t.includes('count(*)') ? [{ n: 2 }] : []));
    await run('user.deleted', tx);
    const steps = calls.map((c) => c.text);
    expect(steps.slice(0, 6).map((s) => /delete from analytics\.(\w+)/.exec(s)?.[1])).toEqual([
      'events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics', 'pseudonyms', 'consent',
    ]);
    for (const s of steps.slice(0, 4)) expect(s).toContain('where pseudo_id in (select pseudo_id from analytics.pseudonyms where user_id = $1)');
    expect(steps[6]).toContain('"analytics".idempotency_keys');
    expect(steps[7]).toBe('select "analytics".erase_outbox($1) as n');
    expect(steps[8]).toContain('"analytics".tombstones');
    expect(steps[9]).toContain('insert into "analytics".outbox');
    expect(steps).toHaveLength(10);
    for (const c of calls.slice(0, 9)) expect(c.values).toEqual([USER]);
    const [, source, type, json] = calls[9]?.values ?? [];
    expect([source, type]).toEqual(['qmath.analytics', 'gdpr.erasure.completed']);
    expect(JSON.parse(String(json)).data).toEqual({
      erasureRequestId: 'ers_01JF9A0001',
      userId: USER,
      module: 'analytics',
      deletedCounts: { events_raw: 2, daily_activity: 2, ux_funnel: 2, tutor_topics: 2, pseudonyms: 2, consent: 2, idempotency_keys: 2, outbox: 1 },
    });
  });

  it('propagates a failure so the transaction rolls back and the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(run('user.deleted', tx)).rejects.toThrow('db down');
  });
});

describe('user.export.requested', () => {
  it('writes the analytics part, then reports it', async () => {
    const written: { key: string; body: string }[] = [];
    const { tx, calls } = recorder((t) =>
      t.includes('from analytics.consent') ? [{ analytics: true }] : t.startsWith('select pseudo_id') ? [{ pseudo_id: 'p1' }] : [],
    );
    await run('user.export.requested', tx, {}, async (key, body) => void written.push({ key, body }));
    expect(written[0]?.key).toBe('staging/exp_01JF9A0002/analytics.json');
    expect(JSON.parse(written[0]?.body ?? '{}')).toMatchObject({ module: 'analytics', pseudoId: 'p1', consent: { analytics: true }, events: [] });
    expect(calls.at(-1)?.values[2]).toBe('gdpr.export.part.ready');
  });

  it('skips the Storage write and the event on a replay', async () => {
    let wrote = false;
    const { tx, calls } = recorder();
    await run('user.export.requested', tx, { sideEffects: false, replayName: 'r1' }, async () => void (wrote = true));
    expect(wrote).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('config.deployed', () => {
  it('stores whether analytics is in maintenance, guarded by event time', async () => {
    const { tx, calls } = recorder();
    await run('config.deployed', tx);
    expect(calls[0]?.text).toContain('insert into "analytics".maintenance_state');
    expect(calls[0]?.text).toContain('event_time < excluded.event_time');
  });
});
