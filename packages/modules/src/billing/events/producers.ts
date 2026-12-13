import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'billing' as const;

type BillingDetailType = Extract<
  DetailType,
  'subscription.changed' | 'payment.failed' | 'refund.issued' | 'gdpr.erasure.completed' | 'gdpr.export.part.ready'
>;

/**
 * Writes the event to `billing.outbox` on `tx`. `tx` must be the transaction of the state change that the event
 * reports (ADR-0010): the event is published exactly when that change commits.
 */
function emit<K extends BillingDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

export const emitSubscriptionChanged = (tx: Sql, data: EventData<'subscription.changed'>, ctx: EnvelopeContext) =>
  emit(tx, 'subscription.changed', data, ctx);

export const emitPaymentFailed = (tx: Sql, data: EventData<'payment.failed'>, ctx: EnvelopeContext) =>
  emit(tx, 'payment.failed', data, ctx);

export const emitRefundIssued = (tx: Sql, data: EventData<'refund.issued'>, ctx: EnvelopeContext) =>
  emit(tx, 'refund.issued', data, ctx);

/** `module` is always `billing`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
