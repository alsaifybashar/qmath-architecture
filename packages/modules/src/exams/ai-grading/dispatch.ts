import { buildEnvelope, writeOutbox } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import type { ArtifactStore } from './storage.js';

/** Writes one object to the private `exam-artifacts` bucket, replacing any object at `key`. */
export type WriteArtifact = (key: string, body: string) => Promise<void>;

/** Items per run; the job runs every minute (exam-autosubmit), so a backlog drains over the next runs. */
export const DISPATCH_BATCH = 200;
/** Event data stays under 8 KB (events.md §1): an item with its two keys is about 240 bytes. */
const ITEMS_PER_REQUEST = 25;

export interface DispatchResult {
  requested: number;
  items: number;
  failed: number;
}

interface PendingItem {
  attempt_id: string;
  user_id: string;
  question_id: string;
  question_version: number;
  answer: unknown;
  max_score: string | number | null;
  tier: 'free' | 'premium';
}

const system = { kind: 'system' } as const;

/** `{userId}/...`, so erasure can delete `exam-artifacts/{userId}/*`. */
export const answerKey = (userId: string, attemptId: string, questionId: string) => `${userId}/${attemptId}/${questionId}.json`;
/** The key content's publisher writes for a graded item (CNT-03). */
export const gradingPackKey = (questionId: string, version: number) => `grading-packs/${questionId}/${version}.json`;

/**
 * Sends every AI-graded item of a submitted exam to the tutor (README §5.3, ADR-0036): uploads the answer to
 * `exam-artifacts`, then marks the items and writes ai.grading.requested in one transaction. Storage is outside the
 * submit transaction, so a Storage outage delays AI grading but never blocks a submit. A crash between the upload and
 * the commit leaves the item unmarked; the next run uploads the same key again and requests it once.
 */
export async function dispatchAiGrading(
  db: ModuleDb,
  store: Pick<ArtifactStore, 'put' | 'deleteUser'>,
  options: { limit?: number; now?: number; onError?: (attemptId: string, error: unknown) => void } = {},
): Promise<DispatchResult> {
  const pending = await db.run(system, async (tx) =>
    (
      await tx.query<PendingItem>(
        `select i.attempt_id, i.user_id, i.question_id, i.question_version, i.answer, i.max_score,
                case when e.tier = 'premium' and e.status in ('active', 'trialing', 'past_due') then 'premium' else 'free' end as tier
           from exams.attempt_items i
           join exams.attempts a on a.attempt_id = i.attempt_id and a.status = 'SUBMITTED'
           left join exams.entitlements e on e.user_id = i.user_id
          where i.status = 'GRADING_AI' and i.ai_request_id is null
          order by i.attempt_id, i.position limit $1`,
        [options.limit ?? DISPATCH_BATCH],
      )
    ).rows,
  );
  const byAttempt = new Map<string, PendingItem[]>();
  for (const item of pending) byAttempt.set(item.attempt_id, [...(byAttempt.get(item.attempt_id) ?? []), item]);

  const result: DispatchResult = { requested: 0, items: 0, failed: 0 };
  for (const [attemptId, items] of byAttempt) {
    try {
      for (const i of items) {
        await store.put(answerKey(i.user_id, attemptId, i.question_id), JSON.stringify({ questionId: i.question_id, answer: i.answer }));
      }
      for (let start = 0; start < items.length; start += ITEMS_PER_REQUEST) {
        const chunk = items.slice(start, start + ITEMS_PER_REQUEST);
        const first = chunk[0] as PendingItem;
        const requestId = ulid(options.now);
        const erased = await db.run(system, async (tx) => {
          // Only items still unrequested: a concurrent run that got there first owns them.
          const { rows } = await tx.query<{ question_id: string }>(
            `update exams.attempt_items set ai_request_id = $3
              where attempt_id = $1 and question_id = any($2::text[]) and status = 'GRADING_AI' and ai_request_id is null
              returning question_id`,
            [attemptId, chunk.map((i) => i.question_id), requestId],
          );
          const claimed = new Set(rows.map((r) => r.question_id));
          const sent = chunk.filter((i) => claimed.has(i.question_id));
          if (sent.length === 0) {
            const { rows: gone } = await tx.query(`select 1 from exams.tombstones where user_id = $1`, [first.user_id]);
            return gone.length > 0;
          }
          await writeOutbox(
            tx,
            'exams',
            buildEnvelope(
              'exams',
              'ai.grading.requested',
              {
                requestId,
                kind: 'exam',
                attemptId,
                userId: first.user_id,
                tier: first.tier,
                items: sent.map((i) => ({
                  questionId: i.question_id,
                  answerS3Key: answerKey(i.user_id, attemptId, i.question_id),
                  gradingPackKey: gradingPackKey(i.question_id, i.question_version),
                  maxScore: Number(i.max_score ?? 0),
                })),
              },
              { correlationId: requestId },
            ),
          );
          result.requested++;
          result.items += sent.length;
          return false;
        });
        // The user was erased between the upload and the claim: their erasure has run, so remove what this run wrote.
        if (erased) await store.deleteUser(first.user_id);
      }
    } catch (error) {
      result.failed++;
      options.onError?.(attemptId, error);
    }
  }
  return result;
}
