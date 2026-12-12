import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'content' as const;

type ContentDetailType = Extract<DetailType, 'content.published' | 'content.unpublished' | 'lesson.completed' | 'gdpr.erasure.completed' | 'gdpr.export.part.ready'>;

/**
 * Writes the event to `content.outbox` on `tx`. `tx` must be the transaction of the state change that the event
 * reports (ADR-0010): the event is published exactly when that change commits.
 */
function emit<K extends ContentDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

export const emitContentPublished = (tx: Sql, data: EventData<'content.published'>, ctx: EnvelopeContext) =>
  emit(tx, 'content.published', data, ctx);

export const emitContentUnpublished = (tx: Sql, data: EventData<'content.unpublished'>, ctx: EnvelopeContext) =>
  emit(tx, 'content.unpublished', data, ctx);

export const emitLessonCompleted = (tx: Sql, data: EventData<'lesson.completed'>, ctx: EnvelopeContext) =>
  emit(tx, 'lesson.completed', data, ctx);

/** `module` is always `content`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
