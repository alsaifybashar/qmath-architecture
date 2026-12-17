import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { tutorEventHandlers } from './handlers.js';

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

function consumed<K extends keyof typeof eventFixtures>(detailType: K): ConsumedEvent<K> {
  const fixture = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: fixture.meta, data: fixture.data } as unknown as ConsumedEvent<K>;
}

const noWrite = async () => undefined;
const ctx = (tx: Sql, over: Partial<HandlerContext> = {}): HandlerContext => ({ tx, replayName: null, sideEffects: true, ...over });
const run = async <K extends keyof typeof eventFixtures>(detailType: K, tx: Sql, over: Partial<HandlerContext> = {}, write: (key: string, body: string) => Promise<void> = noWrite) => {
  const handler = tutorEventHandlers(write)[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType) as never, ctx(tx, over));
};

describe('handles exactly the detail-types on tutor_events (events.md §3)', () => {
  it('registers them all and nothing else', () => {
    expect(Object.keys(tutorEventHandlers(noWrite)).sort()).toEqual([
      'config.deployed',
      'content.published',
      'exam.started',
      'exam.submitted',
      'subscription.changed',
      'user.deleted',
      'user.export.requested',
      'user.reinstated',
      'user.suspended',
    ]);
  });
});

describe('exam locks', () => {
  it('exam.started locks until the deadline + 15 min and never extends a lock for the same attempt', async () => {
    const { tx, calls } = recorder();
    await run('exam.started', tx);
    expect(calls[0]?.text).toContain("$3::timestamptz + interval '15 minutes'");
    expect(calls[0]?.text).toContain('where l.attempt_id <> excluded.attempt_id and l.locked_until < excluded.locked_until');
    expect(calls[0]?.values).toEqual([USER, 'att_01JF9A0006', '2026-12-01T11:00:00Z']);
  });

  it('exam.submitted ends only that attempt\'s lock, and leaves an expired lock when it arrives first', async () => {
    const { tx, calls } = recorder();
    await run('exam.submitted', tx);
    expect(calls[0]?.text).toContain('least(l.locked_until, excluded.locked_until) where l.attempt_id = excluded.attempt_id');
    expect(calls[0]?.values).toEqual([USER, 'att_01JF9A0006', '2026-12-01T11:00:00Z']);
  });
});

describe('tier copy', () => {
  it('subscription.changed maps premium in an access status to paid, guarded by Stripe event time', async () => {
    const { tx, calls } = recorder();
    await run('subscription.changed', tx);
    expect(calls[0]?.text).toContain("when $2 = 'premium' and $3 in ('active', 'trialing', 'past_due') then 'paid' else 'free'");
    expect(calls[0]?.text).toContain('where p.source_event_at < excluded.source_event_at');
    expect(calls[0]?.values).toEqual([USER, 'premium', 'active', 1796119200]);
  });

  it.each([
    ['user.suspended', true],
    ['user.reinstated', false],
  ] as const)('%s sets suspended=%s without touching the tier', async (type, suspended) => {
    const { tx, calls } = recorder();
    await run(type, tx);
    expect(calls[0]?.text).toContain('on conflict (user_id) do update set suspended = excluded.suspended');
    expect(calls[0]?.values).toEqual([USER, suspended]);
  });
});

describe('user.deleted', () => {
  it('erases rows (keeping in-flight reservations), then outbox traces and tombstone, then writes gdpr.erasure.completed', async () => {
    const { tx, calls } = recorder((t) => (t.includes('erase_outbox') ? [{ n: 4 }] : t.includes('count(*)') ? [{ n: 2 }] : []));
    await run('user.deleted', tx);
    const steps = calls.map((c) => c.text);
    expect(steps.some((s) => s.includes('release_spend'))).toBe(false);
    expect(steps[3]).toContain("delete from tutor.reservations where user_id = $1 and status <> 'reserved'");
    expect(steps.slice(0, 7).map((s) => /delete from tutor\.(\w+)/.exec(s)?.[1])).toEqual([
      'messages', 'conversations', 'usage_counters', 'reservations', 'exam_locks', 'tier_projection', 'pending_ai_grading',
    ]);
    expect(steps[7]).toContain('"tutor".idempotency_keys');
    expect(steps[8]).toBe('select "tutor".erase_outbox($1) as n');
    expect(steps[9]).toContain('"tutor".tombstones');
    expect(steps[10]).toContain('insert into "tutor".outbox');
    expect(steps).toHaveLength(11);
    for (const c of calls.slice(0, 10)) expect(c.values).toEqual([USER]);

    const [, source, type, json] = calls[10]?.values ?? [];
    expect([source, type]).toEqual(['qmath.tutor', 'gdpr.erasure.completed']);
    const envelope = JSON.parse(String(json)) as { data: unknown; meta: { causationId: string } };
    expect(envelope.data).toEqual({
      erasureRequestId: 'ers_01JF9A0001',
      userId: USER,
      module: 'tutor',
      deletedCounts: { messages: 2, conversations: 2, usage_counters: 2, reservations: 2, exam_locks: 2, tier_projection: 2, pending_ai_grading: 2, idempotency_keys: 2, outbox: 4 },
    });
    expect(envelope.meta.causationId).toBe(eventFixtures['user.deleted'].meta.eventId);
  });

  it('propagates a failure so the transaction rolls back and the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(run('user.deleted', tx)).rejects.toThrow('db down');
  });
});

describe('user.export.requested', () => {
  it('writes the tutor part with the scrubbed Q&A, then reports it', async () => {
    const written: { key: string; body: string }[] = [];
    const { tx, calls } = recorder((t) => (t.includes('from tutor.messages') ? [{ message_id: 'm1', text_scrubbed: 'q' }] : []));
    await run('user.export.requested', tx, {}, async (key, body) => void written.push({ key, body }));
    expect(written[0]?.key).toBe('staging/exp_01JF9A0002/tutor.json');
    expect(JSON.parse(written[0]?.body ?? '{}')).toMatchObject({ module: 'tutor', messages: [{ message_id: 'm1' }], tier: null });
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

describe('config.deployed and content.published', () => {
  it('stores whether tutor is in maintenance, guarded by event time', async () => {
    const { tx, calls } = recorder();
    await run('config.deployed', tx);
    expect(calls[0]?.text).toContain('"tutor".maintenance_state');
    expect(calls[0]?.values).toEqual(['tutor', false, '17', eventFixtures['config.deployed'].meta.occurredAt]);
  });

  it('acknowledges content.published without state (packs load on demand)', async () => {
    const { tx, calls } = recorder();
    await run('content.published', tx);
    expect(calls).toHaveLength(0);
  });
});
