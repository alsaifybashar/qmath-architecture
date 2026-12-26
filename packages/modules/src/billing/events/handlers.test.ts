import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { billingEventHandlers, type StripeAccounts } from './handlers.js';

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

function fakeStripe(fail = false) {
  const calls: string[][] = [];
  const stripe: StripeAccounts = {
    cancelSubscription: async (id, key) => {
      calls.push(['cancel', id, key]);
      if (fail) throw new Error('Stripe down');
    },
    deleteCustomer: async (id, key) => {
      calls.push(['delete', id, key]);
      if (fail) throw new Error('Stripe down');
    },
  };
  return { stripe, calls };
}

const consumed = <K extends keyof typeof eventFixtures>(detailType: K) =>
  ({ detailType, source: 'qmath.test', meta: eventFixtures[detailType].meta, data: eventFixtures[detailType].data }) as unknown as ConsumedEvent<K>;

async function run<K extends keyof typeof eventFixtures>(
  detailType: K,
  tx: Sql,
  opts: { over?: Partial<HandlerContext>; stripe?: StripeAccounts; write?: (key: string, body: string) => Promise<void> } = {},
) {
  const handler = billingEventHandlers({ writeExportPart: opts.write ?? (async () => undefined), stripe: opts.stripe ?? fakeStripe().stripe })[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType) as never, { tx, replayName: null, sideEffects: true, ...opts.over });
}

const replay = { sideEffects: false, replayName: 'r1' };

describe('handles exactly the detail-types on billing_events (events.md §3)', () => {
  it('registers them all and nothing else', () => {
    expect(Object.keys(billingEventHandlers({ writeExportPart: async () => undefined, stripe: fakeStripe().stripe })).sort()).toEqual([
      'config.deployed', 'user.deleted', 'user.deletion.cancelled', 'user.deletion.requested', 'user.export.requested', 'user.suspended',
    ]);
  });

  it('acknowledges user.suspended without state or Stripe calls', async () => {
    const { tx, calls } = recorder();
    const s = fakeStripe();
    await run('user.suspended', tx, { stripe: s.stripe });
    expect(calls).toEqual([]);
    expect(s.calls).toEqual([]);
  });
});

it.each([{}, replay])('user.deletion.cancelled stores the request ID and never calls Stripe, also on a replay (%o)', async (over) => {
  const { tx, calls } = recorder();
  const s = fakeStripe();
  await run('user.deletion.cancelled', tx, { stripe: s.stripe, over });
  expect(calls.map((c) => c.values)).toEqual([[USER, 'b2c', eventFixtures['user.deletion.cancelled'].data.erasureRequestId]]);
  expect(calls[0]?.text).toContain('insert into billing.erasure_cancellations');
  expect(s.calls).toEqual([]);
});

// Which subscriptions a request cancels is decided in SQL: test/integration/billing/erasure.test.ts runs every order.
describe('user.deletion.requested', () => {
  it('cancels every live Stripe subscription with a key derived from the event', async () => {
    const { tx, calls } = recorder(() => [{ stripe_subscription_id: 'sub_A' }, { stripe_subscription_id: 'sub_B' }]);
    const s = fakeStripe();
    await run('user.deletion.requested', tx, { stripe: s.stripe });
    expect(calls[0]?.text).toContain("status <> 'canceled'");
    const { meta, data } = eventFixtures['user.deletion.requested'];
    expect(calls[0]?.values).toEqual([USER, data.erasureRequestId, meta.occurredAt]);
    const id = meta.eventId;
    expect(s.calls).toEqual([['cancel', 'sub_A', `gdpr-cancel:${id}:sub_A`], ['cancel', 'sub_B', `gdpr-cancel:${id}:sub_B`]]);
  });

  it('throws on a Stripe failure so the message is retried', async () => {
    const { tx } = recorder(() => [{ stripe_subscription_id: 'sub_A' }]);
    await expect(run('user.deletion.requested', tx, { stripe: fakeStripe(true).stripe })).rejects.toThrow('Stripe down');
  });

  it('never calls Stripe on a replay', async () => {
    const { tx, calls } = recorder(() => [{ stripe_subscription_id: 'sub_A' }]);
    const s = fakeStripe();
    await run('user.deletion.requested', tx, { stripe: s.stripe, over: replay });
    expect(calls).toEqual([]);
    expect(s.calls).toEqual([]);
  });
});

