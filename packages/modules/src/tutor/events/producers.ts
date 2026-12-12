import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'tutor' as const;

type TutorDetailType = Extract<
  DetailType,
  | 'tutor.question.answered'
  | 'tutor.feedback.given'
  | 'ai.grading.completed'
  | 'ai.quota.exceeded'
  | 'ai.spend.threshold.crossed'
  | 'ai.circuit.changed'
  | 'ai.cap.changed'
  | 'gdpr.erasure.completed'
  | 'gdpr.export.part.ready'
>;

/**
 * Writes the event to `tutor.outbox` on `tx`. `tx` must be the transaction of the state change that the event
 * reports (ADR-0010): the event is published exactly when that change commits.
 */
function emit<K extends TutorDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

export const emitQuestionAnswered = (tx: Sql, data: EventData<'tutor.question.answered'>, ctx: EnvelopeContext) =>
  emit(tx, 'tutor.question.answered', data, ctx);

export const emitFeedbackGiven = (tx: Sql, data: EventData<'tutor.feedback.given'>, ctx: EnvelopeContext) =>
  emit(tx, 'tutor.feedback.given', data, ctx);

export const emitGradingCompleted = (tx: Sql, data: EventData<'ai.grading.completed'>, ctx: EnvelopeContext) =>
  emit(tx, 'ai.grading.completed', data, ctx);

export const emitQuotaExceeded = (tx: Sql, data: EventData<'ai.quota.exceeded'>, ctx: EnvelopeContext) =>
  emit(tx, 'ai.quota.exceeded', data, ctx);

export const emitSpendThresholdCrossed = (tx: Sql, data: EventData<'ai.spend.threshold.crossed'>, ctx: EnvelopeContext) =>
  emit(tx, 'ai.spend.threshold.crossed', data, ctx);

export const emitCircuitChanged = (tx: Sql, data: EventData<'ai.circuit.changed'>, ctx: EnvelopeContext) =>
  emit(tx, 'ai.circuit.changed', data, ctx);

export const emitCapChanged = (tx: Sql, data: EventData<'ai.cap.changed'>, ctx: EnvelopeContext) =>
  emit(tx, 'ai.cap.changed', data, ctx);

/** `module` is always `tutor`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
