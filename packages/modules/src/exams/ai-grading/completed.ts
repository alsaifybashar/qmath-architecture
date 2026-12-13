import type { ConsumedEvent, HandlerContext } from '@qmath/events';
import { finalizeAttempt } from '../repo/exams-repo.js';

/**
 * Writes the tutor's AI grades back (ADR-0036, events.md §4) and re-finalizes the attempt in the same transaction.
 * COMPLETED: each returned item is GRADED with its (possibly provisional) score; an item the tutor left out goes to
 * review. NEEDS_REVIEW and FAILED: the items wait for a human grader, never 0 points. QUOTA_EXCEEDED and PENDING_AI:
 * the items wait as PENDING_AI. Only items of this request still waiting for AI are touched, so a duplicate, a late
 * replay or an event for an erased user (rows gone) changes nothing.
 */
export async function applyAiGradingCompleted(event: ConsumedEvent<'ai.grading.completed'>, { tx }: HandlerContext): Promise<void> {
  const d = event.data;
  const { rows } = await tx.query<{ user_id: string; question_id: string; max_score: string | null; status: string }>(
    `select user_id, question_id, max_score, status from exams.attempt_items
      where ai_request_id = $1 and attempt_id = $2 and status in ('GRADING_AI', 'PENDING_AI') for update`,
    [d.requestId, d.attemptId],
  );
  const first = rows[0];
  if (first === undefined) return;
  const results = new Map(d.items.map((i) => [i.questionId, i]));
  let changed = false;
  for (const row of rows) {
    const result = results.get(row.question_id);
    const status = d.status === 'COMPLETED' ? (result ? 'GRADED' : 'NEEDS_REVIEW')
      : d.status === 'QUOTA_EXCEEDED' || d.status === 'PENDING_AI' ? 'PENDING_AI'
      : 'NEEDS_REVIEW';
    changed ||= status !== row.status;
    const score = status === 'GRADED' && result ? Math.min(result.score, Number(row.max_score ?? result.score)) : null;
    await tx.query(
      `update exams.attempt_items set status = $3, score = $4, provisional = $5, ai_feedback_key = coalesce($6, ai_feedback_key),
              graded_at = case when $3 = 'GRADED' then now() end
        where attempt_id = $1 and question_id = $2`,
      [d.attemptId, row.question_id, status, score, status === 'GRADED' ? (result?.provisional ?? true) : null, result?.feedbackS3Key ?? null],
    );
  }
  // A repeated quota result leaves every item PENDING_AI: no new exam.graded for an unchanged attempt.
  if (changed) await finalizeAttempt(tx, first.user_id, d.attemptId, { correlationId: event.meta.correlationId, causationId: event.meta.eventId });
}
