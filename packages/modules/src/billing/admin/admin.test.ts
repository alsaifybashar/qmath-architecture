import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CircuitBreaker } from '@qmath/ai-core';
import type { AdminIdentity } from '@qmath/authz';
import { ProblemError, STRIPE_IDEMPOTENCY_TTL_SEC, createIdempotencyRunner, type HttpResult, type IdempotencyStore } from '@qmath/server';
import { NOW as ADMIN_NOW, adminClaims, fakeAdminDb } from '../../admin/api/admin.test-helper.js';
import { createWithAdmin } from '../../admin/index.js';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createStripeAdapter } from '../stripe/index.js';
import {
  createBillingAdmin,
  createRefundHandler,
  createSubscriptionCancelHandler,
  createUserBillingHandler,
  type BillingAdminPort,
  type StripeBillingAdmin,
  type StripeCharge,
} from './index.js';

const FINANCE: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['admin-finance'] };
const USER = '01JTESTSTVDENTA00000000000';
const ctx = { correlationId: '01JTESTC0RRE1AT10N00000000', idempotencyKey: 'key-1' };
const CHARGE: StripeCharge = { id: 'ch_A', customerId: 'cus_A', amount: 9900, amountRefunded: 0, currency: 'sek', created: 1796000000 };

const dir = fileURLToPath(new URL('../../../../contracts/openapi/', import.meta.url));
const ajv = new Ajv2020.default({ strict: false, allErrors: true });
(addFormats as unknown as { default: (a: unknown) => void }).default(ajv);
for (const f of ['shared.yaml', 'admin.yaml']) ajv.addSchema({ ...(parse(readFileSync(dir + f, 'utf8')) as object), $id: `https://qmath.test/openapi/${f}` });
const userBillingErrors = (value: unknown) => {
  const validate = ajv.getSchema('https://qmath.test/openapi/admin.yaml#/components/schemas/UserBilling');
  if (!validate) throw new Error('no UserBilling schema');
  return validate(value) ? [] : validate.errors;
};

function setup(opts: { customer?: boolean; live?: boolean; charge?: StripeCharge | null; stripeDown?: boolean; outboxFailures?: number; sub?: object | null; grantUntil?: Date } = {}) {
  let outboxFailures = opts.outboxFailures ?? 0;
  const { db, calls } = fakeDb((text) => {
    if (text.includes('.outbox') && outboxFailures-- > 0) return new Error('connection reset');
    if (text.includes('from billing.customers')) return opts.customer === false ? [] : [{ stripe_customer_id: 'cus_A' }];
    if (text.includes("status <> 'canceled'")) return opts.live === false ? [] : [{ stripe_subscription_id: 'sub_A', tier: 'premium' }];
    if (text.includes('from billing.complimentary_grants')) return [{ until: opts.grantUntil ?? null }];
    if (text.includes('from billing.subscriptions')) {
      if (opts.sub === null) return [];
      return [opts.sub ?? { tier: 'premium', status: 'active', current_period_end: new Date('2027-01-01T00:00:00Z'), cancel_at_period_end: false }];
    }
    if (text.includes('from billing.invoices')) return [{ stripe_invoice_id: 'in_A', amount_minor: '9900', status: 'paid', issued_at: new Date('2026-12-01T00:00:00Z') }];
    return [];
  });
  const stripeCalls: unknown[][] = [];
  const down = async () => Promise.reject(new Error('Stripe down'));
  const stripe: StripeBillingAdmin = opts.stripeDown
    ? { listCharges: down, retrieveCharge: down, createRefund: down, cancelSubscription: down }
    : {
        listCharges: async (id) => (stripeCalls.push(['list', id]), [opts.charge ?? CHARGE]),
        retrieveCharge: async (id) => (stripeCalls.push(['charge', id]), opts.charge === undefined ? CHARGE : opts.charge),
        createRefund: async (input) => {
          stripeCalls.push(['refund', input]);
          const left = (opts.charge ?? CHARGE).amount - (opts.charge ?? CHARGE).amountRefunded;
          const amount = input.amount ?? left;
          return amount > left || left === 0 ? null : { id: 're_A', amount, currency: 'sek' };
        },
        cancelSubscription: async (input) => (
          stripeCalls.push(['cancel', input]),
          { status: input.atPeriodEnd ? 'active' : 'canceled', cancelAtPeriodEnd: input.atPeriodEnd, currentPeriodEnd: 1798761600 }
        ),
      };
  const outbox = () => calls.filter((c) => c.text.includes('.outbox')).map((c) => JSON.parse(String(c.values[3])) as { 'detail-type': string; data: unknown });
  return { port: createBillingAdmin({ db, stripe, now: () => NOW }), calls, stripeCalls, outbox };
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error.code;
    throw error;
  }
  throw new Error('expected a problem');
}

