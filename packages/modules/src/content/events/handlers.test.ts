import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { contentEventHandlers } from './handlers.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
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

describe('handles exactly the detail-types content consumes', () => {
  it('registers subscription.changed, user.deleted, user.export.requested and config.deployed', () => {
    expect(Object.keys(contentEventHandlers(noWrite)).sort()).toEqual(['config.deployed', 'subscription.changed', 'user.deleted', 'user.export.requested']);
  });
});

describe('subscription.changed', () => {
  it('upserts the entitlement copy with a stripe_event_created guard', async () => {
    const { tx, calls } = recorder();
    await contentEventHandlers(noWrite)['subscription.changed']?.(consumed('subscription.changed'), ctx(tx));
    expect(calls).toHaveLength(1);
    const sql = calls[0]?.text ?? '';
    expect(sql).toContain('insert into content.entitlements');
    const guard = sql.replace(/\s+/g, ' ');
    expect(guard).toContain('where e.stripe_event_created is null or e.stripe_event_created < excluded.stripe_event_created');
    expect(guard).toContain("or (e.stripe_event_created = excluded.stripe_event_created and coalesce(e.last_event_id, '') < excluded.last_event_id)");
    expect(guard).not.toContain('<= excluded.stripe_event_created');
    expect(calls[0]?.values).toEqual([USER, 'premium', 'active', '2027-01-01T10:00:00Z', 1796119200, 'evt_1QSYNTHETIC00000001']);
  });
});

describe('user.deleted', () => {
  it('erases rows, then outbox traces and tombstone, then writes gdpr.erasure.completed last', async () => {
    const { tx, calls } = recorder((text) => (text.includes('erase_outbox') ? [{ n: 4 }] : text.includes('count(*)') ? [{ n: 2 }] : []));
    await contentEventHandlers(noWrite)['user.deleted']?.(consumed('user.deleted'), ctx(tx));
    const steps = calls.map((c) => c.text.replace(/\s+/g, ' '));
    // The lock comes first: a note that is being saved meanwhile is waited for, and deleted with the rest.
    expect(steps[0]).toBe('select content.lock_notes($1) as erased');
    expect(steps[1]).toContain('delete from content.lesson_notes where user_id = $1');
    expect(steps[2]).toContain('delete from content.book_annotations where user_id = $1');
    expect(steps[3]).toContain('delete from content.book_positions where user_id = $1');
    expect(steps[4]).toContain('delete from content.progress where user_id = $1');
    expect(steps[5]).toContain('delete from content.entitlements where user_id = $1');
    expect(steps[6]).toContain('"content".idempotency_keys');
    expect(steps[7]).toBe('select "content".erase_outbox($1) as n');
    expect(steps[8]).toContain('"content".tombstones');
    expect(steps[9]).toContain('insert into "content".outbox');
    expect(steps).toHaveLength(10);
    for (const c of calls.slice(0, 9)) expect(c.values).toEqual([USER]);

    const [, source, type, json] = calls[9]?.values ?? [];
    expect([source, type]).toEqual(['qmath.content', 'gdpr.erasure.completed']);
    const envelope = JSON.parse(String(json)) as { data: unknown; meta: { causationId: string; correlationId: string } };
    expect(envelope.data).toEqual({
      erasureRequestId: 'ers_01JF9A0001',
      userId: USER,
      module: 'content',
      deletedCounts: { progress: 2, lesson_notes: 2, book_annotations: 2, book_positions: 2, entitlements: 2, idempotency_keys: 2, outbox: 4 },
    });
    expect(envelope.meta.causationId).toBe(eventFixtures['user.deleted'].meta.eventId);
    expect(envelope.meta.correlationId).toBe(eventFixtures['user.deleted'].meta.correlationId);
  });

  it('propagates a failure so the transaction rolls back and the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(contentEventHandlers(noWrite)['user.deleted']?.(consumed('user.deleted'), ctx(tx))).rejects.toThrow('db down');
  });
});

describe('config.deployed', () => {
  it('stores whether content is in maintenance, guarded by event time', async () => {
    const { tx, calls } = recorder();
    await contentEventHandlers(noWrite)['config.deployed']?.(consumed('config.deployed'), ctx(tx));
    expect(calls[0]?.text).toContain('"content".maintenance_state');
    expect(calls[0]?.text).toContain('event_time < excluded.event_time');
    expect(calls[0]?.values).toEqual(['content', false, '17', eventFixtures['config.deployed'].meta.occurredAt]);
  });
});
