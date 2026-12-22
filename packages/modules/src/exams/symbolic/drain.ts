import { MAX_READS, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { enqueueAiGrading } from '../ai/drain.js';
import { gradeRequestOf, settleVerdict } from '../domain/grading.js';
import type { Checked, Question } from '../domain/grading.js';
import { EXERCISE_OF, emitExerciseAttempted, finalizeAttempt } from '../repo/exams-repo.js';
import type { GradeVerdict, SymbolicGrader } from './grader.js';

export const SYMBOLIC_QUEUE = 'exams_symbolic';
/** ADR-0032: at most 20 grader calls at a time, and a visibility timeout of 6 x the 5 s grader timeout. */
const BATCH = 20;
const VISIBILITY_SEC = 30;
/** Stop starting batches after this long, so a run ends before the next 30 s schedule and runs do not overlap. */
const BUDGET_MS = 20_000;
const system = { kind: 'system' } as const;

export type SymbolicOutcome = 'graded' | 'undetermined' | 'ai' | 'stale' | 'dead-lettered' | 'failed';
export type SymbolicDrainResult = Record<SymbolicOutcome, number> & { read: number };

export interface SymbolicDrainDeps {
  db: ModuleDb;
  grader: SymbolicGrader;
  /** One entry per message: IDs and outcomes only. */
  log?: (entry: { msgId: string; outcome: SymbolicOutcome; errorName?: string }) => void;
  now?: () => number;
}

const ID = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const messageSchema = z.object({
  attemptId: ID,
  userId: ID,
  questionId: ID,
  kind: z.enum(['exam', 'exercise']),
  correlationId: z.string().min(1).max(64).optional(),
});
type SymbolicMessage = z.infer<typeof messageSchema>;

type PendingItem = Omit<Question, 'tolerance'> & { answer: unknown; max_score: string; tolerance: string | null };

/**
 * The `exams-symbolic` job (ADR-0032, README §5.3): grades queued symbolic exam items and deferred exercise checks
 * through the SymPy grader. The grader is called outside any transaction; the grade, `exam.graded` (through
 * finalizeAttempt) and the archive commit together. A step-by-step answer whose final answer is not correct moves on to
 * AI grading (ADR-0047). The write is conditional on the item still being pending, so a
 * redelivery changes nothing. A failure leaves the message for a retry after the visibility timeout;
 * `exams.read_events` dead-letters it after five reads. While the grader's breaker is open nothing is read.
 */
export async function drainSymbolic(deps: SymbolicDrainDeps): Promise<SymbolicDrainResult> {
  const now = deps.now ?? Date.now;
  const stopAt = now() + BUDGET_MS;
  const result: SymbolicDrainResult = { read: 0, graded: 0, undetermined: 0, ai: 0, stale: 0, 'dead-lettered': 0, failed: 0 };
  while (deps.grader.available()) {
    const { rows } = await deps.db.run(system, (tx) =>
      tx.query<{ msg_id: string | number; message: unknown }>(
        'select msg_id, message from exams.read_events($1, $2, $3, $4)',
        [BATCH, VISIBILITY_SEC, MAX_READS, SYMBOLIC_QUEUE],
      ),
    );
    result.read += rows.length;
    for (const outcome of await Promise.all(rows.map((row) => processMessage(deps, String(row.msg_id), row.message)))) result[outcome] += 1;
    if (rows.length < BATCH || now() >= stopAt) break;
  }
  return result;
}

async function processMessage(deps: SymbolicDrainDeps, msgId: string, raw: unknown): Promise<SymbolicOutcome> {
  const parsed = messageSchema.safeParse(raw);
  let outcome: SymbolicOutcome;
  let errorName: string | undefined;
  try {
    outcome = parsed.success ? await gradeOne(deps, msgId, parsed.data) : await deps.db.run(system, (tx) => deadLetter(tx, msgId, raw));
  } catch (error) {
    outcome = 'failed';
    errorName = error instanceof Error ? error.name : 'Error';
  }
  deps.log?.({ msgId, outcome, ...(errorName === undefined ? {} : { errorName }) });
  return outcome;
}

async function gradeOne(deps: SymbolicDrainDeps, msgId: string, m: SymbolicMessage): Promise<SymbolicOutcome> {
  const correlationId = m.correlationId ?? ulid();
  const item = await deps.db.run(system, (tx) => pendingItem(tx, m));
  if (item === undefined) {
    // Already graded, or the user was erased: nothing left to do.
    await deps.db.run(system, (tx) => archive(tx, msgId));
    return 'stale';
  }
  const question = { ...item, tolerance: item.tolerance === null ? null : Number(item.tolerance) };
  const request = gradeRequestOf(question, item.answer);
  const verdict: GradeVerdict = request ? await deps.grader.grade(request, correlationId) : { verdict: 'UNDETERMINED', reason: 'NOT_COMPARABLE' };
  const checked = settleVerdict(item.type, verdict, Number(item.max_score));
  return deps.db.run(system, async (tx) => {
    const written = await writeGrade(tx, m, checked);
    if (written && checked.status === 'AI') {
      const { symbolicFinalCorrect } = checked;
      await enqueueAiGrading(tx, {
        attemptId: m.attemptId, userId: m.userId, kind: m.kind, correlationId, questionIds: [m.questionId],
        ...(symbolicFinalCorrect === undefined ? {} : { symbolicFinalCorrect }),
      });
    }
    if (written && m.kind === 'exam') await finalizeAttempt(tx, m.userId, m.attemptId, { correlationId });
    if (written && m.kind === 'exercise' && checked.status !== 'AI') await emitExerciseAttempted(tx, m.attemptId, 'symbolic', { correlationId });
    await archive(tx, msgId);
    if (!written) return 'stale';
    return checked.status === 'AI' ? 'ai' : checked.status === 'UNDETERMINED' ? 'undetermined' : 'graded';
  });
}

const KEY = 'q.type, q.answer_key as "answerKey", q.tolerance::text as tolerance, q.units, q.symbolic_form as "symbolicForm", q.rubric';

async function pendingItem(tx: Sql, m: SymbolicMessage): Promise<PendingItem | undefined> {
  const sql =
    m.kind === 'exam'
      ? `select i.answer, i.max_score::text as max_score, ${KEY}
           from exams.attempt_items i join exams.question_bank q on q.question_id = i.question_id and q.item_type = 'examQuestion'
          where i.attempt_id = $1 and i.user_id = $2 and i.question_id = $3 and i.status = 'PENDING_SYMBOLIC'`
      : `select x.answer, x.max_score::text as max_score, ${KEY}
           from exams.exercise_attempts x join exams.question_bank q on q.item_id = x.exercise_id
          where x.attempt_id = $1 and x.user_id = $2 and q.question_id = $3 and x.status = 'GRADING_DEFERRED'`;
  const { rows } = await tx.query<PendingItem>(
    `${sql} and not exists (select 1 from exams.tombstones t where t.user_id = $2)`,
    [m.attemptId, m.userId, m.questionId],
  );
  return rows[0];
}

/** Writes the outcome only while the item is still pending: false when another run got there first. */
async function writeGrade(tx: Sql, m: SymbolicMessage, c: Checked): Promise<boolean> {
  const grade = c.status === 'AI' ? undefined : c.grade;
  const status = c.status === 'AI' ? 'GRADING_AI' : c.status;
  const values = [m.attemptId, m.userId, m.questionId, status, grade?.score ?? null, grade ? JSON.stringify(grade.feedback) : null];
  const { rows } =
    m.kind === 'exam'
      ? await tx.query(
          `update exams.attempt_items set status = $4, score = $5, feedback = $6::jsonb, graded_at = case when $4 <> 'GRADING_AI' then now() end
            where attempt_id = $1 and user_id = $2 and question_id = $3 and status = 'PENDING_SYMBOLIC' returning 1`,
          values,
        )
      : await tx.query(
          `update exams.exercise_attempts set status = $4, score = $5, feedback = $6::jsonb, correct = $7,
                  graded_at = case when $4 <> 'GRADING_AI' then now() end
            where attempt_id = $1 and user_id = $2 and exercise_id in (${EXERCISE_OF}) and status = 'GRADING_DEFERRED' returning 1`,
          [...values, grade?.correct ?? null],
        );
  return rows.length > 0;
}

/**
 * Same length as ADR-0047's AI grading window (7 days): far above the drain's retry window (5 reads x 30 s visibility),
 * so a weekend grader outage plus an RB-07 re-drive loses no grade. The pg_cron condition of `exams-symbolic` repeats it.
 */
export const DEFERRED_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * F-10: a deferred exercise check whose message dead-lettered would stay GRADING_DEFERRED forever. Rows older than
 * DEFERRED_EXPIRY_MS become NOT_GRADED, only while still deferred, so a late grade wins or a late message finds the row
 * settled and archives as stale. NOT_GRADED emits no exercise.attempted. Returns the number of rows changed.
 */
export async function expireDeferredExercises(db: ModuleDb, now: number = Date.now()): Promise<number> {
  const { rows } = await db.run(system, (tx) =>
    tx.query(
      `update exams.exercise_attempts set status = 'NOT_GRADED', updated_at = now()
        where status = 'GRADING_DEFERRED' and created_at < $1 returning 1`,
      [new Date(now - DEFERRED_EXPIRY_MS).toISOString()],
    ),
  );
  return rows.length;
}

/** Attempts per run, one short transaction each; the job runs again every 30 s while more wait. */
const EXPIRE_ATTEMPTS = 50;

/**
 * The same rule for exams: symbolic items still PENDING_SYMBOLIC DEFERRED_EXPIRY_MS after the attempt was submitted
 * (when their message was queued) become NOT_GRADED, and finalizeAttempt settles the attempt in the same transaction.
 * Only still-pending items are written, so a late grade wins and a second run changes nothing. An attempt that fails
 * does not hold up the others; the error is thrown at the end so the job reports it. Returns the attempts changed.
 */
export async function expirePendingExamItems(db: ModuleDb, now: number = Date.now()): Promise<number> {
  const { rows: attempts } = await db.run(system, (tx) =>
    tx.query<{ attempt_id: string; user_id: string }>(
      `select a.attempt_id, a.user_id from exams.attempts a
        where a.status = 'SUBMITTED' and a.submitted_at < $1
          and exists (select 1 from exams.attempt_items i where i.attempt_id = a.attempt_id and i.status = 'PENDING_SYMBOLIC')
          and not exists (select 1 from exams.tombstones t where t.user_id = a.user_id)
        order by a.submitted_at limit $2`,
      [new Date(now - DEFERRED_EXPIRY_MS).toISOString(), EXPIRE_ATTEMPTS],
    ),
  );
  let expired = 0;
  const errors: unknown[] = [];
  for (const { attempt_id: attemptId, user_id: userId } of attempts) {
    try {
      const changed = await db.run(system, async (tx) => {
        const { rows } = await tx.query(
          `update exams.attempt_items set status = 'NOT_GRADED' where attempt_id = $1 and user_id = $2 and status = 'PENDING_SYMBOLIC' returning 1`,
          [attemptId, userId],
        );
        if (rows.length > 0) await finalizeAttempt(tx, userId, attemptId, { correlationId: ulid() });
        return rows.length > 0;
      });
      if (changed) expired += 1;
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
  return expired;
}

const archive = (tx: Sql, msgId: string) => tx.query('select pgmq.archive($1, $2::bigint)', [SYMBOLIC_QUEUE, msgId]);

async function deadLetter(tx: Sql, msgId: string, message: unknown): Promise<SymbolicOutcome> {
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [
    `${SYMBOLIC_QUEUE}_dlq`,
    JSON.stringify(message ?? null),
    JSON.stringify({ 'dlq-reason': 'invalid-message' }),
  ]);
  await archive(tx, msgId);
  return 'dead-lettered';
}
