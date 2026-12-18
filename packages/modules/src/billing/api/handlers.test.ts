import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { Plan, StripeGateway } from '../domain/billing.js';
import { contractErrors } from './contract.test-helper.js';
import { createBillingApi } from './handlers.js';
import type { ApiContext, BillingHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const NOW = Date.parse('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };
const PLANS: Plan[] = [
  { priceId: 'price_free', tier: 'free', interval: 'month', amount: 0, currency: 'SEK' },
  { priceId: 'price_month', tier: 'premium', interval: 'month', amount: 9900, currency: 'SEK', name: 'Premium' },
];
const KEY = { 'Idempotency-Key': '01JF9A0000000000000000000K' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; configured?: boolean; token?: string | undefined; stripeFails?: boolean } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const fail = () => Promise.reject(new Error('stripe down'));
  const stripe = {
    createCheckoutSession: vi.fn<StripeGateway['createCheckoutSession']>(options.stripeFails ? fail : async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' })),
    createPortalSession: vi.fn<StripeGateway['createPortalSession']>(options.stripeFails ? fail : async () => ({ url: 'https://billing.stripe.com/p/session/test_1' })),
  };
  const api = createBillingApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'billing', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    stripe,
    plans: () => PLANS,
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls, stripe };
}

async function call(handler: BillingHandler, init: { path?: string; method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test/api/billing/v1${init.path ?? '/x'}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  try {
    return { result: await handler(request, ctx, undefined), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string } };
  }
}

const subRow = (status: string) => ({ tier: 'premium', status, current_period_end: new Date('2027-01-12T10:00:00Z'), cancel_at_period_end: false });
const withRows =
  (sub: unknown, customer?: string): Responder =>
  (text) => {
    if (text.includes('from billing.subscriptions')) return sub ? [sub] : [];
    if (text.includes('from billing.customers')) return customer ? [{ stripe_customer_id: customer }] : [];
    return undefined;
  };

describe('GET /v1/plans', () => {
  it('serves the configured plans without a token', async () => {
    const { api } = setup(undefined, { token: undefined });
    const { result } = await call(api.listPlans);
    expect(result?.status).toBe(200);
    expect(contractErrors('PlanList', result?.body)).toEqual([]);
  });

  it('answers 503 MAINTENANCE when billing is in maintenance', async () => {
    expect((await call(setup(undefined, { maintenance: true }).api.listPlans)).error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/subscription', () => {
  it('reads the verified user’s subscription as the student', async () => {
    const { api, calls } = setup(withRows(subRow('active')));
    const { result } = await call(api.getSubscription, { path: '/subscription' });
    expect(result?.body).toEqual({
      tier: 'premium',
      status: 'active',
      currentPeriodEnd: '2027-01-12T10:00:00.000Z',
      cancelAtPeriodEnd: false,
      complimentaryUntil: null,
    });
    expect(contractErrors('Subscription', result?.body)).toEqual([]);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student', claims }, values: [USER] });
  });

  it('answers free/none for a user who never subscribed', async () => {
    const { result } = await call(setup().api.getSubscription, { path: '/subscription?sync=true' });
    expect(result?.body).toEqual({ tier: 'free', status: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false, complimentaryUntil: null });
    expect(contractErrors('Subscription', result?.body)).toEqual([]);
  });

  describe('with a complimentary grant (the effective tier)', () => {
    const LIVE = new Date('2027-03-01T00:00:00Z');
    const grant =
      (sub: unknown, until: Date | null): Responder =>
      (text, values) =>
        text.includes('from billing.complimentary_grants') ? [{ until }] : withRows(sub)(text, values);
    const read = async (respond: Responder) => {
      const { api, calls } = setup(respond);
      const { result } = await call(api.getSubscription, { path: '/subscription' });
      expect(contractErrors('Subscription', result?.body)).toEqual([]);
      return { body: result?.body, calls };
    };
    const COMP = {
      tier: 'premium',
      status: 'active',
      currentPeriodEnd: '2027-03-01T00:00:00.000Z',
      cancelAtPeriodEnd: true,
      complimentaryUntil: '2027-03-01T00:00:00.000Z',
    };

    it('shows premium until the grant ends for a user without a Stripe subscription, read as the student', async () => {
      const { body, calls } = await read(grant(undefined, LIVE));
      expect(body).toEqual(COMP);
      expect(calls.every((c) => c.actor.kind === 'student' && c.values[0] === USER)).toBe(true);
    });

    it('shows premium when Stripe was canceled during the grant', async () => {
      expect((await read(grant({ ...subRow('canceled'), tier: 'free' }, LIVE))).body).toEqual(COMP);
    });

    it('keeps the Stripe state while Stripe itself grants premium', async () => {
      expect((await read(grant(subRow('active'), LIVE))).body).toEqual({
        tier: 'premium',
        status: 'active',
        currentPeriodEnd: '2027-01-12T10:00:00.000Z',
        cancelAtPeriodEnd: false,
        complimentaryUntil: '2027-03-01T00:00:00.000Z',
      });
    });

    it('ignores a grant that expired before the job ended it, and a revoked or ended one (no live row)', async () => {
      const none = { tier: 'free', status: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false, complimentaryUntil: null };
      expect((await read(grant(undefined, new Date(NOW)))).body).toEqual(none);
      expect((await read(grant(undefined, null))).body).toEqual(none);
      const canceled = { ...subRow('canceled'), tier: 'free' };
      expect((await read(grant(canceled, new Date(NOW - 1)))).body).toEqual({
        tier: 'free',
        status: 'canceled',
        currentPeriodEnd: '2027-01-12T10:00:00.000Z',
        cancelAtPeriodEnd: false,
        complimentaryUntil: null,
      });
    });
  });

  it('refuses a missing token, a bad sync value and maintenance', async () => {
    expect((await call(setup(undefined, { token: undefined }).api.getSubscription)).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup().api.getSubscription, { path: '/subscription?sync=yes' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(setup(undefined, { maintenance: true }).api.getSubscription)).error?.code).toBe('MAINTENANCE');
  });
});

describe('POST /v1/checkout-session', () => {
  const checkout = (api: ReturnType<typeof setup>['api'], body: unknown, headers: Record<string, string> = KEY) =>
    call(api.createCheckoutSession, { body, headers });

  it('creates a Checkout session for the verified user with a scoped Stripe idempotency key', async () => {
    const { api, stripe } = setup(withRows(subRow('canceled'), 'cus_abc'));
    const { result } = await checkout(api, { priceId: 'price_month', locale: 'sv' });
    expect(contractErrors('SessionUrl', result?.body)).toEqual([]);
    expect(stripe.createCheckoutSession).toHaveBeenCalledWith({
      priceId: 'price_month', locale: 'sv', userId: USER, stripeCustomerId: 'cus_abc', idempotencyKey: `checkout:${USER}:${KEY['Idempotency-Key']}`,
    });
  });

  it('requires Idempotency-Key and replays the first response for the same key', async () => {
    const { api, stripe } = setup();
    expect((await checkout(api, { priceId: 'price_month', locale: 'en' }, {})).error?.code).toBe('VALIDATION_FAILED');
    const first = await checkout(api, { priceId: 'price_month', locale: 'en' });
    const again = await checkout(api, { priceId: 'price_month', locale: 'en' });
    expect(again.result).toEqual(first.result);
    expect(stripe.createCheckoutSession).toHaveBeenCalledTimes(1);
    expect((await checkout(api, { priceId: 'price_month', locale: 'sv' })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('refuses unknown fields, unknown or free prices and a userId in the body', async () => {
    const { api, stripe } = setup();
    for (const body of [{ priceId: 'price_x', locale: 'en' }, { priceId: 'price_free', locale: 'en' }, { priceId: 'price_month', locale: 'en', userId: USER }, { priceId: 'price_month', locale: 'de' }]) {
      expect((await checkout(api, body)).error?.code).toBe('VALIDATION_FAILED');
    }
    expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('answers 409 CONFLICT while a subscription still bills', async () => {
    const { api, stripe } = setup(withRows(subRow('active')));
    expect((await checkout(api, { priceId: 'price_month', locale: 'en' })).error?.code).toBe('CONFLICT');
    expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('answers 503 BILLING_UNAVAILABLE when Stripe fails, and frees the key for a retry', async () => {
    const { api } = setup(undefined, { stripeFails: true });
    expect((await checkout(api, { priceId: 'price_month', locale: 'en' })).error?.code).toBe('BILLING_UNAVAILABLE');
    expect((await checkout(api, { priceId: 'price_month', locale: 'en' })).error?.code).toBe('BILLING_UNAVAILABLE');
  });
});

describe('POST /v1/portal-session', () => {
  it('opens the portal for the verified user’s own Stripe customer', async () => {
    const { api, stripe, calls } = setup(withRows(undefined, 'cus_abc'));
    const { result } = await call(api.createPortalSession, { method: 'POST', headers: { 'Accept-Language': 'sv' } });
    expect(contractErrors('SessionUrl', result?.body)).toEqual([]);
    expect(stripe.createPortalSession).toHaveBeenCalledWith({ stripeCustomerId: 'cus_abc', locale: 'sv' });
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
  });

  it('answers 404 without a billing account and 503 when Stripe fails', async () => {
    expect((await call(setup().api.createPortalSession, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
    const failing = setup(withRows(undefined, 'cus_abc'), { stripeFails: true });
    expect((await call(failing.api.createPortalSession, { method: 'POST' })).error?.code).toBe('BILLING_UNAVAILABLE');
  });
});

describe('GET /v1/health', () => {
  it('checks Postgres and configuration only, even in maintenance', async () => {
    const { api, calls, stripe } = setup(undefined, { maintenance: true });
    const { result } = await call(api.getHealth);
    expect(result?.body).toEqual({ status: 'ok', module: 'billing', version: 'abc123' });
    expect(calls).toEqual([expect.objectContaining({ actor: { kind: 'system' } })]);
    expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('answers 503 on missing configuration or a failed probe', async () => {
    expect((await call(setup(undefined, { configured: false }).api.getHealth)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect((await call(setup(() => new Error('down')).api.getHealth)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
