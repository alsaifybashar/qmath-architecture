import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../../src/billing/domain/billing.js';
import { billingEventHandlers, createBillingConsumer, type StripeAccounts } from '../../../src/billing/events/index.js';
import { processStripeBatch } from '../../../src/billing/stripe-processor/index.js';
import type { StripeReader } from '../../../src/billing/stripe-processor/stripe.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const SECRET = 's'.repeat(40);
const plans: Plan[] = [{ priceId: 'price_Month', tier: 'premium', interval: 'month', amount: 9900, currency: 'SEK' }];

/** A synthetic ULID, distinct per `n`. */
const id = (n: number) => `01JTESTB1N09${String(n).padStart(14, '0')}`;
// In the past, so billing.subscriptions.created_at (when our webhook ran) is later than every request below.
const START = Math.floor(Date.now() / 1000) - 86_400;
/** Unix seconds of minute `n` of an erasure history. */
const minute = (n: number) => START + n * 60;

const permutations = <T>(list: T[]): T[][] =>
  list.length < 2 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));

/** Stripe in memory: one customer per student, webhook event `evt_X` for subscription `sub_X`. */
function fakeStripe() {
  const subs = new Map<string, { userId: string; created: number; status: string }>();
  const cancels: string[] = [];
  const deleted: string[] = [];
  const state: { down: boolean; onCancel: () => Promise<void> } = { down: false, onCancel: async () => undefined };
  const subOf = (key: string) => {
    const s = subs.get(key);
    if (s === undefined) throw new Error(`no such object ${key}`);
    return s;
  };
  const accounts: StripeAccounts = {
    cancelSubscription: async (sub) => {
      if (state.down) throw new Error('Stripe down');
      await state.onCancel();
      cancels.push(sub);
      subOf(sub).status = 'canceled';
    },
    deleteCustomer: async (customer) => void deleted.push(customer),
  };
  const reader: StripeReader = {
    retrieveEvent: async (evt) => {
      const s = subOf(evt.replace('evt_', 'sub_'));
      return {
        id: evt, type: 'checkout.session.completed', created: s.created, subscriptionId: evt.replace('evt_', 'sub_'),
        checkout: { clientReferenceId: s.userId, customerId: `cus_${s.userId}` },
      };
    },
    retrieveSubscription: async (sub) => {
      const s = subOf(sub);
      return { id: sub, customerId: `cus_${s.userId}`, status: s.status, priceId: 'price_Month', currentPeriodEnd: s.created + 30 * 86_400, cancelAtPeriodEnd: false, created: s.created };
    },
  };
  const buy = (sub: string, userId: string, created: number, status = 'active') => void subs.set(sub, { userId, created, status });
  return { subs, cancels, deleted, state, accounts, reader, buy };
}

function event<K extends 'user.deletion.requested' | 'user.deletion.cancelled' | 'user.deleted'>(type: K, userId: string, erasureRequestId: string, at: number) {
  const data = { ...eventFixtures[type as DetailType].data, userId, erasureRequestId } as EventData<K>;
  return buildEnvelope('profile', type, data, { correlationId: id(1), occurredAt: new Date(at * 1000) });
}

