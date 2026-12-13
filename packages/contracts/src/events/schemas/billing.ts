import { z } from 'zod';
import { defineEvents } from '../define.js';
import { code, count, opaqueId, timestamp, userId } from '../primitives.js';

export const billingEvents = defineEvents({
  'subscription.changed': {
    sources: ['billing'],
    data: z.strictObject({
      userId,
      subscriptionId: opaqueId,
      previousTier: z.enum(['free', 'premium']),
      tier: z.enum(['free', 'premium']),
      status: z.enum(['active', 'trialing', 'past_due', 'canceled', 'incomplete']),
      currentPeriodEnd: timestamp,
      cancelAtPeriodEnd: z.boolean(),
      changeReason: code,
      stripeEventId: opaqueId,
      // Stripe `event.created`, Unix seconds. Consumers ignore events older than the stored value.
      // For changeReason `complimentary` (a grant in billing's own table), stripeEventId is the grant ID and this is the grant change time.
      stripeEventCreated: count,
    }),
  },
  'payment.failed': {
    sources: ['billing'],
    data: z.strictObject({
      userId,
      invoiceId: opaqueId,
      attemptCount: count,
      // Null once Stripe schedules no further retry.
      nextAttemptAt: timestamp.nullable(),
    }),
  },
  'refund.issued': {
    sources: ['billing'],
    data: z.strictObject({
      userId,
      refundId: opaqueId,
      amountMinor: count,
      currency: z.string().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code'),
      initiatedBy: opaqueId,
    }),
  },
});
