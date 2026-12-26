import { CircuitBreaker } from '@qmath/ai-core';
import { problems } from '@qmath/server';
import Stripe from 'stripe';
import type { StripeBillingAdmin, StripeCharge } from '../admin/index.js';
import type { Locale, StripeGateway } from '../domain/billing.js';
import type { StripeAccounts } from '../events/handlers.js';
import type { StripeEventSnapshot, StripeReader, StripeSubscriptionSnapshot } from '../stripe-processor/stripe.js';

/** Pinned in code so a change of the account default cannot change payloads (ADR-0044). */
export const STRIPE_API_VERSION = '2026-11-18.endive';

export interface StripeAdapterConfig {
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  /** Origin of the student app; Checkout and the Portal return to its account page. */
  appBaseUrl: string;
  /** Replaces the SDK's network layer in tests. */
  fetch?: typeof fetch;
  breaker?: CircuitBreaker;
}

export interface StripeAdapter {
  gateway: StripeGateway;
  reader: StripeReader;
  accounts: StripeAccounts;
  admin: StripeBillingAdmin;
  /** Verifies `Stripe-Signature` over the raw body with the SDK (300 s tolerance). Null when it does not match. */
  verifyWebhook(rawBody: string, signature: string): StripeEventSnapshot | null;
}

type Ref = string | { id: string } | null | undefined;
const idOf = (ref: Ref) => (ref === null || ref === undefined ? null : typeof ref === 'string' ? ref : ref.id);

const { StripeError, StripeInvalidRequestError, StripeSignatureVerificationError } = Stripe.errors;
// A 4xx answer means Stripe is up, so only outages count against the breaker.
const isOutage = (e: unknown) => !(e instanceof StripeError) || e.statusCode === undefined || e.statusCode === 429 || e.statusCode >= 500;
const isMissing = (e: unknown) => e instanceof StripeError && e.code === 'resource_missing';

function eventSnapshot(event: Stripe.Event): StripeEventSnapshot {
  const o = event.data.object as {
    object: string;
    id: string;
    subscription?: Ref;
    customer?: Ref;
    client_reference_id?: string | null;
    parent?: { subscription_details?: { subscription: Ref } | null } | null;
  };
  const session = o.object === 'checkout.session';
  const subscriptionId =
    o.object === 'subscription' ? o.id
    : session ? idOf(o.subscription)
    : o.object === 'invoice' ? idOf(o.parent?.subscription_details?.subscription)
    : null;
  return {
    id: event.id,
    type: event.type,
    created: event.created,
    subscriptionId,
    checkout: session ? { clientReferenceId: o.client_reference_id ?? null, customerId: idOf(o.customer) } : null,
  };
}

const periodEnd = (s: Stripe.Subscription) => s.items.data[0]?.current_period_end ?? null;

function subscriptionSnapshot(s: Stripe.Subscription): StripeSubscriptionSnapshot {
  return {
    id: s.id,
    customerId: idOf(s.customer) ?? '',
    status: s.status,
    priceId: s.items.data[0]?.price.id ?? null,
    // 0 fails the processor's parse, so a subscription without items is retried, never written.
    currentPeriodEnd: periodEnd(s) ?? 0,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    created: s.created,
  };
}

const chargeOf = (c: Stripe.Charge): StripeCharge => ({
  id: c.id,
  customerId: idOf(c.customer),
  amount: c.amount,
  amountRefunded: c.amount_refunded,
  currency: c.currency,
  created: c.created,
  succeeded: c.status === 'succeeded',
});

const urlOf = (session: { url: string | null }) => {
  if (!session.url) throw new Error('Stripe returned a session without a URL');
  return { url: session.url };
};

