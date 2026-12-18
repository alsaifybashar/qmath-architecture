import type { BillingComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';
import { effectiveTier, type Status } from './effective-tier.js';

type Schemas = BillingComponents['schemas'];
export type Plan = Schemas['Plan'];
export type Subscription = Schemas['Subscription'];
export type Locale = 'en' | 'sv';

const issues = (error: z.ZodError) => error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));

const planSchema = z.strictObject({
  priceId: z.string().regex(/^price_[A-Za-z0-9]{1,250}$/),
  tier: z.enum(['free', 'premium']),
  interval: z.enum(['month', 'year']),
  amount: z.number().int().min(0),
  currency: z.literal('SEK'),
  name: z.string().max(100).exactOptional(),
});

/** The plan list is deploy configuration (README §4.5); a bad value fails loudly instead of selling the wrong price. */
export function parsePlans(json: string | undefined): Plan[] {
  if (!json) return [];
  return z.array(planSchema).parse(JSON.parse(json));
}

const checkoutSchema = z.strictObject({ priceId: z.string().max(64), locale: z.enum(['en', 'sv']) });
export type CheckoutRequest = z.infer<typeof checkoutSchema>;

/** `CheckoutSessionRequest`; the price must be one of the configured paid plans. */
export function parseCheckout(input: unknown, plans: readonly Plan[]): CheckoutRequest {
  const result = checkoutSchema.safeParse(input);
  if (!result.success) throw problems.validationFailed(issues(result.error));
  if (!plans.some((p) => p.priceId === result.data.priceId && p.tier !== 'free')) {
    throw problems.validationFailed([{ path: 'priceId', message: 'Unknown price' }]);
  }
  return result.data;
}

export function parseSync(value: string | null): boolean {
  if (value === null || value === 'false') return false;
  if (value === 'true') return true;
  throw problems.validationFailed([{ path: 'sync', message: 'Must be true or false' }]);
}

export interface SubscriptionRow {
  tier: 'free' | 'premium';
  status: string;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
}

const NONE: Subscription = { tier: 'free', status: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false, complimentaryUntil: null };

/**
 * The effective subscription (`effectiveTier`): a live complimentary grant shows as premium until `grantUntil`, so the
 * reads agree with `subscription.changed`, and `complimentaryUntil` is its end (null without one). `none` only when the
 * user never subscribed and has no live grant.
 */
export function toSubscription(row: SubscriptionRow | undefined, grantUntil: Date | undefined, nowMs: number): Subscription {
  const stripe = row && {
    tier: row.tier,
    status: row.status as Status,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
  };
  const e = effectiveTier(stripe, grantUntil, nowMs);
  if (!row && e.tier === 'free') return NONE;
  return {
    tier: e.tier,
    status: e.status,
    currentPeriodEnd: e.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: e.cancelAtPeriodEnd,
    complimentaryUntil: grantUntil !== undefined && grantUntil.getTime() > nowMs ? grantUntil.toISOString() : null,
  };
}

/** A second Checkout while one subscription still bills would charge twice; changes go through the Portal. */
export function isBilling(row: SubscriptionRow | undefined): boolean {
  return row !== undefined && ['active', 'trialing', 'past_due'].includes(row.status);
}

/**
 * Stripe-hosted Checkout and Customer Portal (SAQ-A, PRV-06). Implementations use 3 s x 2 attempts behind a
 * breaker (README §5.10, ADR-0032) and throw on failure; the handlers answer `503 BILLING_UNAVAILABLE`.
 */
export interface StripeGateway {
  createCheckoutSession(input: {
    priceId: string;
    locale: Locale;
    /** Sent as `client_reference_id`, so the webhook consumer can link a new Stripe customer to the user. */
    userId: string;
    stripeCustomerId: string | undefined;
    idempotencyKey: string;
  }): Promise<{ url: string }>;
  createPortalSession(input: { stripeCustomerId: string; locale: Locale }): Promise<{ url: string }>;
}
