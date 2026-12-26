import { afterEach, describe, expect, it, vi } from 'vitest';
import { CircuitBreaker } from '@qmath/ai-core';
import { ProblemError } from '@qmath/server';
import Stripe from 'stripe';
import { parseEvent, parseSubscription } from '../stripe-processor/stripe.js';
import { createStripeAdapter, STRIPE_API_VERSION } from './index.js';

const USER = '01JTESTSTVDENTA00000000000';
const SECRET = 'whsec_test';

interface Sent {
  method: string;
  path: string;
  body: string;
  key: string | null;
  version: string | null;
}
type Reply = { status: number; body: unknown } | 'hang';

/** Runs the real SDK against scripted replies; nothing reaches the network. */
function setup(replies: Reply[], breaker?: CircuitBreaker) {
  const sent: Sent[] = [];
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    sent.push({ method: init?.method ?? 'GET', path: new URL(String(url)).pathname, body: String(init?.body ?? ''), key: h.get('idempotency-key'), version: h.get('stripe-version') });
    const reply = replies.shift() ?? { status: 500, body: {} };
    if (reply === 'hang')
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } });
  };
  const adapter = createStripeAdapter({
    secretKey: 'sk_test_x',
    webhookSecret: SECRET,
    appBaseUrl: 'https://app.test',
    fetch: fetchFn as typeof fetch,
    ...(breaker ? { breaker } : {}),
  });
  return { adapter, sent };
}

const ok = (body: unknown) => ({ status: 200, body });
const err = (status: number, error: Record<string, unknown>) => ({ status, body: { error: { type: 'invalid_request_error', ...error } } });
const sub = (over: Record<string, unknown> = {}) => ({
  id: 'sub_A',
  object: 'subscription',
  customer: 'cus_A',
  status: 'active',
  cancel_at_period_end: false,
  created: 1795000000,
  start_date: 1794000000,
  items: { object: 'list', data: [{ id: 'si_A', price: { id: 'price_A' }, current_period_end: 1798000000 }] },
  ...over,
});

afterEach(() => vi.useRealTimers());

describe('gateway', () => {
  it('creates a subscription Checkout with client_reference_id, the caller key and the pinned API version', async () => {
    const { adapter, sent } = setup([ok({ id: 'cs_A', url: 'https://checkout.stripe.com/c/1' })]);
    const out = await adapter.gateway.createCheckoutSession({ priceId: 'price_A', locale: 'sv', userId: USER, stripeCustomerId: 'cus_A', idempotencyKey: 'checkout:k' });
    expect(out).toEqual({ url: 'https://checkout.stripe.com/c/1' });
    const body = new URLSearchParams(sent[0]?.body);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/v1/checkout/sessions', key: 'checkout:k', version: STRIPE_API_VERSION });
    expect(body.get('mode')).toBe('subscription');
    expect(body.get('client_reference_id')).toBe(USER);
    expect(body.get('customer')).toBe('cus_A');
    expect(body.get('success_url')).toBe('https://app.test/sv/account');
  });

  it('retries a 500 once with the same idempotency key', async () => {
    const { adapter, sent } = setup([err(500, { type: 'api_error' }), ok({ id: 'bps_A', url: 'https://billing.stripe.com/p/1' })]);
    await expect(adapter.gateway.createPortalSession({ stripeCustomerId: 'cus_A', locale: 'en' })).resolves.toEqual({ url: 'https://billing.stripe.com/p/1' });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[1]?.key).toBe(sent[0]?.key);
  });

  it('gives up after 2 attempts of 3 s each, inside the 10 s route budget', async () => {
    vi.useFakeTimers();
    const { adapter, sent } = setup(['hang', 'hang']);
    const call = adapter.gateway.createCheckoutSession({ priceId: 'price_A', locale: 'en', userId: USER, stripeCustomerId: undefined, idempotencyKey: 'k' });
    const settled = expect(call).rejects.toBeInstanceOf(Stripe.errors.StripeConnectionError);
    await vi.advanceTimersByTimeAsync(2999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(7001 - 2999);
    await settled;
    expect(sent.map((s) => s.key)).toEqual(['k', 'k']);
  });
});

