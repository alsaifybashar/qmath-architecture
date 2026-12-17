import type { Sql } from '@qmath/events';
import { gradeItem } from '../domain/exam.js';
import { iso, maxScoreOf } from '../domain/grading.js';
import type { ExamArtifacts } from '../ai/artifacts.js';
import { requestAiGrading } from '../ai/grading.js';
import * as repo from '../repo/exams-repo.js';

/**
 * Submits an ACTIVE attempt: auto items graded in process, symbolic items queued (ADR-0032), AI items stored and sent
 * to the AI grader. Manual, lazy and auto submit all run this, so the conditional ACTIVE -> SUBMITTED update decides
 * the race. Undefined when not ACTIVE.
 */
export async function submitAttempt(
  tx: Sql, artifacts: ExamArtifacts, userId: string, attemptId: string, reason: 'manual' | 'timeout', correlationId: string, at: number) {
  const submittedAt = iso(new Date(at));
  const closed = await repo.closeExam(tx, userId, attemptId, submittedAt);
  if (!closed) return undefined;
  const items = await repo.itemsToGrade(tx, userId, attemptId);
  const grades = items.map((item) => ({ questionId: item.question_id, ...gradeItem(item, item.answer) }));
  await repo.saveGrades(tx, userId, attemptId, grades);
  const pending = (status: string) => grades.filter((g) => g.status === status);
  for (const g of pending('PENDING_SYMBOLIC')) await repo.enqueueSymbolic(tx, { attemptId, userId, questionId: g.questionId, kind: 'exam', correlationId });
  const ai = items.filter((_, n) => grades[n]?.status === 'GRADING_AI');
  await requestAiGrading(tx, artifacts, {
    kind: 'exam', attemptId, userId,
    items: ai.map((i) => ({ questionId: i.question_id, questionVersion: i.question_version, maxScore: maxScoreOf(i), answer: i.answer })),
  }, correlationId);
  await repo.emit(tx, 'exam.submitted', {
    userId, attemptId, reason, submittedAt,
    durationSec: Math.max(0, Math.round((at - new Date(closed.created_at).getTime()) / 1000)),
    pendingAiItems: pending('GRADING_AI').length,
    pendingSymbolicItems: pending('PENDING_SYMBOLIC').length,
  }, correlationId);
  const summary = await repo.finalizeAttempt(tx, userId, attemptId, { correlationId });
  return { attemptId, gradingStatus: summary?.gradingStatus ?? 'COMPLETE', items: grades.map(({ questionId, status }) => ({ questionId, status })) };
}
