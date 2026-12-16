import { parseEventDetail } from '@qmath/contracts/events';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { Plan } from '../domain/billing.js';
import { processStripeBatch } from './processor.js';
import type { StripeEventSnapshot, StripeReader, StripeSubscriptionSnapshot } from './stripe.js';

const USER = '01JF9A00000000000000000001';
const plans: Plan[] = [{ priceId: 'price_Month', tier: 'premium', interval: 'month', amount: 9900, currency: 'SEK' }];
const CUSTOMER = '01JF9A00000000000000000031';
const CREATED = 1796000000;
const checkout: StripeEventSnapshot = {
  id: 'evt_1',
  type: 'checkout.session.completed',
  created: CREATED,
  subscriptionId: 'sub_1',
  checkout: { clientReferenceId: USER, customerId: 'cus_1' },
};
const updated: StripeEventSnapshot = { id: 'evt_2', type: 'customer.subscription.updated', created: CREATED, subscriptionId: 'sub_1', checkout: null };
const active: StripeSubscriptionSnapshot = {
  id: 'sub_1', customerId: 'cus_1', status: 'active', priceId: 'price_Month', currentPeriodEnd: 1798700000, cancelAtPeriodEnd: false,
};
const storedPremium = {
  subscription_id: '01JF9A00000000000000000021',
  tier: 'premium',
  status: 'active',
  current_period_end: new Date(1798700000 * 1000),
  cancel_at_period_end: false,
  stripe_event_created: new Date((CREATED - 60) * 1000),
};

interface World {
  messages?: unknown[];
  events?: Record<string, StripeEventSnapshot>;
  subscription?: StripeSubscriptionSnapshot;
  stripeDown?: boolean;
  processed?: boolean;
  customer?: boolean;
  tombstoned?: boolean;
  stored?: typeof storedPremium;
  grant?: { until: Date | null; changed: string | null };
}

function world(w: World) {
  const reads: string[] = [];
  const stripe: StripeReader = {
    retrieveEvent: async (id) => {
      reads.push(id);
      if (w.stripeDown) throw new Error('Stripe timeout');
      const event = w.events?.[id];
      if (!event) throw new Error('no such event');
      return event;
    },
    retrieveSubscription: async (id) => {
      reads.push(id);
      fake.calls.push({ actor: { kind: 'system' }, text: `stripe:${id}`, values: [] });
      return w.subscription ?? active;
    },
  };
  const fake = fakeDb((text) => {
    if (text.includes('billing.complimentary_grants')) return w.grant ? [w.grant] : [];
    if (text.includes('billing.read_events')) return (w.messages ?? []).map((message, i) => ({ msg_id: i + 1, message }));
    if (text.includes('select processed_at')) return w.processed ? [{ processed_at: new Date() }] : [];
    if (text.includes('from billing.customers')) return w.customer === false ? [] : [{ customer_id: CUSTOMER, user_id: USER }];
    if (text.includes('billing.tombstones')) return w.tombstoned ? [{ '?column?': 1 }] : [];
    if (text.includes('from billing.subscriptions')) return w.stored ? [w.stored] : [];
    return [];
  });
  const run = () => processStripeBatch({ db: fake.db, stripe, plans });
  const sql = (fragment: string) => fake.calls.filter((c) => c.text.includes(fragment));
  const outbox = () => sql('.outbox (event_id').map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; meta: unknown; data: Record<string, unknown> });
  return { run, sql, outbox, reads, calls: fake.calls };
}

const counts = (overrides: Record<string, number>) => ({
  read: 0, applied: 0, unchanged: 0, stale: 0, duplicate: 0, ignored: 0, 'unknown-customer': 0, tombstoned: 0, 'dead-lettered': 0, failed: 0,
  ...overrides,
});