describe('user.deleted', () => {
  const respond = (t: string) =>
    t.includes('erase_outbox') ? [{ n: 3 }] : t.includes('count(*)') ? [{ n: 1 }] : t.includes('from billing.customers') ? [{ stripe_customer_id: 'cus_A' }] : [];

  it('deletes the Stripe customer, erases rows keeping minimised invoices, then traces, then gdpr.erasure.completed', async () => {
    const { tx, calls } = recorder(respond);
    const s = fakeStripe();
    await run('user.deleted', tx, { stripe: s.stripe });
    expect(s.calls).toEqual([['delete', 'cus_A', 'gdpr-erase:ers_01JF9A0001']]);
    const steps = calls.map((c) => c.text);
    expect(steps[1]).toContain('delete from billing.subscriptions');
    expect(steps[2]).toContain('delete from billing.customers');
    expect(steps[3]).toContain('update billing.invoices set user_id = null');
    expect(steps[4]).toContain('delete from billing.complimentary_grants');
    expect(steps[5]).toContain('delete from billing.erasure_cancellations');
    expect(steps[6]).toContain('"billing".idempotency_keys');
    expect(steps[7]).toContain('erase_outbox');
    expect(steps[8]).toContain('"billing".tombstones');
    expect(steps[9]).toContain('insert into "billing".outbox');
    const envelope = JSON.parse(String(calls[9]?.values[3])) as { data: unknown };
    expect(envelope.data).toEqual({
      erasureRequestId: 'ers_01JF9A0001',
      userId: USER,
      module: 'billing',
      deletedCounts: { subscriptions: 1, customers: 1, invoices_minimised: 1, complimentary_grants: 1, erasure_cancellations: 1, idempotency_keys: 1, outbox: 3 },
    });
  });

  it('writes nothing when Stripe fails, so the erasure retries', async () => {
    const { tx, calls } = recorder(respond);
    await expect(run('user.deleted', tx, { stripe: fakeStripe(true).stripe })).rejects.toThrow('Stripe down');
    expect(calls).toHaveLength(1);
  });

  it('still erases on a replay but skips Stripe', async () => {
    const { tx, calls } = recorder(respond);
    const s = fakeStripe();
    await run('user.deleted', tx, { stripe: s.stripe, over: replay });
    expect(s.calls).toEqual([]);
    expect(calls.at(-1)?.values[2]).toBe('gdpr.erasure.completed');
  });
});

describe('user.export.requested', () => {
  it('writes the billing part (Stripe IDs, no card data), then reports it', async () => {
    const written: { key: string; body: string }[] = [];
    const { tx, calls } = recorder((t) => (t.includes('from billing.customers') ? [{ stripe_customer_id: 'cus_A' }] : []));
    await run('user.export.requested', tx, { write: async (key, body) => void written.push({ key, body }) });
    expect(written[0]?.key).toBe('staging/exp_01JF9A0002/billing.json');
    expect(JSON.parse(written[0]?.body ?? '{}')).toEqual({ module: 'billing', customer: { stripe_customer_id: 'cus_A' }, subscriptions: [], invoices: [], complimentaryGrants: [], idempotencyKeys: [] });
    expect(calls.at(-1)?.values[2]).toBe('gdpr.export.part.ready');
  });

  it('skips the Storage write and the event on a replay', async () => {
    let wrote = false;
    const { tx, calls } = recorder();
    await run('user.export.requested', tx, { over: replay, write: async () => void (wrote = true) });
    expect(wrote).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

it('config.deployed stores whether billing is in maintenance', async () => {
  const { tx, calls } = recorder();
  await run('config.deployed', tx);
  expect(calls[0]?.text).toContain('"billing".maintenance_state');
});
