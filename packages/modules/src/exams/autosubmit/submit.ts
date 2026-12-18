import type { Sql } from '@qmath/events';
import { gradeItem } from '../domain/exam.js';
import { iso } from '../domain/grading.js';
import { enqueueAiGrading } from '../ai/drain.js';
import * as repo from '../repo/exams-repo.js';

/**
 * Submits an ACTIVE attempt: auto items graded in process, symbolic items and step-by-step answers with a checkable
 * final answer queued for the SymPy grader (ADR-0032, ADR-0047), the other AI items queued for the AI grader (the job stores the answers, so a Storage outage cannot block a submit). Manual, lazy and auto submit all run this, so the conditional ACTIVE -> SUBMITTED update decides
 * the race. Undefined when not ACTIVE.
 */
export async function submitAttempt(tx: Sql, userId: string, attemptId: string, reason: 'manual' | 'timeout', correlationId: string, at: number) {
  const submittedAt = iso(new Date(at));
  const closed = await repo.closeExam(tx, userId, attemptId, submittedAt);
  if (!closed) return undefined;
  const items = await repo.itemsToGrade(tx, userId, attemptId);
  const grades = items.map((item) => ({ questionId: item.question_id, ...gradeItem(item, item.answer) }));
  await repo.saveGrades(tx, userId, attemptId, grades);
  const pending = (status: string) => grades.filter((g) => g.status === status);
  for (const g of pending('PENDING_SYMBOLIC')) await repo.enqueueSymbolic(tx, { attemptId, userId, questionId: g.questionId, kind: 'exam', correlationId });
  const ai = pending('GRADING_AI').map((g) => g.questionId);
  if (ai.length > 0) await enqueueAiGrading(tx, { attemptId, userId, kind: 'exam', correlationId, questionIds: ai });
  await repo.emit(tx, 'exam.submitted', {
    userId, attemptId, reason, submittedAt,
    durationSec: Math.max(0, Math.round((at - new Date(closed.created_at).getTime()) / 1000)),
    pendingAiItems: pending('GRADING_AI').length,
    pendingSymbolicItems: pending('PENDING_SYMBOLIC').length,
  }, correlationId);
  const summary = await repo.finalizeAttempt(tx, userId, attemptId, { correlationId });
  return { attemptId, gradingStatus: summary?.gradingStatus ?? 'COMPLETE', items: grades.map(({ questionId, status }) => ({ questionId, status })) };
}
