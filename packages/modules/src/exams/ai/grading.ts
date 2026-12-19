import type { EventData } from '@qmath/contracts/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { z } from 'zod';
import { emitExams } from '../events/producers.js';
import { EXERCISE_OF, emitExerciseAttempted, finalizeAttempt } from '../repo/exams-repo.js';
import { answerKey } from './artifacts.js';
import type { ExamArtifacts } from './artifacts.js';

/** Items per `ai.grading.requested`: about 250 bytes each keeps the detail under its 8 KB limit (events.md §1). */
export const ITEMS_PER_REQUEST = 25;

export interface AiItem {
  questionId: string;
  questionVersion: number;
  maxScore: number;
  symbolicFinalCorrect?: boolean;
}

/**
 * Writes `ai.grading.requested` for answers already stored in `exam-artifacts` (README §5.4), in the caller's
 * transaction. The tier comes from exams' own entitlement copy, never `qm:tier`. An exam item keeps the request ID,
 * so a result that lists no items reaches only that request's items.
 */
export async function emitAiGradingRequested(
  tx: Sql,
  r: { kind: 'exam' | 'exercise'; attemptId: string; userId: string; items: readonly AiItem[] },
  correlationId: string,
): Promise<void> {
  const { rows } = await tx.query<{ tier: 'free' | 'premium' }>(
    `select case when tier = 'premium' and status in ('active', 'trialing', 'past_due') then 'premium' else 'free' end as tier
       from exams.entitlements where user_id = $1`,
    [r.userId],
  );
  for (let n = 0; n < r.items.length; n += ITEMS_PER_REQUEST) {
    const requestId = ulid();
    const items = r.items.slice(n, n + ITEMS_PER_REQUEST);
    if (r.kind === 'exam') {
      await tx.query('update exams.attempt_items set ai_request_id = $3 where attempt_id = $1 and user_id = $2 and question_id = any($4)', [
        r.attemptId, r.userId, requestId, items.map((i) => i.questionId),
      ]);
    }
    await emitExams(tx, 'ai.grading.requested', {
      requestId,
      kind: r.kind,
      attemptId: r.attemptId,
      userId: r.userId,
      tier: rows[0]?.tier ?? 'free',
      items: items.map((i) => ({
        questionId: i.questionId,
        answerS3Key: answerKey(r.userId, r.attemptId, i.questionId),
        gradingPackKey: `grading-packs/${i.questionId}/${i.questionVersion}.json`,
        maxScore: i.maxScore,
        ...(i.symbolicFinalCorrect === undefined ? {} : { symbolicFinalCorrect: i.symbolicFinalCorrect }),
      })),
    }, { correlationId });
  }
}

const OWNER = (table: string) =>
  `select user_id from exams.${table} x where attempt_id = $1 and not exists (select 1 from exams.tombstones t where t.user_id = x.user_id)`;

/** ADR-0047: only these come after the retry window; the items are then NOT_GRADED. */
const GAVE_UP = new Set(['QUOTA_EXCEEDED', 'FAILED']);

type Completed = EventData<'ai.grading.completed'>;

/**
 * The `ai.grading.completed` handler (ADR-0047). The event carries no userId, so the owner comes from the attempt; an
 * erased or tombstoned student's result is dropped. A grade is final and counts at once: the items become GRADED with
 * the step feedback copied from the grader's feedback file. PENDING_AI keeps them waiting, and a final QUOTA_EXCEEDED
 * or FAILED makes them NOT_GRADED. Only items still waiting for AI are written, so a duplicate or a late result changes
 * nothing. An exam is then finalised, which writes exam.graded in this transaction (ADR-0010).
 */
export async function applyAiGrading(tx: Sql, d: Completed, ctx: EnvelopeContext, artifacts: ExamArtifacts): Promise<void> {
  const examUser = (await tx.query<{ user_id: string }>(OWNER('attempts'), [d.attemptId])).rows[0]?.user_id;
  if (examUser !== undefined) {
    if (await gradeExamItems(tx, examUser, d, artifacts)) await finalizeAttempt(tx, examUser, d.attemptId, ctx);
    return;
  }
  const exerciseUser = (await tx.query<{ user_id: string }>(OWNER('exercise_attempts'), [d.attemptId])).rows[0]?.user_id;
  if (exerciseUser !== undefined) await gradeExercise(tx, exerciseUser, d, artifacts, ctx);
}