/** Every billing Stripe port on the official SDK: 3 s x 2 attempts per call behind one breaker (README §5.10, ADR-0032, ADR-0044). */
export function createStripeAdapter(config: StripeAdapterConfig): StripeAdapter {
  const breaker = config.breaker ?? new CircuitBreaker();
  let client: Stripe | undefined;
  // Built on first call: the SDK throws without a key, and health must still answer.
  const sdk = () =>
    (client ??= new Stripe(config.secretKey ?? '', {
      apiVersion: STRIPE_API_VERSION,
      timeout: 3000,
      maxNetworkRetries: 1,
      ...(config.fetch ? { httpClient: Stripe.createFetchHttpClient(config.fetch) } : {}),
    }));

  async function call<T>(fn: (stripe: Stripe) => Promise<T>): Promise<T> {
    try {
      breaker.acquire();
    } catch (cause) {
      throw problems.billingUnavailable({ cause });
    }
    try {
      const result = await fn(sdk());
      breaker.success();
      return result;
    } catch (error) {
      if (isOutage(error)) breaker.failure('stripe');
      else breaker.release();
      throw error;
    }
  }

  // Stripe ignores idempotency keys on DELETE, so a retry after a cancel that went through is refused; read it back.
  async function cancelNow(id: string, idempotencyKey: string): Promise<Stripe.Subscription> {
    try {
      return await call((s) => s.subscriptions.cancel(id, {}, { idempotencyKey }));
    } catch (error) {
      if (error instanceof StripeInvalidRequestError && !isMissing(error)) {
        const sub = await call((s) => s.subscriptions.retrieve(id));
        if (sub.status === 'canceled') return sub;
      }
      throw error;
    }
  }

  const returnUrl = (locale: Locale) => `${config.appBaseUrl}/${locale}/account`;

  return {
    gateway: {
      createCheckoutSession: async ({ priceId, locale, userId, stripeCustomerId, idempotencyKey }) =>
        urlOf(
          await call((s) =>
            s.checkout.sessions.create(
              {
                mode: 'subscription',
                line_items: [{ price: priceId, quantity: 1 }],
                client_reference_id: userId,
                ...(stripeCustomerId === undefined ? {} : { customer: stripeCustomerId }),
                locale,
                success_url: returnUrl(locale),
                cancel_url: returnUrl(locale),
              },
              { idempotencyKey },
            ),
          ),
        ),
      // The SDK keys this POST itself, and reuses that key on its retry.
      createPortalSession: async ({ stripeCustomerId, locale }) =>
        urlOf(await call((s) => s.billingPortal.sessions.create({ customer: stripeCustomerId, locale, return_url: returnUrl(locale) }))),
    },

    reader: {
      retrieveEvent: async (id) => eventSnapshot(await call((s) => s.events.retrieve(id))),
      retrieveSubscription: async (id) => subscriptionSnapshot(await call((s) => s.subscriptions.retrieve(id))),
    },

    accounts: {
      async cancelSubscription(id, idempotencyKey) {
        try {
          await cancelNow(id, idempotencyKey);
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      },
      async deleteCustomer(id, idempotencyKey) {
        try {
          await call((s) => s.customers.del(id, {}, { idempotencyKey }));
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      },
    },

    admin: {
      listCharges: async (customer) => (await call((s) => s.charges.list({ customer, limit: 50 }))).data.map(chargeOf),
      async retrieveCharge(id) {
        try {
          return chargeOf(await call((s) => s.charges.retrieve(id)));
        } catch (error) {
          if (isMissing(error)) return null;
          throw error;
        }
      },
      async createRefund({ chargeId, amount, idempotencyKey }) {
        try {
          const r = await call((s) => s.refunds.create({ charge: chargeId, ...(amount === undefined ? {} : { amount }) }, { idempotencyKey }));
          return { id: r.id, amount: r.amount, currency: r.currency };
        } catch (error) {
          if (error instanceof StripeInvalidRequestError && (error.code === 'charge_already_refunded' || error.param === 'amount')) return null;
          throw error;
        }
      },
      async cancelSubscription({ stripeSubscriptionId: id, atPeriodEnd, idempotencyKey }) {
        const sub = atPeriodEnd
          ? await call((s) => s.subscriptions.update(id, { cancel_at_period_end: true }, { idempotencyKey }))
          : await cancelNow(id, idempotencyKey);
        return { status: sub.status, cancelAtPeriodEnd: sub.cancel_at_period_end, currentPeriodEnd: periodEnd(sub) };
      },
    },

    verifyWebhook(rawBody, signature) {
      if (!config.webhookSecret) throw problems.billingUnavailable({ detail: 'STRIPE_WEBHOOK_SECRET is not set' });
      try {
        return eventSnapshot(Stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret));
      } catch (error) {
        if (error instanceof StripeSignatureVerificationError) return null;
        throw error;
      }
    },
  };
}
