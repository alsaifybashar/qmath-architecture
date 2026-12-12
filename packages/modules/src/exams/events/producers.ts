import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'exams' as const;

type ExamsDetailType = Extract<
  DetailType,
  'exercise.attempted' | 'exam.started' | 'exam.submitted' | 'ai.grading.requested' | 'exam.graded' | 'gdpr.erasure.completed' | 'gdpr.export.part.ready'
>;

/**
 * Writes the event to `exams.outbox` on `tx`. `tx` must be the transaction of the state change that the event reports
 * (ADR-0010): `exam.graded` in particular is critical and must commit with the grade.
 */
export function emitExams<K extends ExamsDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

/** `module` is always `exams`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emitExams(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emitExams(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
