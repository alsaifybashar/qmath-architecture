import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import type { ExamArtifacts } from '../ai/artifacts.js';
import { GRACE_MS } from '../domain/exam.js';
import { submitAttempt } from './submit.js';

/** Attempts submitted per run; the job runs every minute, so a backlog drains over the next runs. */
export const SWEEP_BATCH = 500;

export interface SweepResult {
  due: number;
  submitted: number;
  /** Already submitted by the student or a concurrent sweep between the scan and the update. */
  skipped: number;
  failed: number;
}

const system = { kind: 'system' } as const;

/**
 * The `exam-autosubmit` job (README §5.3, §7): submits every ACTIVE attempt past `deadline + 15 s`, each in its own
 * transaction so one bad attempt cannot block the rest. The attempt closes at deadline + grace, like a lazy submit.
 */
export async function autosubmitSweep(
  db: ModuleDb,
  artifacts: ExamArtifacts,
  options: { now?: number; limit?: number; onError?: (attemptId: string, error: unknown) => void } = {},
): Promise<SweepResult> {
  const now = options.now ?? Date.now();
  const correlationId = ulid(now);
  // shortcut: failures stay ACTIVE at the head of the deadline order; if SWEEP_BATCH of them pile up they starve newer ones. Page past them if that is ever seen.
  const due = await db.run(system, async (tx) =>
    (await tx.query<{ attempt_id: string; user_id: string; deadline: string | Date }>(
      `select attempt_id, user_id, deadline from exams.attempts where status = 'ACTIVE' and deadline < $1 order by deadline limit $2`,
      [new Date(now - GRACE_MS).toISOString(), options.limit ?? SWEEP_BATCH],
    )).rows,
  );
  const result: SweepResult = { due: due.length, submitted: 0, skipped: 0, failed: 0 };
  for (const a of due) {
    try {
      const closedAt = new Date(a.deadline).getTime() + GRACE_MS;
      const done = await db.run(system, (tx) => submitAttempt(tx, artifacts, a.user_id, a.attempt_id, 'timeout', correlationId, closedAt));
      if (done) result.submitted++;
      else result.skipped++;
    } catch (error) {
      result.failed++;
      options.onError?.(a.attempt_id, error);
    }
  }
  return result;
}