const NOW = Date.parse('2026-12-17T12:00:00Z');
const refundBody = { chargeId: 'ch_A', reason: 'double charge' };

describe('billing admin port', () => {
  it('refuses a student identity and non-finance roles before touching the database or Stripe', async () => {
    const { port, calls, stripeCalls } = setup();
    const student = { adminId: USER, groups: [] } as AdminIdentity;
    const studentClaims = { qmathUserId: USER } as unknown as AdminIdentity;
    const support: AdminIdentity = { adminId: FINANCE.adminId, groups: ['admin-support'] };
    for (const who of [student, studentClaims, support]) {
      expect(await code(port.getUserBilling(who, USER))).toBe('FORBIDDEN');
      expect(await code(port.refund(who, USER, refundBody, ctx))).toBe('FORBIDDEN');
      expect(await code(port.cancelSubscription(who, USER, { at: 'now' }, ctx))).toBe('FORBIDDEN');
    }
    expect(calls).toEqual([]);
    expect(stripeCalls).toEqual([]);
  });

  it('lets admin-super through and answers 404 for a malformed user ID', async () => {
    const { port } = setup();
    await expect(port.getUserBilling({ adminId: FINANCE.adminId, groups: ['admin-super'] }, USER)).resolves.toBeDefined();
    expect(await code(port.getUserBilling(FINANCE, 'nope'))).toBe('NOT_FOUND');
  });

  it('shows the subscription, invoices from Postgres and charges from Stripe', async () => {
    const { port, calls } = setup();
    expect(await port.getUserBilling(FINANCE, USER)).toEqual({
      subscription: { tier: 'premium', status: 'active', currentPeriodEnd: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: false },
      source: 'stripe',
      stripeStatus: 'active',
      invoices: [{ invoiceId: 'in_A', amount: 9900, currency: 'SEK', status: 'paid', createdAt: '2026-12-01T00:00:00Z' }],
      charges: [{ chargeId: 'ch_A', amount: 9900, amountRefunded: 0, currency: 'SEK', refunded: false, createdAt: '2026-11-30T00:53:20Z' }],
    });
    expect(calls.every((c) => c.actor.kind === 'system' && c.values[0] === USER)).toBe(true);
  });

  it.each([
    [0, false],
    [900, false],
    [9900, true],
  ])('shows a charge with %i refunded as refunded: %s, matching the contract', async (amountRefunded, refunded) => {
    const view = await setup({ charge: { ...CHARGE, amountRefunded } }).port.getUserBilling(FINANCE, USER);
    expect(view.charges).toEqual([expect.objectContaining({ amount: 9900, amountRefunded, refunded })]);
    expect(userBillingErrors(view)).toEqual([]);
  });

  it('shows the effective tier and complimentaryUntil while a grant is live', async () => {
    const until = new Date('2027-03-01T00:00:00Z');
    const canceled = { tier: 'free', status: 'canceled', current_period_end: new Date('2026-12-01T00:00:00Z'), cancel_at_period_end: false };
    const comp = { tier: 'premium', status: 'active', currentPeriodEnd: '2027-03-01T00:00:00.000Z', cancelAtPeriodEnd: true, complimentaryUntil: '2027-03-01T00:00:00.000Z' };
    const view = async (opts: Parameters<typeof setup>[0]) => {
      const { subscription, source, stripeStatus } = await setup(opts).port.getUserBilling(FINANCE, USER);
      return { subscription, source, stripeStatus };
    };
    expect(await view({ sub: null, customer: false, grantUntil: until })).toEqual({ subscription: comp, source: 'complimentary', stripeStatus: null });
    expect(await view({ sub: canceled, grantUntil: until })).toEqual({ subscription: comp, source: 'complimentary', stripeStatus: 'canceled' });
    expect(await view({ grantUntil: until })).toEqual({
      subscription: { tier: 'premium', status: 'active', currentPeriodEnd: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: false, complimentaryUntil: comp.complimentaryUntil },
      source: 'stripe',
      stripeStatus: 'active',
    });
    expect(await view({ sub: canceled, grantUntil: new Date(NOW) })).toEqual({
      subscription: { tier: 'free', status: 'canceled', currentPeriodEnd: '2026-12-01T00:00:00.000Z', cancelAtPeriodEnd: false },
      source: 'none',
      stripeStatus: 'canceled',
    });
  });

  it('skips Stripe for a user who never paid, and maps a Stripe failure to 503', async () => {
    const free = setup({ customer: false });
    expect((await free.port.getUserBilling(FINANCE, USER)).charges).toEqual([]);
    expect(free.stripeCalls).toEqual([]);
    expect(await code(setup({ stripeDown: true }).port.getUserBilling(FINANCE, USER))).toBe('BILLING_UNAVAILABLE');
  });

  it('serves GET /users/{userId}/billing to admin-finance through withAdmin, audited as user.billing.view', async () => {
    const call = (roles: string[]) => {
      const admin = fakeAdminDb({ roles });
      const withAdmin = createWithAdmin({ db: admin.db, verifyToken: async () => adminClaims(), now: () => ADMIN_NOW });
      const headers = { authorization: 'Bearer t' };
      const request = new Request(`https://admin.test/api/admin/v1/users/${USER}/billing`, { headers });
      const result = createUserBillingHandler(withAdmin, setup().port)(request, { correlationId: ctx.correlationId, headers }, { params: Promise.resolve({ userId: USER }) });
      return { result, audits: admin.audits };
    };
    const finance = call(['admin-finance']);
    expect(await finance.result).toMatchObject({ status: 200, body: { source: 'stripe', stripeStatus: 'active' } });
    expect(finance.audits.map((a) => [a.phase, a.action, a.targetId, a.result])).toEqual([
      ['intent', 'user.billing.view', USER, null],
      ['outcome', 'user.billing.view', USER, 'SUCCESS'],
    ]);
    await expect(call(['admin-support']).result).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  describe('refund', () => {
    it('refunds the rest of the charge with a scoped idempotency key and emits refund.issued', async () => {
      const { port, stripeCalls, outbox } = setup({ charge: { ...CHARGE, amountRefunded: 900 } });
      expect(await port.refund(FINANCE, USER, refundBody, ctx)).toEqual({ refundId: 're_A', chargeId: 'ch_A', amount: 9000, currency: 'SEK' });
      expect(stripeCalls).toContainEqual(['refund', { chargeId: 'ch_A', idempotencyKey: `refund:${USER}:key-1` }]);
      expect(outbox()).toEqual([
        expect.objectContaining({
          'detail-type': 'refund.issued',
          data: { userId: USER, refundId: 're_A', amountMinor: 9000, currency: 'SEK', initiatedBy: FINANCE.adminId },
        }),
      ]);
    });

    it("refuses another customer's charge or a missing one as 404, and refunds nothing", async () => {
      for (const charge of [{ ...CHARGE, customerId: 'cus_Other' }, null]) {
        const { port, stripeCalls, outbox } = setup({ charge });
        expect(await code(port.refund(FINANCE, USER, refundBody, ctx))).toBe('NOT_FOUND');
        expect(stripeCalls.some((c) => c[0] === 'refund')).toBe(false);
        expect(outbox()).toEqual([]);
      }
      expect(await code(setup({ customer: false }).port.refund(FINANCE, USER, refundBody, ctx))).toBe('NOT_FOUND');
    });

    it('emits refund.issued on a retry after the first attempt failed to write it, with the same Stripe key', async () => {
      const { port, stripeCalls, calls } = setup({ outboxFailures: 1 });
      await expect(port.refund(FINANCE, USER, { ...refundBody, amount: 500 }, ctx)).rejects.toThrow('connection reset');
      expect(await port.refund(FINANCE, USER, { ...refundBody, amount: 500 }, ctx)).toMatchObject({ refundId: 're_A', amount: 500 });
      const keys = stripeCalls.filter((c) => c[0] === 'refund').map((c) => c[1]);
      expect(keys).toEqual([0, 1].map(() => ({ chargeId: 'ch_A', amount: 500, idempotencyKey: `refund:${USER}:key-1` })));
      expect(calls.filter((c) => c.text.includes('.outbox'))).toHaveLength(2);
    });

    it('answers 409 when Stripe refuses the amount, and a bad body with 400', async () => {
      const { port, outbox } = setup({ charge: { ...CHARGE, amountRefunded: 9900 } });
      expect(await code(port.refund(FINANCE, USER, refundBody, ctx))).toBe('CONFLICT');
      expect(outbox()).toEqual([]);
      expect(await code(setup().port.refund(FINANCE, USER, { ...refundBody, amount: 10_000 }, ctx))).toBe('CONFLICT');
      for (const body of [{ ...refundBody, amount: 0 }, { ...refundBody, chargeId: 'x'.repeat(65) }, { chargeId: 'ch_A', reason: '' }, { ...refundBody, extra: 1 }]) {
        expect(await code(setup().port.refund(FINANCE, USER, body as never, ctx))).toBe('VALIDATION_FAILED');
      }
    });

    it('maps a Stripe failure to 503 and emits nothing', async () => {
      const { port, outbox } = setup({ stripeDown: true });
      expect(await code(port.refund(FINANCE, USER, refundBody, ctx))).toBe('BILLING_UNAVAILABLE');
      expect(outbox()).toEqual([]);
    });
  });

  describe('cancelSubscription', () => {
    it.each([
      ['now', false, { tier: 'free', status: 'canceled', cancelAtPeriodEnd: false }],
      ['period_end', true, { tier: 'premium', status: 'active', cancelAtPeriodEnd: true }],
    ] as const)('cancels %s through Stripe and reports the new state', async (at, atPeriodEnd, state) => {
      const { port, stripeCalls, outbox } = setup();
      expect(await port.cancelSubscription(FINANCE, USER, { at }, ctx)).toEqual({ ...state, currentPeriodEnd: '2027-01-01T00:00:00Z' });
      expect(stripeCalls).toEqual([['cancel', { stripeSubscriptionId: 'sub_A', atPeriodEnd, idempotencyKey: `admin-cancel:${USER}:key-1` }]]);
      // subscription.changed follows from the Stripe webhook through the processor, not from here.
      expect(outbox()).toEqual([]);
    });

    it('answers 404 without a live subscription and 400 for an unknown `at`', async () => {
      expect(await code(setup({ live: false }).port.cancelSubscription(FINANCE, USER, { at: 'now' }, ctx))).toBe('NOT_FOUND');
      expect(await code(setup().port.cancelSubscription(FINANCE, USER, { at: 'later' } as never, ctx))).toBe('VALIDATION_FAILED');
    });
  });
});

const KEY = '01JTESTREFVNDKEY0000000001';

function memoryStore(expiries: number[]): IdempotencyStore {
  const records = new Map<string, Parameters<IdempotencyStore['claim']>[1] & { result?: HttpResult }>();
  return {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result, expiresAt) => {
      expiries.push(expiresAt);
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
}

/** The real withAdmin over a fake admin.admins and audit log, in front of the billing port. */
function routes(opts: { roles?: string[] | undefined; claims?: Record<string, unknown>; port?: BillingAdminPort; stripeDown?: boolean } = {}) {
  const admin = fakeAdminDb({ roles: 'roles' in opts ? opts.roles : ['admin-finance'] });
  const billing = setup({ ...(opts.stripeDown ? { stripeDown: true } : {}) });
  const expiries: number[] = [];
  const withAdmin = createWithAdmin({
    db: admin.db,
    verifyToken: async () => adminClaims(opts.claims),
    stripeIdempotency: createIdempotencyRunner({ store: memoryStore(expiries), expiresAfterSeconds: STRIPE_IDEMPOTENCY_TTL_SEC, now: () => ADMIN_NOW }),
    now: () => ADMIN_NOW,
  });
  const port = opts.port ?? billing.port;
  const handlers = { refunds: createRefundHandler(withAdmin, port), 'subscription/cancel': createSubscriptionCancelHandler(withAdmin, port) };
  const call = (path: keyof typeof handlers, body: unknown, key: string | null = KEY) => {
    const headers: Record<string, string> = { authorization: 'Bearer t', ...(key === null ? {} : { 'idempotency-key': key }) };
    const request = new Request(`https://admin.test/api/admin/v1/users/${USER}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return handlers[path](request, { correlationId: ctx.correlationId, headers }, { params: Promise.resolve({ userId: USER }) });
  };
  return { call, audits: admin.audits, billing, expiries };
}

const audited = (audits: ReturnType<typeof routes>['audits']) => audits.map((a) => [a.phase, a.action, a.targetId, a.reason, a.result]);

describe('POST /api/admin/v1/users/{userId}/refunds', () => {
  it('refunds for admin-finance with step-up, answers 201, keeps the key 30 days and the reason in the audit row only', async () => {
    const r = routes();
    const result = await r.call('refunds', refundBody);
    expect(result).toEqual({
      status: 201,
      body: { refundId: 're_A', chargeId: 'ch_A', amount: 9900, currency: 'SEK' },
      headers: { 'cache-control': 'no-store' },
    });
    expect(r.expiries).toEqual([ADMIN_NOW + STRIPE_IDEMPOTENCY_TTL_SEC * 1000]);
    expect(r.billing.stripeCalls).toContainEqual(['refund', { chargeId: 'ch_A', idempotencyKey: `refund:${USER}:${KEY}` }]);
    expect(r.billing.outbox()).toEqual([
      expect.objectContaining({
        'detail-type': 'refund.issued',
        meta: expect.objectContaining({ correlationId: ctx.correlationId }),
        data: { userId: USER, refundId: 're_A', amountMinor: 9900, currency: 'SEK', initiatedBy: adminClaims()['qm:uid'] },
      }),
    ]);
    expect(JSON.stringify(r.billing.calls)).not.toContain(refundBody.reason);
    expect(audited(r.audits)).toEqual([
      ['intent', 'user.refund', USER, null, null],
      ['outcome', 'user.refund', USER, refundBody.reason, 'SUCCESS'],
    ]);
  });

  it('replays the stored answer for the same key and body, and refuses the key with another body', async () => {
    const r = routes();
    const first = await r.call('refunds', refundBody);
    expect(await r.call('refunds', refundBody)).toEqual(first);
    await expect(r.call('refunds', { ...refundBody, amount: 100 })).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(r.billing.stripeCalls.filter((c) => c[0] === 'refund')).toHaveLength(1);
    expect(r.billing.outbox()).toHaveLength(1);
  });

  it('needs an Idempotency-Key and a valid body', async () => {
    const r = routes();
    await expect(r.call('refunds', refundBody, null)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    await expect(r.call('refunds', refundBody, 'not-a-key')).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    for (const body of [{ chargeId: 'ch_A' }, { ...refundBody, amount: 0 }, { ...refundBody, extra: 1 }]) {
      await expect(r.call('refunds', body)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    }
    expect(r.billing.stripeCalls).toEqual([]);
  });

  it('answers 503 when Stripe fails or its breaker is open, refunds nothing, and lets the same key retry', async () => {
    const down = routes({ stripeDown: true });
    for (let i = 0; i < 2; i++) await expect(down.call('refunds', refundBody)).rejects.toMatchObject({ status: 503, code: 'BILLING_UNAVAILABLE' });
    expect(down.billing.outbox()).toEqual([]);
    expect(audited(down.audits).filter((a) => a[0] === 'outcome')).toEqual([0, 1].map(() => ['outcome', 'user.refund', USER, refundBody.reason, 'FAILURE']));

    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    breaker.failure('stripe');
    let sent = 0;
    const stripe = createStripeAdapter({ secretKey: 'sk_test_x', webhookSecret: undefined, appBaseUrl: '', breaker, fetch: async () => (sent++, new Response()) });
    const { db } = fakeDb((text) => (text.includes('from billing.customers') ? [{ stripe_customer_id: 'cus_A' }] : []));
    const r = routes({ port: createBillingAdmin({ db, stripe: stripe.admin }) });
    await expect(r.call('refunds', refundBody)).rejects.toMatchObject({ status: 503, code: 'BILLING_UNAVAILABLE' });
    expect(sent).toBe(0);
  });
});

describe('POST /api/admin/v1/users/{userId}/subscription/cancel', () => {
  it('cancels for admin-finance with step-up and audits it without a reason when none is sent', async () => {
    const r = routes();
    expect(await r.call('subscription/cancel', { at: 'period_end' })).toEqual({
      status: 200,
      body: { tier: 'premium', status: 'active', currentPeriodEnd: '2027-01-01T00:00:00Z', cancelAtPeriodEnd: true },
      headers: { 'cache-control': 'no-store' },
    });
    expect(r.billing.stripeCalls).toEqual([['cancel', { stripeSubscriptionId: 'sub_A', atPeriodEnd: true, idempotencyKey: `admin-cancel:${USER}:${KEY}` }]]);
    expect(r.expiries).toEqual([ADMIN_NOW + STRIPE_IDEMPOTENCY_TTL_SEC * 1000]);
    expect(audited(r.audits)).toEqual([
      ['intent', 'user.subscription.cancel', USER, null, null],
      ['outcome', 'user.subscription.cancel', USER, null, 'SUCCESS'],
    ]);
    await expect(r.call('subscription/cancel', { at: 'now' })).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(r.call('subscription/cancel', { at: 'now' }, null)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    await expect(r.call('subscription/cancel', { at: 'later' }, '01JTESTREFVNDKEY0000000002')).rejects.toMatchObject({ status: 400 });
    for (const reason of ['', 'x'.repeat(501)]) {
      await expect(r.call('subscription/cancel', { at: 'now', reason }, '01JTESTREFVNDKEY0000000003')).rejects.toMatchObject({ status: 400 });
    }
  });

  it('keeps an optional reason in the audit row only, never in Stripe, the database or an event', async () => {
    const reason = 'Customer asked by phone, ticket 4711';
    const r = routes();
    expect(await r.call('subscription/cancel', { at: 'now', reason })).toMatchObject({ status: 200, body: { tier: 'free', status: 'canceled' } });
    expect(r.billing.stripeCalls).toEqual([['cancel', { stripeSubscriptionId: 'sub_A', atPeriodEnd: false, idempotencyKey: `admin-cancel:${USER}:${KEY}` }]]);
    expect(JSON.stringify([r.billing.stripeCalls, r.billing.calls])).not.toContain(reason);
    expect(r.billing.outbox()).toEqual([]);
    expect(audited(r.audits)).toEqual([
      ['intent', 'user.subscription.cancel', USER, null, null],
      ['outcome', 'user.subscription.cancel', USER, reason, 'SUCCESS'],
    ]);
  });

  it('answers 503 when Stripe fails', async () => {
    await expect(routes({ stripeDown: true }).call('subscription/cancel', { at: 'now' })).rejects.toMatchObject({ status: 503, code: 'BILLING_UNAVAILABLE' });
  });
});

describe('refund and cancel authorization', () => {
  it.each(['refunds', 'subscription/cancel'] as const)('%s refuses a student, other admin roles and a stale step-up before any audit, database or Stripe work', async (path) => {
    for (const [opts, status, code] of [
      [{ roles: undefined }, 403, 'FORBIDDEN'],
      [{ roles: undefined, claims: { aal: 'aal1', amr: [{ method: 'password', timestamp: ADMIN_NOW / 1000 - 60 }] } }, 403, 'FORBIDDEN'],
      [{ roles: ['admin-support', 'cms-editor', 'auditor'] }, 403, 'FORBIDDEN'],
      [{ claims: { amr: [{ method: 'totp', timestamp: ADMIN_NOW / 1000 - 3600 }] } }, 401, 'STEP_UP_REQUIRED'],
      [{ claims: { aal: 'aal1' } }, 401, 'STEP_UP_REQUIRED'],
    ] as const) {
      const r = routes(opts as Parameters<typeof routes>[0]);
      await expect(r.call(path, path === 'refunds' ? refundBody : { at: 'now' })).rejects.toMatchObject({ status, code });
      expect([r.audits, r.billing.calls, r.billing.stripeCalls]).toEqual([[], [], []]);
    }
  });

  it('lets admin-super through', async () => {
    expect(await routes({ roles: ['admin-super'] }).call('refunds', refundBody)).toMatchObject({ status: 201 });
  });
});
