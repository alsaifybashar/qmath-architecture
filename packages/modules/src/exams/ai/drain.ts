import { MAX_READS, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { answerKey } from './artifacts.js';
import type { ExamArtifacts } from './artifacts.js';
import { emitAiGradingRequested } from './grading.js';

export const AI_REQUEST_QUEUE = 'exams_ai_requests';
const BATCH = 10;
/** Several 2 s Storage writes per message, run in parallel, fit well inside this. */
const VISIBILITY_SEC = 60;
/** Stop starting batches after this long, so a run ends before the next 30 s schedule and runs do not overlap. */
const BUDGET_MS = 20_000;
const system = { kind: 'system' } as const;

export type AiRequestOutcome = 'requested' | 'stale' | 'dead-lettered' | 'failed';
export type AiRequestDrainResult = Record<AiRequestOutcome, number> & { read: number };

export interface AiRequestDrainDeps {
  db: ModuleDb;
  artifacts: ExamArtifacts;
  /** One entry per message: IDs and outcomes only. */
  log?: (entry: { msgId: string; outcome: AiRequestOutcome; errorName?: string }) => void;
  now?: () => number;
}

const ID = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const messageSchema = z.object({
  attemptId: ID,
  userId: ID,
  kind: z.enum(['exam', 'exercise']),
  correlationId: z.string().min(1).max(64).optional(),
  /** The exam items to request; without it, every item still waiting for AI. Each item is requested once. */
  questionIds: z.array(ID).min(1).max(200).optional(),
  /** ADR-0047: the code check found the final answer wrong (only for a single item). */
  symbolicFinalCorrect: z.literal(false).optional(),
});
type AiRequestMessage = z.infer<typeof messageSchema>;

interface WaitingItem {
  question_id: string;
  question_version: number;
  max_score: string;
  answer: unknown;
}

/** Queues AI grading in the submit transaction; the `exams-ai-requests` job does the Storage work later. */
export async function enqueueAiGrading(tx: Sql, message: AiRequestMessage): Promise<void> {
  await tx.query(`select pgmq.send('${AI_REQUEST_QUEUE}', $1::jsonb)`, [JSON.stringify(message)]);
}

/**
 * The `exams-ai-requests` job (README §5.4): submits and exercise attempts commit only to Postgres, so they work while
 * Storage is down. For each queued attempt this writes the answers still waiting for AI to
 * `exam-artifacts/{userId}/{attemptId}/{questionId}.json`, outside any transaction, then emits `ai.grading.requested`
 * and archives the message in one transaction. A write overwrites the same key, so a retry after a partial write is
 * safe. A failure leaves the message for a retry after the visibility timeout; `exams.read_events` dead-letters it
 * after five reads. While the Storage breaker is open nothing is read.
 */
export async function drainAiRequests(deps: AiRequestDrainDeps): Promise<AiRequestDrainResult> {
  const now = deps.now ?? Date.now;
  const stopAt = now() + BUDGET_MS;
  const result: AiRequestDrainResult = { read: 0, requested: 0, stale: 0, 'dead-lettered': 0, failed: 0 };
  while (deps.artifacts.available()) {
    const { rows } = await deps.db.run(system, (tx) =>
      tx.query<{ msg_id: string | number; message: unknown }>(
        'select msg_id, message from exams.read_events($1, $2, $3, $4)',
        [BATCH, VISIBILITY_SEC, MAX_READS, AI_REQUEST_QUEUE],
      ),
    );
    result.read += rows.length;
    for (const outcome of await Promise.all(rows.map((row) => processMessage(deps, String(row.msg_id), row.message)))) result[outcome] += 1;
    if (rows.length < BATCH || now() >= stopAt) break;
  }
  return result;
}

async function processMessage(deps: AiRequestDrainDeps, msgId: string, raw: unknown): Promise<AiRequestOutcome> {
  const parsed = messageSchema.safeParse(raw);
  let outcome: AiRequestOutcome;
  let errorName: string | undefined;
  try {
    outcome = parsed.success ? await requestOne(deps, msgId, parsed.data) : await deps.db.run(system, (tx) => deadLetter(tx, msgId, raw));
  } catch (error) {
    outcome = 'failed';
    errorName = error instanceof Error ? error.name : 'Error';
  }
  deps.log?.({ msgId, outcome, ...(errorName === undefined ? {} : { errorName }) });
  return outcome;
}

async function requestOne(deps: AiRequestDrainDeps, msgId: string, m: AiRequestMessage): Promise<AiRequestOutcome> {
  const items = await deps.db.run(system, (tx) => waitingItems(tx, m, false));
  if (items.length === 0) return settleStale(deps, msgId, m);
  await Promise.all(items.map((i) => deps.artifacts.put(answerKey(m.userId, m.attemptId, i.question_id), JSON.stringify(i.answer))));
  const requested = await deps.db.run(system, async (tx) => {
    // Locked re-read: an erasure in flight finishes first, and then nothing is left to request.
    const still = await waitingItems(tx, m, true);
    if (still.length === 0) return false;
    await emitAiGradingRequested(tx, {
      kind: m.kind, attemptId: m.attemptId, userId: m.userId,
      items: still.map((i) => ({
        questionId: i.question_id, questionVersion: i.question_version, maxScore: Number(i.max_score),
        ...(m.symbolicFinalCorrect === undefined ? {} : { symbolicFinalCorrect: m.symbolicFinalCorrect }),
      })),
    }, m.correlationId ?? ulid());
    await archive(tx, msgId);
    return true;
  });
  return requested ? 'requested' : settleStale(deps, msgId, m);
}

/**
 * Nothing waits: the grader already answered, or the student was erased. For an erased student a write of this job may
 * have landed after the erasure listed the files, so the prefix is erased again before the message goes.
 */
async function settleStale(deps: AiRequestDrainDeps, msgId: string, m: AiRequestMessage): Promise<AiRequestOutcome> {
  const { rows } = await deps.db.run(system, (tx) => tx.query('select 1 from exams.tombstones where user_id = $1', [m.userId]));
  if (rows.length > 0) await deps.artifacts.erase(m.userId);
  await deps.db.run(system, (tx) => archive(tx, msgId));
  return 'stale';
}

async function waitingItems(tx: Sql, m: AiRequestMessage, lock: boolean): Promise<WaitingItem[]> {
  const sql =
    m.kind === 'exam'
      ? `select question_id, question_version, max_score::text as max_score, answer from exams.attempt_items x
          where attempt_id = $1 and user_id = $2 and status = 'GRADING_AI' and ($3::text[] is null or question_id = any($3))`
      : `select q.question_id, x.question_version, x.max_score::text as max_score, x.answer
           from exams.exercise_attempts x join exams.question_bank q on q.item_id = x.exercise_id
          where x.attempt_id = $1 and x.user_id = $2 and x.status = 'GRADING_AI'`;
  const { rows } = await tx.query<WaitingItem>(
    `${sql} and not exists (select 1 from exams.tombstones t where t.user_id = x.user_id) order by question_id${lock ? ' for update of x' : ''}`,
    m.kind === 'exam' ? [m.attemptId, m.userId, m.questionIds ?? null] : [m.attemptId, m.userId],
  );
  return rows;
}

const archive = (tx: Sql, msgId: string) => tx.query('select pgmq.archive($1, $2::bigint)', [AI_REQUEST_QUEUE, msgId]);

async function deadLetter(tx: Sql, msgId: string, message: unknown): Promise<AiRequestOutcome> {
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [
    `${AI_REQUEST_QUEUE}_dlq`,
    JSON.stringify(message ?? null),
    JSON.stringify({ 'dlq-reason': 'invalid-message' }),
  ]);
  await archive(tx, msgId);
  return 'dead-lettered';
}
