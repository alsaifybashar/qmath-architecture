import type { ModuleDb } from '../../db.js';
import { rebuildSummary, refreshRecommendations } from './recommendations.js';
import { stockholmDate } from './review.js';
import { linksOrNone, type ReadTopicLinks } from './topic-links.js';

/** Students per run. The job reruns through the night; the stalest summaries go first, so each run picks up the rest. */
export const RECONCILE_BATCH = 500;

export interface ReconcileResult {
  due: number;
  rebuilt: number;
  failed: number;
}

export interface ReconcileOptions {
  topicLinks: ReadTopicLinks;
  now?: number;
  limit?: number;
  /** `userId` is undefined when the topic links could not be read; the students are then ranked without them. */
  onError?: (userId: string | undefined, error: unknown) => void;
}

const system = { kind: 'system' } as const;

/**
 * The nightly reconciliation (README §5.6): rebuilds the dashboard summary and the recommendations of every student
 * with a learner model not yet rebuilt today. Each student runs in their own transaction, so one failure cannot block
 * the rest; a failed student stays stale and is retried on the next run. Tombstoned students are skipped.
 */
export async function reconcileDashboards(
  db: ModuleDb,
  options: ReconcileOptions,
): Promise<ReconcileResult> {
  const now = options.now ?? Date.now();
  const today = stockholmDate(now);
  const due = await db.run(system, async (tx) =>
    (await tx.query<{ user_id: string }>(
      `select m.user_id from (select distinct user_id from adaptive.mastery) m
         left join adaptive.dashboard_summary d using (user_id)
        where coalesce(d.summary ->> 'rebuiltOn', '') < $1
          and not exists (select 1 from adaptive.tombstones t where t.user_id = m.user_id)
        order by d.summary ->> 'rebuiltOn' nulls first, m.user_id limit $2`,
      [today, options.limit ?? RECONCILE_BATCH],
    )).rows.map((r) => r.user_id),
  );
  if (due.length === 0) return { due: 0, rebuilt: 0, failed: 0 };
  const links = await linksOrNone(options.topicLinks, (error) => options.onError?.(undefined, error));
  const result: ReconcileResult = { due: due.length, rebuilt: 0, failed: 0 };
  for (const userId of due) {
    try {
      await db.run(system, async (tx) => {
        await rebuildSummary(tx, userId, today);
        await refreshRecommendations(tx, userId, now, links);
      });
      result.rebuilt++;
    } catch (error) {
      result.failed++;
      options.onError?.(userId, error);
    }
  }
  return result;
}
