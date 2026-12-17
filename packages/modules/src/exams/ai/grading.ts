import type { EventData } from '@qmath/contracts/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { emitExams } from '../events/producers.js';
import { finalizeAttempt } from '../repo/exams-repo.js';
import { answerKey } from './artifacts.js';
import type { ExamArtifacts } from './artifacts.js';

/** Items per `ai.grading.requested`: about 250 bytes each keeps the detail under its 8 KB limit (events.md §1). */
export const ITEMS_PER_REQUEST = 25;

export interface AiItem {
  questionId: string;
  questionVersion: number;
  maxScore: number;
  answer: unknown;
}

/**
 * Sends AI-graded answers to the tutor's grader (README §5.4): each answer goes to `exam-artifacts` under the student's
 * prefix, then `ai.grading.requested` goes to the outbox in the caller's transaction. A failed write throws before any
 * event, so the caller's transaction rolls back. The tier comes from exams' own entitlement copy, never `qm:tier`.
 */
export async function requestAiGrading(
  tx: Sql,
  artifacts: ExamArtifacts,
  r: { kind: 'exam' | 'exercise'; attemptId: string; userId: string; items: readonly AiItem[] },
  correlationId: string,
): Promise<void> {
  if (r.items.length === 0) return;
  await Promise.all(r.items.map((i) => artifacts.put(answerKey(r.userId, r.attemptId, i.questionId), JSON.stringify(i.answer))));
  const { rows } = await tx.query<{ tier: 'free' | 'premium' }>(
    `select case when tier = 'premium' and status in ('active', 'trialing', 'past_due') then 'premium' else 'free' end as tier
       from exams.entitlements where user_id = $1`,
    [r.userId],
  );
  for (let n = 0; n < r.items.length; n += ITEMS_PER_REQUEST) {
    await emitExams(tx, 'ai.grading.requested', {
      requestId: ulid(),
      kind: r.kind,
      attemptId: r.attemptId,
      userId: r.userId,
      tier: rows[0]?.tier ?? 'free',
      items: r.items.slice(n, n + ITEMS_PER_REQUEST).map((i) => ({
        questionId: i.questionId,
        answerS3Key: answerKey(r.userId, r.attemptId, i.questionId),
        gradingPackKey: `grading-packs/${i.questionId}/${i.questionVersion}.json`,
        maxScore: i.maxScore,
      })),
    }, { correlationId });
  }
}

const OWNER = (table: string) =>
  `select user_id from exams.${table} x where attempt_id = $1 and not exists (select 1 from exams.tombstones t where t.user_id = x.user_id)`;

/**
 * The `ai.grading.completed` handler. The event carries no userId, so the owner comes from the attempt; an erased or
 * tombstoned student's result is dropped. Only items still waiting for AI are written (GRADING_AI, or PENDING_AI for
 * an exam item), so a duplicate, a late PENDING_AI or a result after a human decision changes nothing. AI scores stay
 * provisional (ADR-0036). An exam is then finalised, which writes exam.graded in this transaction (ADR-0010).
 */
export async function applyAiGrading(tx: Sql, d: EventData<'ai.grading.completed'>, ctx: EnvelopeContext): Promise<void> {
  const examUser = (await tx.query<{ user_id: string }>(OWNER('attempts'), [d.attemptId])).rows[0]?.user_id;
  if (examUser !== undefined) {
    if (await gradeExamItems(tx, examUser, d)) await finalizeAttempt(tx, examUser, d.attemptId, ctx);
    return;
  }
  const exerciseUser = (await tx.query<{ user_id: string }>(OWNER('exercise_attempts'), [d.attemptId])).rows[0]?.user_id;
  if (exerciseUser !== undefined) await gradeExercise(tx, exerciseUser, d);
}

// shortcut: the calibration gate is not tracked yet, so every AI score is provisional whatever the event says (ADR-0036).
async function gradeExamItems(tx: Sql, userId: string, d: EventData<'ai.grading.completed'>): Promise<boolean> {
  if (d.status === 'COMPLETED' || d.status === 'NEEDS_REVIEW') {
    // The event has no per-item review flag, so a NEEDS_REVIEW result sends every item of the request to review.
    const { rows } = await tx.query(
      `update exams.attempt_items i set status = $3, score = least(g.score, i.max_score), provisional = true,
              graded_at = case when $3 = 'GRADED' then now() end
         from unnest($4::text[], $5::numeric[]) g(question_id, score)
        where i.user_id = $1 and i.attempt_id = $2 and i.question_id = g.question_id and i.status in ('GRADING_AI', 'PENDING_AI')
        returning 1`,
      [userId, d.attemptId, d.status === 'COMPLETED' ? 'GRADED' : 'NEEDS_REVIEW', d.items.map((i) => i.questionId), d.items.map((i) => i.score)],
    );
    return rows.length > 0;
  }
  // PENDING_AI: parked behind the spend cap, still to be graded. QUOTA_EXCEEDED or FAILED: no AI grade will come, so
  // the items go to the human review queue as UNDETERMINED (ADR-0036).
  // shortcut: these results list no items, so they apply to every waiting AI item of the attempt; exact only while an exam has at most ITEMS_PER_REQUEST AI items.
  const [to, from] = d.status === 'PENDING_AI' ? ['PENDING_AI', ['GRADING_AI']] : ['UNDETERMINED', ['GRADING_AI', 'PENDING_AI']];
  const { rows } = await tx.query(
    `update exams.attempt_items set status = $3 where user_id = $1 and attempt_id = $2 and status = any($4::text[]) returning 1`,
    [userId, d.attemptId, to, from],
  );
  return rows.length > 0;
}

/**
 * An exercise attempt has one item and no review queue, and its API status has no NEEDS_REVIEW or PENDING_AI: a parked
 * request stays GRADING_AI, and a result that needs review or will not come is UNDETERMINED.
 */
async function gradeExercise(tx: Sql, userId: string, d: EventData<'ai.grading.completed'>): Promise<void> {
  if (d.status === 'PENDING_AI') return;
  const item = d.status === 'COMPLETED' ? d.items[0] : undefined;
  await tx.query(
    `update exams.exercise_attempts set status = $3,
            score = case when $3 = 'GRADED' then least($5::numeric, max_score) end,
            correct = case when $3 = 'GRADED' then $5::numeric >= max_score end,
            provisional = case when $3 = 'GRADED' then true end, graded_at = case when $3 = 'GRADED' then now() end
      where attempt_id = $1 and user_id = $2 and status = 'GRADING_AI' and ($4::text is null or exercise_id = $4)`,
    [d.attemptId, userId, item ? 'GRADED' : 'UNDETERMINED', item?.questionId ?? null, item?.score ?? null],
  );
}
