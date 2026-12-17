import { MAX_READS, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { verdictGrade } from '../domain/grading.js';
import { finalizeAttempt } from '../repo/exams-repo.js';
import type { GradeVerdict, SymbolicGrader } from './grader.js';

export const SYMBOLIC_QUEUE = 'exams_symbolic';
/** ADR-0032: at most 20 grader calls at a time, and a visibility timeout of 6 x the 5 s grader timeout. */
const BATCH = 20;
const VISIBILITY_SEC = 30;
/** Stop starting batches after this long, so a run ends before the next 30 s schedule and runs do not overlap. */
const BUDGET_MS = 20_000;
const system = { kind: 'system' } as const;

export type SymbolicOutcome = 'graded' | 'undetermined' | 'stale' | 'dead-lettered' | 'failed';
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

interface PendingItem {
  answer: unknown;
  answer_key: unknown;
  symbolic_form: string | null;
  tolerance: string | null;
  units: string | null;
}

/**
 * The `exams-symbolic` job (ADR-0032, README §5.3): grades queued symbolic exam items and deferred exercise checks
 * through the SymPy grader. The grader is called outside any transaction; the grade, `exam.graded` (through
 * finalizeAttempt) and the archive commit together. The write is conditional on the item still being pending, so a
 * redelivery changes nothing. A failure leaves the message for a retry after the visibility timeout;
 * `exams.read_events` dead-letters it after five reads. While the grader's breaker is open nothing is read.
 */
export async function drainSymbolic(deps: SymbolicDrainDeps): Promise<SymbolicDrainResult> {
  const now = deps.now ?? Date.now;
  const stopAt = now() + BUDGET_MS;
  const result: SymbolicDrainResult = { read: 0, graded: 0, undetermined: 0, stale: 0, 'dead-lettered': 0, failed: 0 };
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
  const key = item.symbolic_form ?? item.answer_key;
  const verdict: GradeVerdict =
    typeof item.answer === 'string' && (typeof key === 'string' || typeof key === 'number')
      ? await deps.grader.grade(
          { answer: item.answer, answerKey: key, tolerance: item.tolerance === null ? null : Number(item.tolerance), units: item.units },
          correlationId,
        )
      : { verdict: 'UNDETERMINED', reason: 'NOT_COMPARABLE' };
  return deps.db.run(system, async (tx) => {
    const written = await writeGrade(tx, m, verdict);
    if (written && m.kind === 'exam') await finalizeAttempt(tx, m.userId, m.attemptId, { correlationId });
    await archive(tx, msgId);
    if (!written) return 'stale';
    return verdict.verdict === 'UNDETERMINED' ? 'undetermined' : 'graded';
  });
}

async function pendingItem(tx: Sql, m: SymbolicMessage): Promise<PendingItem | undefined> {
  const sql =
    m.kind === 'exam'
      ? `select i.answer, q.answer_key, q.symbolic_form, q.tolerance::text as tolerance, q.units
           from exams.attempt_items i join exams.question_bank q on q.question_id = i.question_id
          where i.attempt_id = $1 and i.user_id = $2 and i.question_id = $3 and i.status = 'PENDING_SYMBOLIC'`
      : `select x.answer, q.answer_key, q.symbolic_form, q.tolerance::text as tolerance, q.units
           from exams.exercise_attempts x join exams.question_bank q on q.question_id = x.exercise_id
          where x.attempt_id = $1 and x.user_id = $2 and x.exercise_id = $3 and x.status = 'GRADING_DEFERRED'`;
  const { rows } = await tx.query<PendingItem>(
    `${sql} and not exists (select 1 from exams.tombstones t where t.user_id = $2)`,
    [m.attemptId, m.userId, m.questionId],
  );
  return rows[0];
}

/** Writes the grade only while the item is still pending: false when another run got there first. */
async function writeGrade(tx: Sql, m: SymbolicMessage, v: GradeVerdict): Promise<boolean> {
  const graded = v.verdict !== 'UNDETERMINED';
  const grade = verdictGrade(v.verdict === 'CORRECT', v.reason);
  const values = [m.attemptId, m.userId, m.questionId, graded ? 'GRADED' : 'UNDETERMINED', graded ? grade.score : null, graded ? JSON.stringify(grade.feedback) : null];
  const { rows } =
    m.kind === 'exam'
      ? await tx.query(
          `update exams.attempt_items set status = $4, score = $5, feedback = $6::jsonb, graded_at = case when $4 = 'GRADED' then now() end
            where attempt_id = $1 and user_id = $2 and question_id = $3 and status = 'PENDING_SYMBOLIC' returning 1`,
          values,
        )
      : await tx.query(
          `update exams.exercise_attempts set status = $4, score = $5, feedback = $6::jsonb, correct = $7,
                  graded_at = case when $4 = 'GRADED' then now() end
            where attempt_id = $1 and user_id = $2 and exercise_id = $3 and status = 'GRADING_DEFERRED' returning 1`,
          [...values, graded ? grade.correct : null],
        );
  return rows.length > 0;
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
