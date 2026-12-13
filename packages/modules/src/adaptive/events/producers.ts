import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'adaptive' as const;

type AdaptiveDetailType = Extract<DetailType, 'profile.mastery.updated' | 'recommendation.updated' | 'gdpr.erasure.completed' | 'gdpr.export.part.ready'>;

/** Writes the event to `adaptive.outbox` on `tx`, the transaction of the state change it reports (ADR-0010). */
function emit<K extends AdaptiveDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

export const emitMasteryUpdated = (tx: Sql, data: EventData<'profile.mastery.updated'>, ctx: EnvelopeContext) =>
  emit(tx, 'profile.mastery.updated', data, ctx);

export const emitRecommendationUpdated = (tx: Sql, data: EventData<'recommendation.updated'>, ctx: EnvelopeContext) =>
  emit(tx, 'recommendation.updated', data, ctx);

/** `module` is always `adaptive`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
