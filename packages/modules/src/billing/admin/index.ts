import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import { buildEnvelope, writeOutbox } from '@qmath/events';
import { parseJsonBody, problems, readBody, readIdempotencyKey } from '@qmath/server';
import { z } from 'zod';
import type { UserRouteArgs, WithAdmin } from '../../admin/index.js';
import type { ModuleDb } from '../../db.js';
import { grantState, userIdOf } from '../complimentary/index.js';
import { toSubscription } from '../domain/billing.js';
import { stripeCustomerId, subscription } from '../repo/billing-repo.js';

type S = AdminComponents['schemas'];
export type UserBilling = S['UserBilling'];
export type Refund = S['Refund'];
export type SubscriptionState = S['SubscriptionState'];

export interface StripeCharge {
  id: string;
  customerId: string | null;
  /** Minor units. */
  amount: number;
  amountRefunded: number;
  currency: string;
  /** Unix seconds. */
  created: number;
  /** Stripe status `succeeded`: only such a charge took money and can be refunded. */
  succeeded: boolean;
}

/**
 * Stripe access for the admin operations. Implementations use 3 s x 2 attempts behind a breaker (README §5.10,
 * ADR-0032), pass `idempotencyKey` to Stripe, and throw on failure.
 */
export interface StripeBillingAdmin {
  /** The newest 50 charges, like the invoice list. */
  listCharges(stripeCustomerId: string): Promise<StripeCharge[]>;
  /** Null when Stripe has no such charge. */
  retrieveCharge(chargeId: string): Promise<StripeCharge | null>;
  /**
   * Without `amount`, refunds what is left. A retry with the same key returns the original refund. Null when Stripe
   * refuses the amount (already refunded, or more than is left).
   */
  createRefund(input: { chargeId: string; amount?: number; idempotencyKey: string }): Promise<{ id: string; amount: number; currency: string } | null>;
  cancelSubscription(input: {
    stripeSubscriptionId: string;
    atPeriodEnd: boolean;
    idempotencyKey: string;
  }): Promise<{ status: string; cancelAtPeriodEnd: boolean; currentPeriodEnd: number | null }>;
}

/** The request's correlation ID and its `Idempotency-Key`, which the Stripe write reuses. */
export interface AdminCallContext {
  correlationId: string;
  idempotencyKey: string;
}

/**
 * Billing operations for the admin app (api.md §4.11), called only by admin route handlers inside `withAdmin`, which has
 * already verified the token, `aal2`, step-up and written the intent audit row. Each operation checks the role again,
 * so a student identity (no admin groups) is refused here too. Subscription state itself changes only through the Stripe
 * processor, which emits `subscription.changed` when the resulting webhook arrives.
 */
export interface BillingAdminPort {
  getUserBilling(admin: AdminIdentity, userId: string): Promise<UserBilling>;
  refund(admin: AdminIdentity, userId: string, input: S['RefundRequest'], ctx: AdminCallContext): Promise<Refund>;
  cancelSubscription(admin: AdminIdentity, userId: string, input: S['SubscriptionCancelRequest'], ctx: AdminCallContext): Promise<SubscriptionState>;
}

const FINANCE: readonly AdminGroup[] = ['admin-finance'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const system = { kind: 'system' } as const;
const isoDate = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const iso = (unixSec: number) => isoDate(new Date(unixSec * 1000));

const reason = z.string().min(1).max(500);
const refundSchema = z.strictObject({
  chargeId: z.string().min(1).max(64),
  amount: z.int().min(1).exactOptional(),
  reason,
});
const cancelSchema = z.strictObject({ at: z.enum(['now', 'period_end']), reason: reason.exactOptional() });

function assertCall(admin: AdminIdentity, userId: string): void {
  if (!ULID.test(admin?.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, FINANCE)) throw problems.forbidden();
  if (!ULID.test(userId)) throw problems.notFound();
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return result.data;
}

async function stripeCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw problems.billingUnavailable({ cause: error });
  }
}