// Any other status carries the grade: a NEEDS_REVIEW from a grader not yet updated is final too (ADR-0047).
const isGrade = (d: Completed) => d.status !== 'PENDING_AI' && !GAVE_UP.has(d.status);

async function gradeExamItems(tx: Sql, userId: string, d: Completed, artifacts: ExamArtifacts): Promise<boolean> {
  if (isGrade(d)) {
    const feedback = await Promise.all(d.items.map((i) => readFeedback(artifacts, userId, d.attemptId, i.feedbackS3Key)));
    const { rows } = await tx.query(
      `update exams.attempt_items i set status = 'GRADED', score = least(g.score, i.max_score), ai_feedback = g.feedback, graded_at = now()
         from unnest($3::text[], $4::numeric[], $5::jsonb[]) g(question_id, score, feedback)
        where i.user_id = $1 and i.attempt_id = $2 and i.question_id = g.question_id and i.status in ('GRADING_AI', 'PENDING_AI')
        returning 1`,
      [userId, d.attemptId, d.items.map((i) => i.questionId), d.items.map((i) => i.score), feedback],
    );
    return rows.length > 0;
  }
  const [to, from] = d.status === 'PENDING_AI' ? ['PENDING_AI', ['GRADING_AI']] : ['NOT_GRADED', ['GRADING_AI', 'PENDING_AI']];
  const { rows } = await tx.query(
    `update exams.attempt_items set status = $3 where user_id = $1 and attempt_id = $2 and ai_request_id = $5 and status = any($4::text[])
     returning 1`,
    [userId, d.attemptId, to, from, d.requestId],
  );
  return rows.length > 0;
}

/** An exercise attempt has one item. Its API status has no PENDING_AI: a parked request stays GRADING_AI. */
async function gradeExercise(tx: Sql, userId: string, d: Completed, artifacts: ExamArtifacts, ctx: EnvelopeContext): Promise<void> {
  if (d.status === 'PENDING_AI') return;
  if (!isGrade(d)) {
    await tx.query(`update exams.exercise_attempts set status = 'NOT_GRADED' where attempt_id = $1 and user_id = $2 and status = 'GRADING_AI'`, [
      d.attemptId, userId,
    ]);
    return;
  }
  const item = d.items[0];
  if (item === undefined) return;
  const feedback = await readFeedback(artifacts, userId, d.attemptId, item.feedbackS3Key);
  const { rows } = await tx.query(
    `update exams.exercise_attempts set status = 'GRADED', score = least($4::numeric, max_score), correct = $4::numeric >= max_score,
            ai_feedback = $5::jsonb, graded_at = now()
      where attempt_id = $1 and user_id = $2 and exercise_id in (${EXERCISE_OF}) and status = 'GRADING_AI' returning 1`,
    [d.attemptId, userId, item.questionId, item.score, feedback],
  );
  if (rows.length > 0) await emitExerciseAttempted(tx, d.attemptId, 'ai', ctx);
}

const feedbackFile = z.object({
  feedback: z.string().max(2_000),
  steps: z
    .array(
      z.object({
        step: z.string().max(500),
        comment: z.string().max(1_000).optional(),
        correct: z.boolean().optional(),
        awarded: z.number().nonnegative().optional(),
        maxScore: z.number().nonnegative().optional(),
      }),
    )
    .max(20),
});

/**
 * The grader's feedback file as exams' own `ai_feedback` JSON (ADR-0047), read by this consumer, never in a student
 * request. Only a key inside the student's own attempt prefix is read. A Storage failure throws, so the event is
 * retried; a file that does not parse leaves the grade without feedback.
 */
async function readFeedback(artifacts: ExamArtifacts, userId: string, attemptId: string, key: string): Promise<string | null> {
  if (!key.startsWith(`${userId}/${attemptId}/`) || key.includes('..')) return null;
  const body = await artifacts.get(key);
  let parsed: ReturnType<typeof feedbackFile.safeParse>;
  try {
    parsed = feedbackFile.safeParse(JSON.parse(body));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  return JSON.stringify({
    feedback: parsed.data.feedback,
    // shortcut: the grader's file has no per-step points yet, so a step shows 1 of 1 when correct; read `awarded` and `maxScore` once it writes them.
    steps: parsed.data.steps.map((s) => ({
      step: s.step,
      awarded: s.awarded ?? (s.correct ? 1 : 0),
      maxScore: s.maxScore ?? 1,
      ...(s.comment === undefined ? {} : { comment: s.comment }),
    })),
  });
}

