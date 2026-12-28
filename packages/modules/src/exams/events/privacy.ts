import type { PrivacyParticipant } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = (rows: { n: number }[]) => rows[0]?.n ?? 0;

/**
 * Exams' GDPR participation (events.md §6): attempts with their items, exercise attempts, the entitlement copy and
 * stored idempotent responses. The AI step feedback (`ai_feedback`) is erased with its rows but left out of the export
 * (ADR-0047, an accepted Art. 15 risk). Of the question an attempt keeps, only the text the student saw is exported,
 * never the key or the solution, which a stored response of an exercise attempt has too. `erase` leaves the outbox and tombstone to `eraseEventTraces`, and
 * the `exam-artifacts/{userId}/` files to the user.deleted handler.
 */
export const examsPrivacy: PrivacyParticipant = {
  module: 'exams',

  async export(tx, userId) {
    const q = (sql: string) => tx.query(sql, [userId]).then((r) => r.rows);
    return {
      module: 'exams',
      attempts: await q(
        `select attempt_id, template_id, mode, status, deadline, submitted_at, grading_status, score, max_score, passed, graded_at, created_at
           from exams.attempts where user_id = $1 order by attempt_id`,
      ),
      attemptItems: await q(
        `select attempt_id, question_id, position, params -> 'stem' as question, answer, answered_at, status, score, max_score, feedback, graded_at
           from exams.attempt_items where user_id = $1 order by attempt_id, position`,
      ),
      exerciseAttempts: await q(
        `select attempt_id, exercise_id, params -> 'stem' as question, answer, status, correct, score, max_score, feedback, duration_sec, hints_used, graded_at, created_at
           from exams.exercise_attempts where user_id = $1 order by attempt_id`,
      ),
      entitlement: (await q('select tier, status, current_period_end, updated_at from exams.entitlements where user_id = $1'))[0] ?? null,
      idempotencyKeys: await q(
        `select scoped_key, status, result #- '{body,solution}' as result, expires_at, created_at
           from exams.idempotency_keys where user_id = $1 order by scoped_key`,
      ),
    };
  },

  async erase(tx, userId) {
    const gone = async (table: string) =>
      count((await tx.query<{ n: number }>(`with gone as (delete from exams.${table} where user_id = $1 returning 1) select count(*)::int as n from gone`, [userId])).rows);
    // Attempt items cascade from attempts; count them first so the receipt is complete.
    const items = count((await tx.query<{ n: number }>('select count(*)::int as n from exams.attempt_items where user_id = $1', [userId])).rows);
    return {
      deletedCounts: {
        attempts: await gone('attempts'),
        attempt_items: items,
        exercise_attempts: await gone('exercise_attempts'),
        entitlements: await gone('entitlements'),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'exams', userId),
        // Waiting symbolic-grading and AI-request messages carry the userId (shortcut: the DLQs and archives need a grant first, EXM-06b).
        ai_request_queue: count(
          (await tx.query<{ n: number }>(
            `with gone as (delete from pgmq.q_exams_ai_requests where message ->> 'userId' = $1 returning 1) select count(*)::int as n from gone`,
            [userId],
          )).rows,
        ),
        symbolic_queue: count(
          (await tx.query<{ n: number }>(
            `with gone as (delete from pgmq.q_exams_symbolic where message ->> 'userId' = $1 returning 1) select count(*)::int as n from gone`,
            [userId],
          )).rows,
        ),
      },
    };
  },
};
