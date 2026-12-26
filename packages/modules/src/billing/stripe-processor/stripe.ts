import { z } from 'zod';

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const stripeId = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{1,250}$`));

const eventSchema = z.object({
  id: stripeId('evt'),
  type: z.string().min(1).max(100),
  created: z.int().positive(),
  subscriptionId: stripeId('sub').nullable(),
  checkout: z.object({ clientReferenceId: ulid.nullable(), customerId: stripeId('cus').nullable() }).nullable(),
  // Set by the adapter on invoice events; Unix seconds. Optional until the adapter maps it.
  invoice: z
    .object({
      id: stripeId('in'),
      customerId: stripeId('cus'),
      status: z.enum(['draft', 'open', 'paid', 'void', 'uncollectible']),
      amountMinor: z.int().nonnegative(),
      currency: z.string().regex(/^[a-z]{3}$/),
      created: z.int().positive(),
      attemptCount: z.int().nonnegative(),
      nextAttemptAt: z.int().positive().nullable(),
    })
    .nullable()
    .optional(),
});

const subscriptionSchema = z.object({
  id: stripeId('sub'),
  customerId: stripeId('cus'),
  status: z.string().min(1).max(40),
  priceId: stripeId('price').nullable(),
  currentPeriodEnd: z.int().positive(),
  cancelAtPeriodEnd: z.boolean(),
  created: z.int().positive(),
});

/** The fields of a Stripe event the processor uses, flattened by the adapter so it is free of Stripe API versions. */
export type StripeEventSnapshot = z.infer<typeof eventSchema>;
export type StripeInvoiceSnapshot = NonNullable<StripeEventSnapshot['invoice']>;
/** A subscription as Stripe holds it now; `currentPeriodEnd` and `created` are Unix seconds. */
export type StripeSubscriptionSnapshot = z.infer<typeof subscriptionSchema>;

/**
 * Read access to Stripe for the processor. Implementations use 3 s x 2 attempts behind a breaker (README §5.10,
 * ADR-0032) and throw on failure; the message is then retried from the queue.
 */
export interface StripeReader {
  retrieveEvent(stripeEventId: string): Promise<StripeEventSnapshot>;
  retrieveSubscription(stripeSubscriptionId: string): Promise<StripeSubscriptionSnapshot>;
}

/** The adapter is a trust boundary: ID shapes must match the billing table checks before anything is written. */
export const parseEvent = (value: unknown): StripeEventSnapshot => eventSchema.parse(value);
export const parseSubscription = (value: unknown): StripeSubscriptionSnapshot => subscriptionSchema.parse(value);
export const parseMessage = (value: unknown) => z.object({ stripeEventId: stripeId('evt') }).safeParse(value);