describe('breaker', () => {
  it('opens on outages and then answers 503 BILLING_UNAVAILABLE without calling Stripe', async () => {
    const { adapter, sent } = setup([err(503, { type: 'api_error' }), err(503, { type: 'api_error' })], new CircuitBreaker({ failureThreshold: 1 }));
    await expect(adapter.reader.retrieveEvent('evt_A')).rejects.toBeInstanceOf(Stripe.errors.StripeAPIError);
    const open = await adapter.reader.retrieveEvent('evt_A').catch((e: unknown) => e);
    expect(open).toBeInstanceOf(ProblemError);
    expect(open).toMatchObject({ code: 'BILLING_UNAVAILABLE', status: 503 });
    expect(sent).toHaveLength(2);
  });

  it('does not count a 4xx answer as an outage', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    const { adapter } = setup([err(404, { code: 'resource_missing' })], breaker);
    await expect(adapter.admin.retrieveCharge('ch_X')).resolves.toBeNull();
    expect(breaker.current).toBe('CLOSED');
  });
});

describe('reader', () => {
  it('flattens a checkout event to a snapshot the processor accepts', async () => {
    const event = { id: 'evt_A', object: 'event', type: 'checkout.session.completed', created: 1797000000, data: { object: { id: 'cs_A', object: 'checkout.session', client_reference_id: USER, customer: 'cus_A', subscription: 'sub_A' } } };
    const { adapter } = setup([ok(event)]);
    expect(parseEvent(await adapter.reader.retrieveEvent('evt_A'))).toEqual({
      id: 'evt_A', type: 'checkout.session.completed', created: 1797000000, subscriptionId: 'sub_A', checkout: { clientReferenceId: USER, customerId: 'cus_A' },
    });
  });

  it('takes the subscription of an invoice event from its parent', async () => {
    const event = { id: 'evt_B', object: 'event', type: 'invoice.payment_failed', created: 1797000000, data: { object: { id: 'in_A', object: 'invoice', parent: { subscription_details: { subscription: 'sub_A' } } } } };
    const { adapter } = setup([ok(event)]);
    expect(await adapter.reader.retrieveEvent('evt_B')).toMatchObject({ subscriptionId: 'sub_A', checkout: null });
  });

  it('flattens a subscription, taking price and period end from its first item', async () => {
    const { adapter } = setup([ok(sub())]);
    expect(parseSubscription(await adapter.reader.retrieveSubscription('sub_A'))).toEqual({
      id: 'sub_A', customerId: 'cus_A', status: 'active', priceId: 'price_A', currentPeriodEnd: 1798000000, cancelAtPeriodEnd: false, created: 1795000000,
    });
  });
});

describe('accounts (GDPR)', () => {
  it('deletes the customer with the caller key and treats an already deleted one as done', async () => {
    const { adapter, sent } = setup([ok({ id: 'cus_A', deleted: true }), err(404, { code: 'resource_missing' })]);
    await adapter.accounts.deleteCustomer('cus_A', 'gdpr-erase:1');
    await adapter.accounts.deleteCustomer('cus_A', 'gdpr-erase:1');
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: '/v1/customers/cus_A', key: 'gdpr-erase:1' });
  });

  it('treats a subscription Stripe already canceled as done', async () => {
    const { adapter, sent } = setup([err(400, { message: 'already canceled' }), ok(sub({ status: 'canceled' }))]);
    await expect(adapter.accounts.cancelSubscription('sub_A', 'gdpr-cancel:1')).resolves.toBeUndefined();
    expect(sent.map((s) => s.method)).toEqual(['DELETE', 'GET']);
  });

  it('throws on any other refusal so the message is retried', async () => {
    const { adapter } = setup([err(400, { message: 'nope' }), ok(sub())]);
    await expect(adapter.accounts.cancelSubscription('sub_A', 'k')).rejects.toBeInstanceOf(Stripe.errors.StripeInvalidRequestError);
  });
});