export function createBillingAdmin(deps: { db: ModuleDb; stripe: StripeBillingAdmin; now?: () => number }): BillingAdminPort {
  const { db, stripe, now = Date.now } = deps;
  const customerOf = (userId: string) => db.run(system, (tx) => stripeCustomerId(tx, userId));

  return {
    async getUserBilling(admin, userId) {
      assertCall(admin, userId);
      const { sub, grant, customer, invoices } = await db.run(system, async (tx) => ({
        sub: await subscription(tx, userId),
        grant: await grantState(tx, userId),
        customer: await stripeCustomerId(tx, userId),
        invoices: (
          await tx.query<{ stripe_invoice_id: string; amount_minor: string | number; status: string; issued_at: Date }>(
            `select stripe_invoice_id, amount_minor, status, issued_at from billing.invoices
              where user_id = $1 order by issued_at desc limit 50`,
            [userId],
          )
        ).rows,
      }));
      const charges = customer === undefined ? [] : await stripeCall(() => stripe.listCharges(customer));
      const { complimentaryUntil, ...state } = toSubscription(sub, grant.until, now());
      return {
        subscription: complimentaryUntil ? { ...state, complimentaryUntil } : state,
        source: sub?.tier === 'premium' ? 'stripe' : complimentaryUntil ? 'complimentary' : 'none',
        stripeStatus: sub?.status ?? null,
        invoices: invoices.map((i) => ({
          invoiceId: i.stripe_invoice_id,
          amount: Number(i.amount_minor),
          currency: 'SEK' as const,
          status: i.status,
          createdAt: isoDate(i.issued_at),
        })),
        charges: charges.filter((c) => c.succeeded).map((c) => ({
          chargeId: c.id,
          amount: c.amount,
          amountRefunded: c.amountRefunded,
          currency: 'SEK' as const,
          refunded: c.amountRefunded >= c.amount,
          createdAt: iso(c.created),
        })),
      };
    },

    async refund(admin, userId, input, ctx) {
      assertCall(admin, userId);
      const body = parse(refundSchema, input);
      const customer = await customerOf(userId);
      if (customer === undefined) throw problems.notFound();
      const charge = await stripeCall(() => stripe.retrieveCharge(body.chargeId));
      // A charge of another customer is answered like a missing one: the path's user owns what is refunded.
      if (charge === null || charge.customerId !== customer) throw problems.notFound();
      if (!charge.succeeded || charge.currency.toUpperCase() !== 'SEK') throw problems.conflict();
      // Stripe decides what is left to refund: a retry after a failure below gets the original refund back through the
      // idempotency key, where a local "nothing left" check would answer 409 and the event would never be written.
      const refund = await stripeCall(() =>
        stripe.createRefund({
          chargeId: charge.id,
          ...(body.amount === undefined ? {} : { amount: body.amount }),
          idempotencyKey: `refund:${userId}:${ctx.idempotencyKey}`,
        }),
      );
      if (refund === null) throw problems.conflict();
      await db.run(system, (tx) =>
        writeOutbox(
          tx,
          'billing',
          buildEnvelope(
            'billing',
            'refund.issued',
            { userId, refundId: refund.id, amountMinor: refund.amount, currency: refund.currency.toUpperCase(), initiatedBy: admin.adminId },
            { correlationId: ctx.correlationId },
          ),
        ),
      );
      return { refundId: refund.id, chargeId: charge.id, amount: refund.amount, currency: 'SEK' };
    },

    async cancelSubscription(admin, userId, input, ctx) {
      assertCall(admin, userId);
      const { at } = parse(cancelSchema, input);
      const live = await db.run(system, async (tx) =>
        (
          await tx.query<{ stripe_subscription_id: string; tier: 'free' | 'premium' }>(
            `select stripe_subscription_id, tier from billing.subscriptions
              where user_id = $1 and status <> 'canceled' order by updated_at desc limit 1`,
            [userId],
          )
        ).rows[0],
      );
      if (live === undefined) throw problems.notFound();
      const result = await stripeCall(() =>
        stripe.cancelSubscription({
          stripeSubscriptionId: live.stripe_subscription_id,
          atPeriodEnd: at === 'period_end',
          idempotencyKey: `admin-cancel:${userId}:${ctx.idempotencyKey}`,
        }),
      );
      const billing = ['active', 'trialing', 'past_due'].includes(result.status);
      return {
        tier: billing ? live.tier : 'free',
        status: result.status,
        currentPeriodEnd: result.currentPeriodEnd === null ? null : iso(result.currentPeriodEnd),
        cancelAtPeriodEnd: result.cancelAtPeriodEnd,
      };
    },
  };
}

/** `GET /api/admin/v1/users/{userId}/billing` (admin.yaml getUserBilling): admin:admin-finance, audited as `user.billing.view`. */
export function createUserBillingHandler(withAdmin: WithAdmin, port: BillingAdminPort) {
  return withAdmin({ groups: FINANCE, action: 'user.billing.view', target: userIdOf }, async (ctx, args: UserRouteArgs) => {
    const { id } = await userIdOf(ctx.request, args);
    return { status: 200, body: await port.getUserBilling(ctx.admin, id) };
  });
}

/**
 * `POST /api/admin/v1/users/{userId}/refunds` (admin.yaml refundUser): admin:admin-finance+stepup, Idempotency-Key required
 * and kept 30 days. `withAdmin` audits it; the reason goes to the audit row only.
 */
export function createRefundHandler(withAdmin: WithAdmin, port: BillingAdminPort) {
  return withAdmin({ groups: FINANCE, stepUp: true, action: 'user.refund', target: userIdOf }, async (ctx, args: UserRouteArgs) => {
    const { id } = await userIdOf(ctx.request, args);
    const raw = await readBody(ctx.request);
    const body = parse(refundSchema, parseJsonBody(raw));
    ctx.audit.reason = body.reason;
    const call = { correlationId: ctx.correlationId, idempotencyKey: readIdempotencyKey(ctx.headers, true) as string };
    return ctx.idempotent(`${id}\n${raw}`, async () => ({ status: 201, body: await port.refund(ctx.admin, id, body, call) }), { stripe: true });
  });
}

/**
 * `POST /api/admin/v1/users/{userId}/subscription/cancel` (admin.yaml cancelUserSubscription): admin:admin-finance+stepup,
 * Idempotency-Key required and kept 30 days. The optional reason goes to the audit row only.
 */
export function createSubscriptionCancelHandler(withAdmin: WithAdmin, port: BillingAdminPort) {
  return withAdmin({ groups: FINANCE, stepUp: true, action: 'user.subscription.cancel', target: userIdOf }, async (ctx, args: UserRouteArgs) => {
    const { id } = await userIdOf(ctx.request, args);
    const raw = await readBody(ctx.request);
    const body = parse(cancelSchema, parseJsonBody(raw));
    if (body.reason !== undefined) ctx.audit.reason = body.reason;
    const call = { correlationId: ctx.correlationId, idempotencyKey: readIdempotencyKey(ctx.headers, true) as string };
    return ctx.idempotent(`${id}\n${raw}`, async () => ({ status: 200, body: await port.cancelSubscription(ctx.admin, id, body, call) }), { stripe: true });
  });
}