describe('Stripe processor', () => {
  it('links the checkout customer, writes the subscription and its subscription.changed in one transaction', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_1' }], events: { evt_1: checkout } });
    expect(await w.run()).toEqual(counts({ read: 1, applied: 1 }));
    expect(w.calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(w.sql('read_events')[0]?.values).toEqual([4, 60, 5, 'billing_stripe']);
    expect(w.sql('insert into billing.customers')[0]?.values.slice(1)).toEqual([USER, 'cus_1']);
    expect(w.sql('insert into billing.subscriptions')[0]?.values.slice(1)).toEqual([
      'premium', 'active', new Date(1798700000 * 1000), false, new Date(CREATED * 1000), USER, 'sub_1',
    ]);
    const [event] = w.outbox();
    expect(event?.['detail-type']).toBe('subscription.changed');
    expect(event?.data).toMatchObject({
      userId: USER, previousTier: 'free', tier: 'premium', status: 'active', currentPeriodEnd: '2026-12-31T06:53:20Z',
      cancelAtPeriodEnd: false, changeReason: 'CHECKOUT_SESSION_COMPLETED', stripeEventId: 'evt_1', stripeEventCreated: CREATED,
    });
    expect(parseEventDetail('subscription.changed', { meta: event?.meta, data: event?.data }).success).toBe(true);
    expect(w.sql('insert into billing.stripe_events')[0]?.values).toEqual(['evt_1', 'checkout.session.completed']);
    expect(w.sql('pgmq.archive')[0]?.values).toEqual(['billing_stripe', '1']);
    // The subscription row is locked before Stripe is re-read, so overlapping runs cannot write an older read.
    const texts = w.calls.map((c) => c.text);
    expect(texts.findIndex((t) => t.includes('for update') && t.includes('billing.subscriptions'))).toBeLessThan(texts.indexOf('stripe:sub_1'));
    // The outbox row, the processed mark and the archive share one transaction: the Stripe reads come first.
    const order = w.calls.map((c) => c.text);
    expect(order.findIndex((t) => t.includes('.outbox'))).toBeLessThan(order.findIndex((t) => t.includes('pgmq.archive')));
  });

  it('applies a downgrade with the stored tier as previousTier', async () => {
    const w = world({
      messages: [{ stripeEventId: 'evt_2' }],
      events: { evt_2: updated },
      subscription: { ...active, status: 'canceled' },
      stored: storedPremium,
    });
    expect(await w.run()).toEqual(counts({ read: 1, applied: 1 }));
    expect(w.sql('update billing.subscriptions')[0]?.values.slice(0, 3)).toEqual([storedPremium.subscription_id, 'free', 'canceled']);
    expect(w.outbox()[0]?.data).toMatchObject({ subscriptionId: storedPremium.subscription_id, previousTier: 'premium', tier: 'free', status: 'canceled' });
  });

  it('a Stripe cancel during an active complimentary grant keeps the user premium until the grant ends', async () => {
    const until = new Date(Date.now() + 86_400_000);
    const w = world({
      messages: [{ stripeEventId: 'evt_2' }],
      events: { evt_2: updated },
      subscription: { ...active, status: 'canceled' },
      stored: storedPremium,
      grant: { until, changed: String(CREATED + 100) },
    });
    expect(await w.run()).toEqual(counts({ read: 1, applied: 1 }));
    // Serialised with grants and their expiry per user, before the effective tier is computed.
    const texts = w.calls.map((c) => c.text);
    expect(w.sql('pg_advisory_xact_lock')[0]?.values).toEqual([USER]);
    expect(texts.findIndex((t) => t.includes('pg_advisory_xact_lock'))).toBeLessThan(texts.findIndex((t) => t.includes('complimentary_grants')));
    // Billing's own row records Stripe's state; the event carries the effective one.
    expect(w.sql('update billing.subscriptions')[0]?.values.slice(1, 3)).toEqual(['free', 'canceled']);
    const [event] = w.outbox();
    expect(event?.data).toMatchObject({
      previousTier: 'premium', tier: 'premium', status: 'active', cancelAtPeriodEnd: true,
      currentPeriodEnd: until.toISOString().replace(/\.\d{3}Z$/, 'Z'), changeReason: 'CUSTOMER_SUBSCRIPTION_UPDATED', stripeEventId: 'evt_2',
      // Never older than the grant's own event, so consumers do not drop it.
      stripeEventCreated: CREATED + 100,
    });
    expect(parseEventDetail('subscription.changed', { meta: event?.meta, data: event?.data }).success).toBe(true);
  });

  it('an expired grant no longer holds premium: the cancel goes through', async () => {
    const w = world({
      messages: [{ stripeEventId: 'evt_2' }],
      events: { evt_2: updated },
      subscription: { ...active, status: 'canceled' },
      stored: storedPremium,
      grant: { until: new Date(Date.now() - 1000), changed: String(CREATED - 100) },
    });
    await w.run();
    expect(w.outbox()[0]?.data).toMatchObject({ previousTier: 'premium', tier: 'free', status: 'canceled', stripeEventCreated: CREATED });
  });

  it('is idempotent: an event already processed writes nothing and is archived', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_1' }], events: { evt_1: checkout }, processed: true });
    expect(await w.run()).toEqual(counts({ read: 1, duplicate: 1 }));
    expect(w.sql('billing.customers')).toEqual([]);
    expect(w.outbox()).toEqual([]);
    expect(w.sql('pgmq.archive')).toHaveLength(1);
  });

  it('ignores an event older than the stored subscription (version guard)', async () => {
    const w = world({
      messages: [{ stripeEventId: 'evt_2' }],
      events: { evt_2: { ...updated, created: CREATED - 3600 } },
      subscription: { ...active, status: 'canceled' },
      stored: storedPremium,
    });
    expect(await w.run()).toEqual(counts({ read: 1, stale: 1 }));
    expect(w.sql('update billing.subscriptions')).toEqual([]);
    expect(w.outbox()).toEqual([]);
    expect(w.sql('pgmq.archive')).toHaveLength(1);
  });

  it('emits nothing when the re-read subscription has not changed', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_2' }], events: { evt_2: updated }, stored: storedPremium });
    expect(await w.run()).toEqual(counts({ read: 1, unchanged: 1 }));
    expect(w.outbox()).toEqual([]);
  });

  it('drops events for an erased user', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_1' }], events: { evt_1: checkout }, tombstoned: true });
    expect(await w.run()).toEqual(counts({ read: 1, tombstoned: 1 }));
    expect(w.sql('insert into billing.customers')).toEqual([]);
    expect(w.outbox()).toEqual([]);
    expect(w.sql('pgmq.archive')).toHaveLength(1);
  });

  it('marks an event without a subscription as processed and ignores it', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_3' }], events: { evt_3: { ...updated, id: 'evt_3', type: 'invoice.created', subscriptionId: null } } });
    expect(await w.run()).toEqual(counts({ read: 1, ignored: 1 }));
    expect(w.reads).toEqual(['evt_3']);
    expect(w.sql('pgmq.archive')).toHaveLength(1);
    // Left unprocessed so payment.failed and refund.issued can be derived from it later.
    expect(w.sql('insert into billing.stripe_events')).toEqual([]);
  });

  it('leaves a subscription event for a customer not yet linked on the queue for a retry', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_2' }], events: { evt_2: updated }, customer: false });
    expect(await w.run()).toEqual(counts({ read: 1, failed: 1 }));
    expect(w.sql('pgmq.archive')).toEqual([]);
  });

  it('isolates failures: a Stripe outage fails each message on its own and writes nothing', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_1' }, { stripeEventId: 'evt_2' }], stripeDown: true });
    expect(await w.run()).toEqual(counts({ read: 2, failed: 2 }));
    expect(w.calls).toHaveLength(1);
  });

  it('keeps processing after one bad message', async () => {
    const w = world({
      messages: [{ stripeEventId: 'evt_missing' }, { stripeEventId: 'evt_1' }],
      events: { evt_1: checkout },
    });
    expect(await w.run()).toEqual(counts({ read: 2, failed: 1, applied: 1 }));
  });

  it('rejects adapter output that breaks the ID formats before writing', async () => {
    const w = world({ messages: [{ stripeEventId: 'evt_1' }], events: { evt_1: { ...checkout, checkout: { clientReferenceId: 'not-a-ulid', customerId: 'cus_1' } } } });
    expect(await w.run()).toEqual(counts({ read: 1, failed: 1 }));
    expect(w.calls).toHaveLength(1);
  });

  it('dead-letters a malformed message at once', async () => {
    const w = world({ messages: [{ id: 'evt_1' }] });
    expect(await w.run()).toEqual(counts({ read: 1, 'dead-lettered': 1 }));
    expect(w.sql('pgmq.send')[0]?.values.slice(0, 2)).toEqual(['billing_stripe_dlq', '{"id":"evt_1"}']);
    expect(w.sql('pgmq.archive')).toHaveLength(1);
    expect(w.reads).toEqual([]);
  });

  describe('invoice.payment_failed', () => {
    const invoice = {
      id: 'in_1', customerId: 'cus_1', status: 'open', amountMinor: 9900, currency: 'sek', created: CREATED - 60,
      attemptCount: 2, nextAttemptAt: 1796259200,
    } as const;
    const failed: StripeEventSnapshot = { id: 'evt_9', type: 'invoice.payment_failed', created: CREATED, subscriptionId: 'sub_1', checkout: null, invoice };
    const run = (w: World = {}) => world({ messages: [{ stripeEventId: 'evt_9' }], events: { evt_9: failed }, ...w });

    it('records the invoice and writes payment.failed with IDs only, in one transaction, without calling Stripe again', async () => {
      const w = run();
      expect(await w.run()).toEqual(counts({ read: 1, applied: 1 }));
      expect(w.reads).toEqual(['evt_9']);
      expect(w.sql('insert into billing.invoices')[0]?.values.slice(1)).toEqual([
        USER, CUSTOMER, 'in_1', 'open', 9900, 'sek', new Date((CREATED - 60) * 1000),
      ]);
      const [event] = w.outbox();
      expect(event?.['detail-type']).toBe('payment.failed');
      expect(event?.data).toEqual({ userId: USER, invoiceId: 'in_1', attemptCount: 2, nextAttemptAt: '2026-12-03T00:53:20Z' });
      expect(parseEventDetail('payment.failed', { meta: event?.meta, data: event?.data }).success).toBe(true);
      expect(w.sql('billing.subscriptions')).toEqual([]);
      expect(w.sql('insert into billing.stripe_events')[0]?.values).toEqual(['evt_9', 'invoice.payment_failed']);
      const order = w.calls.map((c) => c.text);
      expect(order.findIndex((t) => t.includes('billing.invoices'))).toBeLessThan(order.findIndex((t) => t.includes('.outbox')));
      expect(order.findIndex((t) => t.includes('.outbox'))).toBeLessThan(order.findIndex((t) => t.includes('pgmq.archive')));
    });

    it('yields exactly one payment.failed when the event is replayed', async () => {
      const first = run();
      await first.run();
      const replay = run({ processed: true });
      expect(await replay.run()).toEqual(counts({ read: 1, duplicate: 1 }));
      expect([...first.outbox(), ...replay.outbox()]).toHaveLength(1);
      expect(replay.sql('billing.invoices')).toEqual([]);
    });

    it('sends a null nextAttemptAt once Stripe stops retrying', async () => {
      const w = world({ messages: [{ stripeEventId: 'evt_9' }], events: { evt_9: { ...failed, invoice: { ...invoice, nextAttemptAt: null } } } });
      await w.run();
      expect(w.outbox()[0]?.data.nextAttemptAt).toBeNull();
      expect(parseEventDetail('payment.failed', { meta: w.outbox()[0]?.meta, data: w.outbox()[0]?.data }).success).toBe(true);
    });

    it('drops an event for an unknown customer and marks it processed', async () => {
      const w = run({ customer: false });
      expect(await w.run()).toEqual(counts({ read: 1, 'unknown-customer': 1 }));
      expect(w.sql('billing.invoices')).toEqual([]);
      expect(w.outbox()).toEqual([]);
      expect(w.sql('insert into billing.stripe_events')).toHaveLength(1);
      expect(w.sql('pgmq.archive')).toHaveLength(1);
    });

    it('drops an event for an erased user', async () => {
      const w = run({ tombstoned: true });
      expect(await w.run()).toEqual(counts({ read: 1, tombstoned: 1 }));
      expect(w.sql('billing.invoices')).toEqual([]);
      expect(w.outbox()).toEqual([]);
      expect(w.sql('pgmq.archive')).toHaveLength(1);
    });

    it('falls back to the subscription path while the adapter sends no invoice fields', async () => {
      const w = world({ messages: [{ stripeEventId: 'evt_9' }], events: { evt_9: { ...failed, invoice: undefined } }, stored: storedPremium });
      expect(await w.run()).toEqual(counts({ read: 1, unchanged: 1 }));
      expect(w.reads).toEqual(['evt_9', 'sub_1']);
      expect(w.sql('billing.invoices')).toEqual([]);
      expect(w.outbox()).toEqual([]);
    });

    it('rejects adapter invoice fields that break the table checks before writing', async () => {
      const w = world({ messages: [{ stripeEventId: 'evt_9' }], events: { evt_9: { ...failed, invoice: { ...invoice, currency: 'SEK' } } } });
      expect(await w.run()).toEqual(counts({ read: 1, failed: 1 }));
      expect(w.calls).toHaveLength(1);
    });
  });
});