describe('admin', () => {
  it('lists charges, refunds with the caller key, and returns null when the charge is already refunded or the amount is more than is left', async () => {
    const charge = { id: 'ch_A', object: 'charge', customer: 'cus_A', amount: 9900, amount_refunded: 0, currency: 'sek', created: 1796000000, status: 'succeeded' };
    const { adapter, sent } = setup([
      ok({ object: 'list', data: [charge], has_more: false, url: '/v1/charges' }),
      ok({ id: 're_A', object: 'refund', amount: 9900, currency: 'sek' }),
      err(400, { code: 'charge_already_refunded' }),
      err(400, { param: 'amount', message: 'Refund amount (SEK 99.00) is greater than unrefunded amount on charge (SEK 9.00)' }),
    ]);
    expect(await adapter.admin.listCharges('cus_A')).toEqual([{ id: 'ch_A', customerId: 'cus_A', amount: 9900, amountRefunded: 0, currency: 'sek', created: 1796000000, succeeded: true }]);
    expect(await adapter.admin.createRefund({ chargeId: 'ch_A', idempotencyKey: 'refund:k' })).toEqual({ id: 're_A', amount: 9900, currency: 'sek' });
    expect(sent[1]).toMatchObject({ path: '/v1/refunds', key: 'refund:k' });
    expect(await adapter.admin.createRefund({ chargeId: 'ch_A', amount: 100, idempotencyKey: 'refund:j' })).toBeNull();
    expect(await adapter.admin.createRefund({ chargeId: 'ch_A', amount: 9900, idempotencyKey: 'refund:m' })).toBeNull();
  });

  it('cancels at period end through an update and now through a cancel', async () => {
    const { adapter, sent } = setup([ok(sub({ cancel_at_period_end: true })), ok(sub({ status: 'canceled' }))]);
    expect(await adapter.admin.cancelSubscription({ stripeSubscriptionId: 'sub_A', atPeriodEnd: true, idempotencyKey: 'a' })).toEqual({ status: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: 1798000000 });
    expect(await adapter.admin.cancelSubscription({ stripeSubscriptionId: 'sub_A', atPeriodEnd: false, idempotencyKey: 'b' })).toMatchObject({ status: 'canceled' });
    expect(sent.map((s) => [s.method, s.key])).toEqual([['POST', 'a'], ['DELETE', 'b']]);
  });

  it('answers a cancel-now retry Stripe refuses with the already canceled subscription', async () => {
    const { adapter } = setup([err(400, { message: 'already canceled' }), ok(sub({ status: 'canceled' }))]);
    expect(await adapter.admin.cancelSubscription({ stripeSubscriptionId: 'sub_A', atPeriodEnd: false, idempotencyKey: 'b' })).toMatchObject({ status: 'canceled' });
  });
});

describe('webhook', () => {
  const payload = JSON.stringify({ id: 'evt_W', object: 'event', type: 'customer.subscription.updated', created: 1797000000, data: { object: sub() } });

  it('accepts a valid signature over the raw body', () => {
    const { adapter } = setup([]);
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect(adapter.verifyWebhook(payload, header)).toMatchObject({ id: 'evt_W', subscriptionId: 'sub_A' });
  });

  it('returns null for a wrong secret, a changed body or a stale timestamp', () => {
    const { adapter } = setup([]);
    expect(adapter.verifyWebhook(payload, Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' }))).toBeNull();
    expect(adapter.verifyWebhook(`${payload} `, Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }))).toBeNull();
    const stale = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) - 301 });
    expect(adapter.verifyWebhook(payload, stale)).toBeNull();
    expect(adapter.verifyWebhook(payload, 'garbage')).toBeNull();
  });
});