async function setup() {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  const db = dbFor('billing');
  const stripe = fakeStripe();
  await owner.query('delete from pgmq.q_billing_events');
  await owner.query('delete from pgmq.q_billing_stripe');
  const now = Date.now();
  const consume = createBillingConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async () => undefined, stripe: stripe.accounts, now: () => now });
  const events = async () =>
    (
      await consume(
        new Request('https://qmath.test/api/internal/consumers/billing', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('billing', SECRET, Math.floor(now / 1000))}` },
        }),
      )
    ).body;
  const webhooks = async () => {
    for (;;) {
      const r = await processStripeBatch({ db, stripe: stripe.reader, plans });
      expect(r.failed + r['dead-lettered']).toBe(0);
      if (r.read === 0) return;
    }
  };
  /** Queues domain events, or the webhook of a subscription ID, and handles them all. */
  const handle = async (messages: (EventEnvelope | string)[], headers: object = {}) => {
    for (const m of messages) {
      const [queue, body] = typeof m === 'string' ? ['billing_stripe', { stripeEventId: m.replace('sub_', 'evt_') }] : ['billing_events', m];
      await owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [queue, JSON.stringify(body), JSON.stringify(headers)]);
    }
    await webhooks();
    expect(await events()).toMatchObject({ failed: 0, 'dead-lettered': 0 });
  };
  const rows = async (sql: string, values: unknown[] = []) => (await owner.query(sql, values)).rows as Record<string, unknown>[];
  return { owner, rollback, stripe, events, handle, rows };
}

/** An old subscription, an erasure request and its cancellation, a new subscription, and a second request. */
function history(n: number, stripe: ReturnType<typeof fakeStripe>) {
  const userId = id(1000 + n);
  const [old, bought] = [`sub_Old${n}`, `sub_New${n}`];
  // The later request has the lower ID: an admin's request gets its ID before the approval that opens it.
  const [first, second] = [id(20_000 + n), id(10_000 + n)];
  stripe.buy(old, userId, minute(0));
  stripe.buy(bought, userId, minute(3));
  return {
    userId, old, bought, first, second,
    steps: [
      old,
      event('user.deletion.requested', userId, first, minute(1)),
      event('user.deletion.cancelled', userId, first, minute(2)),
      bought,
      event('user.deletion.requested', userId, second, minute(4)),
    ] as (EventEnvelope | string)[],
  };
}

describe.skipIf(url === undefined)('erasure events and Stripe subscriptions, against Postgres', () => {
  it('cancels only what is older than an open request, in every order, with duplicates and a replay', { timeout: 120_000 }, async () => {
    const { rollback, stripe, handle, rows, owner } = await setup();
    try {
      // Without the second request (24 orders) and with it (120 orders), one student each.
      const students = [[0, 1, 2, 3], [0, 1, 2, 3, 4]].flatMap(permutations).map((order, n) => {
        const h = history(n, stripe);
        const before = (a: number, b: number) => order.includes(a) && order.indexOf(a) < order.indexOf(b);
        // A request cancels the subscriptions billing knows by then.
        const oldGoes = (before(0, 1) && before(1, 2)) || before(0, 4);
        return { ...h, order, expected: [...(oldGoes ? [h.old] : []), ...(before(3, 4) ? [h.bought] : [])] };
      });
      expect(students).toHaveLength(144);
      const canceled = () => students.map((s) => `${s.order.join()}: ${[s.old, s.bought].filter((x) => stripe.subs.get(x)?.status === 'canceled').join()}`);
      const expected = students.map((s) => `${s.order.join()}: ${s.expected.join()}`);

      // One message per student and round, so the order within a round does not matter.
      for (let step = 0; step < 5; step += 1) await handle(students.flatMap((s) => s.order.slice(step, step + 1).map((i) => s.steps[i] as string)));
      expect(canceled()).toEqual(expected);

      const calls = stripe.cancels.length;
      const domain = students.flatMap((s) => s.order.map((i) => s.steps[i] as EventEnvelope).filter((m) => typeof m !== 'string'));
      await handle(domain);
      expect(stripe.cancels).toHaveLength(calls);

      // A replay after the processed-event keys are gone (7 days) restores the cancellations and never calls Stripe.
      await owner.query('delete from billing.processed_events');
      await owner.query('delete from billing.erasure_cancellations');
      await handle(domain, { 'replay-name': 'it-replay' });
      expect(stripe.cancels).toHaveLength(calls);
      expect(await rows('select erasure_request_id from billing.erasure_cancellations order by 1')).toEqual(
        students.map((s) => ({ erasure_request_id: s.first })).sort((a, b) => a.erasure_request_id.localeCompare(b.erasure_request_id)),
      );
    } finally {
      await rollback();
    }
  });

  it('decides on the time Stripe created the subscription: unknown, the same second and a trial are cancelled, one second later is not', async () => {
    const { rollback, stripe, handle, owner } = await setup();
    try {
      const userId = id(1);
      stripe.buy('sub_Trial', userId, minute(1) - 1, 'trialing');
      stripe.buy('sub_Same', userId, minute(1));
      stripe.buy('sub_Unknown', userId, minute(5));
      stripe.buy('sub_After', userId, minute(1) + 1);
      await handle(['sub_Trial', 'sub_Same', 'sub_Unknown', 'sub_After']);
      await owner.query(`update billing.subscriptions set stripe_created_at = null where stripe_subscription_id = 'sub_Unknown'`);
      await handle([event('user.deletion.requested', userId, id(2), minute(1))]);
      expect([...stripe.cancels].sort()).toEqual(['sub_Same', 'sub_Trial', 'sub_Unknown']);
    } finally {
      await rollback();
    }
  });

  it('retries a failed Stripe call, but not once the request is cancelled', async () => {
    const { rollback, stripe, handle, events, owner } = await setup();
    try {
      const retry = () => owner.query('update pgmq.q_billing_events set vt = now()');
      for (const [n, cancelledMeanwhile] of [[1, false], [2, true]] as const) {
        const [userId, sub] = [id(n), `sub_Retry${n}`];
        stripe.buy(sub, userId, minute(0));
        await handle([sub]);
        stripe.state.down = true;
        await owner.query(`select pgmq.send('billing_events', $1::jsonb)`, [JSON.stringify(event('user.deletion.requested', userId, id(9), minute(1)))]);
        expect(await events()).toMatchObject({ failed: 1 });
        stripe.state.down = false;
        if (cancelledMeanwhile) await handle([event('user.deletion.cancelled', userId, id(9), minute(2))]);
        await retry();
        expect(await events()).toMatchObject({ handled: 1, failed: 0 });
        expect(stripe.cancels).toEqual(['sub_Retry1']);
      }
    } finally {
      await rollback();
    }
  });

  it('is right again after an app rollback (RB-03): the version before writes no creation time and stores no cancellation', async () => {
    const { rollback, stripe, handle, rows, owner } = await setup();
    try {
      const { userId, old, bought, steps } = history(1, stripe);
      const [, request, , , second] = steps as [string, EventEnvelope, EventEnvelope, string, EventEnvelope];
      const known = () => rows('select stripe_subscription_id as s, stripe_created_at as at from billing.subscriptions where user_id = $1 order by 1', [userId]);
      await handle([old]);
      // The version before: its UPDATE and INSERT name no stripe_created_at, and it ignores the cancellation.
      await owner.query(`update billing.subscriptions set tier = 'premium', stripe_event_created = $2 where stripe_subscription_id = $1`, [old, new Date(minute(2) * 1000)]);
      await owner.query(
        `insert into billing.subscriptions (subscription_id, tier, status, current_period_end, cancel_at_period_end, stripe_event_created, user_id, stripe_subscription_id)
         values ($1, 'premium', 'active', null, false, $2, $3, $4)`,
        [id(3), new Date(minute(3) * 1000), userId, bought],
      );
      expect(await known()).toEqual([{ s: bought, at: null }, { s: old, at: new Date(minute(0) * 1000) }]);

      // The next change Stripe reports fills the time in, so the late request leaves the new subscription alone.
      await handle([bought]);
      expect(await known()).toEqual([{ s: bought, at: new Date(minute(3) * 1000) }, { s: old, at: new Date(minute(0) * 1000) }]);
      await handle([request]);
      expect(stripe.cancels).toEqual([old]);
      await handle([second]);
      expect(stripe.subs.get(bought)?.status).toBe('canceled');
    } finally {
      await rollback();
    }
  });

  it('leaves no cancellation and no subscription after user.deleted, wherever it arrives, and calls Stripe no more', { timeout: 120_000 }, async () => {
    const { rollback, stripe, handle, rows, owner } = await setup();
    try {
      const students = permutations([1, 2, 3, 4, 5]).map((rest, n) => {
        const h = history(n, stripe);
        const steps = [...h.steps, event('user.deleted', h.userId, h.second, minute(5))];
        return { ...h, name: rest.join(), order: [0, ...rest], steps, callsAtDeletion: 0 };
      });
      const calls = (s: (typeof students)[number]) => stripe.cancels.filter((x) => x === s.old || x === s.bought).length;
      for (let step = 0; step < 6; step += 1) {
        await handle(students.map((s) => s.steps[s.order[step] as number] as string));
        for (const s of students) if (s.order[step] === 5) s.callsAtDeletion = calls(s);
      }
      await owner.query('delete from billing.processed_events');
      await handle(students.flatMap((s) => s.steps.filter((m) => typeof m !== 'string')), { 'replay-name': 'it-replay' });

      expect(students.filter((s) => calls(s) !== s.callsAtDeletion).map((s) => s.name)).toEqual([]);
      expect([...stripe.deleted].sort()).toEqual(students.map((s) => `cus_${s.userId}`).sort());
      const left = await rows('select user_id from billing.erasure_cancellations union all select user_id from billing.subscriptions');
      expect(students.filter((s) => left.some((r) => r['user_id'] === s.userId)).map((s) => s.name)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('never cancels the new subscription when two consumers overlap', { timeout: 60_000 }, async () => {
    // Real transactions on two connections, cleaned up afterwards: a savepoint cannot show a race.
    const connections = [new pg.Client({ connectionString: url }), new pg.Client({ connectionString: url })] as const;
    const stripe = fakeStripe();
    const h = history(900, stripe);
    const [, request, cancellation] = h.steps as [string, EventEnvelope, EventEnvelope];
    const handlers = billingEventHandlers({ writeExportPart: async () => undefined, stripe: stripe.accounts });
    const run = (c: pg.Client, e: EventEnvelope) =>
      (handlers[e['detail-type']] as (e: unknown, c: unknown) => Promise<void>)(e, { tx: c, replayName: null, sideEffects: true });
    const begin = async (c: pg.Client) => {
      await c.query('begin');
      await c.query('set local role qm_billing');
      await c.query("select set_config('qm.actor', 'system', true)");
    };
    const insert = (c: pg.Client, sub: string, n: number, created: number) =>
      c.query(
        `insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created, stripe_created_at)
         values ($1, $2, $3, 'premium', 'active', $4, $4)`,
        [id(n), h.userId, sub, new Date(created * 1000)],
      );
    const clean = async () => {
      for (const t of ['subscriptions', 'erasure_cancellations']) await connections[0].query(`delete from billing.${t} where user_id = $1`, [h.userId]);
    };
    const [a, b] = connections;
    try {
      for (const c of connections) await c.connect();
      await clean();
      await insert(a, h.old, 901, minute(0));

      // The request waits for Stripe while the cancellation and the purchase commit.
      stripe.state.onCancel = async () => {
        stripe.state.onCancel = async () => undefined;
        await begin(b);
        await run(b, cancellation);
        await insert(b, h.bought, 902, minute(3));
        await b.query('commit');
      };
      await begin(a);
      await run(a, request);
      await a.query('commit');
      expect(stripe.cancels).toEqual([h.old]);

      // The cancellation is not committed yet when the request reads.
      await a.query('delete from billing.erasure_cancellations where user_id = $1', [h.userId]);
      await begin(b);
      await run(b, cancellation);
      await begin(a);
      await run(a, request);
      await b.query('commit');
      await a.query('commit');
      expect(stripe.cancels).toEqual([h.old, h.old]);
      expect((await a.query('select 1 from billing.erasure_cancellations where user_id = $1', [h.userId])).rows).toHaveLength(1);
    } finally {
      for (const c of connections) await c.query('rollback').catch(() => undefined);
      await clean().catch(() => undefined);
      for (const c of connections) await c.end();
    }
  });
});
