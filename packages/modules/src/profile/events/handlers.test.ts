import { describe, expect, it } from 'vitest';
import { MODULE_EVENT_MATRIX, eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { profileEventHandlers } from './handlers.js';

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

function consumed<K extends keyof typeof eventFixtures>(detailType: K, source: string, data?: object): ConsumedEvent<K> {
  const fixture = eventFixtures[detailType];
  return { detailType, source, meta: fixture.meta, data: data ?? fixture.data } as unknown as ConsumedEvent<K>;
}

const ctx = (tx: Sql): HandlerContext => ({ tx, replayName: null, sideEffects: true });
const flat = (s = '') => s.replace(/\s+/g, ' ');

describe('profileEventHandlers', () => {
  it('handles exactly the detail-types the contract says profile consumes', () => {
    expect(Object.keys(profileEventHandlers()).sort()).toEqual([...MODULE_EVENT_MATRIX.profile.consumes].sort());
  });

  it('subscription.changed projects the tier hint, guarded by stripeEventCreated', async () => {
    const { tx, calls } = recorder();
    await profileEventHandlers()['subscription.changed']?.(consumed('subscription.changed', 'qmath.billing'), ctx(tx));
    expect(calls).toHaveLength(1);
    const sql = flat(calls[0]?.text);
    expect(sql).toContain('update profile.users set tier = $2');
    expect(sql).toContain('tier_changed_at is null or tier_changed_at < to_timestamp($3::double precision)');
    expect(calls[0]?.values).toEqual([USER, 'premium', 1796119200]);
  });

  it('gdpr.erasure.completed marks the sending module done on the erasure tracker', async () => {
    const { tx, calls } = recorder(() => [{ done: false }]);
    await profileEventHandlers()['gdpr.erasure.completed']?.(consumed('gdpr.erasure.completed', 'qmath.exams'), ctx(tx));
    expect(flat(calls[0]?.text)).toContain("update profile.dsr set completed_participants");
    expect(calls[0]?.values).toEqual(['ers_01JF9A0001', USER, 'exams']);
  });

  it('gdpr.export.part.ready marks the sending module done on the export tracker', async () => {
    const { tx, calls } = recorder();
    await profileEventHandlers()['gdpr.export.part.ready']?.(consumed('gdpr.export.part.ready', 'qmath.billing'), ctx(tx));
    const sql = flat(calls[0]?.text);
    expect(sql).toContain("kind = 'export' and status in ('PENDING', 'PROCESSING') and $2 = any (participants)");
    expect(calls[0]?.values).toEqual(['exp_01JF9A0002', 'billing']);
  });

  it.each(['gdpr.erasure.completed', 'gdpr.export.part.ready'] as const)('%s from another module than it names changes nothing', async (type) => {
    const { tx, calls } = recorder();
    await profileEventHandlers()[type]?.(consumed(type, 'qmath.content') as never, ctx(tx));
    expect(calls).toHaveLength(0);
  });

  it('config.deployed stores whether profile is in maintenance, guarded by event time', async () => {
    const { tx, calls } = recorder();
    await profileEventHandlers()['config.deployed']?.(consumed('config.deployed', 'qmath.admin'), ctx(tx));
    expect(calls[0]?.text).toContain('"profile".maintenance_state');
    expect(calls[0]?.text).toContain('event_time < excluded.event_time');
    expect(calls[0]?.values).toEqual(['profile', false, '17', eventFixtures['config.deployed'].meta.occurredAt]);
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(profileEventHandlers()['subscription.changed']?.(consumed('subscription.changed', 'qmath.billing'), ctx(tx))).rejects.toThrow('db down');
  });
});
