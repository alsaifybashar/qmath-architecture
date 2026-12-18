import { MaintenanceChecker, ProblemError } from '@qmath/server';
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createStripeAdapter } from '../stripe/index.js';
import { createStripeWebhook } from './index.js';

const SECRET = 'whsec_test';
const URL_ = 'https://app.test/api/billing/v1/webhooks/stripe';
const payload = (id = 'evt_1') =>
  JSON.stringify({
    id,
    object: 'event',
    type: 'customer.subscription.updated',
    created: 1796000000,
    data: { object: { object: 'subscription', id: 'sub_1', customer: 'cus_1' } },
  });
const sign = (body: string, options: { secret?: string; timestamp?: number } = {}) =>
  Stripe.webhooks.generateTestHeaderString({ payload: body, secret: options.secret ?? SECRET, ...(options.timestamp ? { timestamp: options.timestamp } : {}) });

function setup(options: { duplicate?: boolean; dbFails?: boolean; maintenance?: boolean; webhookSecret?: string | undefined } = {}) {
  const fake = fakeDb((text) => {
    if (options.dbFails && text.includes('pgmq.send')) return new Error('queue down');
    if (text.includes('insert into billing.stripe_events')) return options.duplicate ? [] : [{ '?column?': 1 }];
    return [];
  });
  const adapter = createStripeAdapter({ secretKey: 'sk_test_x', webhookSecret: 'webhookSecret' in options ? options.webhookSecret : SECRET, appBaseUrl: 'https://app.test' });
  const handle = createStripeWebhook({
    db: fake.db,
    maintenance: new MaintenanceChecker({ module: 'billing', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    verify: adapter.verifyWebhook,
  });
  return { handle, calls: fake.calls };
}

const post = (body: string, signature: string | null) =>
  new Request(URL_, { method: 'POST', body, headers: signature === null ? {} : { 'stripe-signature': signature } });

const problemOf = async (p: Promise<unknown>) => {
  const error = await p.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(ProblemError);
  return error as ProblemError;
};

describe('Stripe webhook', () => {
  it('verifies, records the event ID and enqueues it in one transaction as the system actor', async () => {
    const { handle, calls } = setup();
    const body = payload();
    expect(await handle(post(body, sign(body)))).toEqual({ status: 200, headers: { 'cache-control': 'no-store' } });
    expect(calls.map((c) => c.values)).toEqual([
      ['evt_1', 'customer.subscription.updated'],
      ['billing_stripe', '{"stripeEventId":"evt_1"}'],
    ]);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('answers 200 to a redelivered event without enqueueing it again', async () => {
    const { handle, calls } = setup({ duplicate: true });
    const body = payload();
    expect((await handle(post(body, sign(body)))).status).toBe(200);
    expect(calls.filter((c) => c.text.includes('pgmq.send'))).toHaveLength(0);
  });

  it('answers 400 without touching the database for a missing, wrong, stale or tampered signature', async () => {
    const body = payload();
    const cases: [string, string | null][] = [
      [body, null],
      [body, 'garbage'],
      [body, sign(body, { secret: 'whsec_other' })],
      [body, sign(body, { timestamp: Math.floor(Date.now() / 1000) - 301 })],
      [payload('evt_2'), sign(body)],
    ];
    for (const [sent, signature] of cases) {
      const { handle, calls } = setup();
      const problem = await problemOf(handle(post(sent, signature)));
      expect(problem.status).toBe(400);
      expect(calls).toHaveLength(0);
    }
  });

  it('refuses a signed event whose ID does not fit billing.stripe_events', async () => {
    const { handle, calls } = setup();
    const body = payload('evt_bad-id');
    expect((await problemOf(handle(post(body, sign(body))))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('accepts an event over the 16 KB default and refuses a body over 256 KB before verifying it (api.md §2.2)', async () => {
    const big = JSON.stringify({ ...JSON.parse(payload()), pad: 'x'.repeat(200 * 1024) });
    expect((await setup().handle(post(big, sign(big)))).status).toBe(200);
    const { handle, calls } = setup();
    const body = JSON.stringify({ id: 'evt_1', pad: 'x'.repeat(256 * 1024) });
    expect((await problemOf(handle(post(body, sign(body))))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('answers 503 BILLING_UNAVAILABLE when the webhook secret is missing, so Stripe retries', async () => {
    const { handle, calls } = setup({ webhookSecret: undefined });
    const body = payload();
    expect((await problemOf(handle(post(body, sign(body))))).code).toBe('BILLING_UNAVAILABLE');
    expect(calls).toHaveLength(0);
  });

  it('answers 503 MAINTENANCE when billing is in maintenance', async () => {
    const { handle, calls } = setup({ maintenance: true });
    const body = payload();
    expect((await problemOf(handle(post(body, sign(body))))).code).toBe('MAINTENANCE');
    expect(calls).toHaveLength(0);
  });

  it('fails the request when the enqueue fails in the same transaction as the insert, so Stripe retries', async () => {
    const { handle, calls } = setup({ dbFails: true });
    const body = payload();
    await expect(handle(post(body, sign(body)))).rejects.toThrow('queue down');
    expect(calls.map((c) => c.text.includes('stripe_events') || c.text.includes('pgmq.send'))).toEqual([true, true]);
  });
});
