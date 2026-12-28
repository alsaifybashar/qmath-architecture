import type { Difficulty } from '@qmath/contracts/events/difficulty';
import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { progressOf } from '../domain/learner.js';
import { attemptedExercises, practiceDays } from '../repo/adaptive-repo.js';
import { appendProgress, rankRecommendations } from './ranking.js';
import { reviewDates, stockholmDate } from './review.js';
import type { TopicLinks } from './topic-links.js';

/** `recommendation.updated` data: the new top recommendation. */
export type TopRecommendation = EventData<'recommendation.updated'>;

/**
 * Re-ranks the student's recommendations. A recommendation that stays keeps its ID, so a dismiss still finds it;
 * dismissed and snoozed ones are left alone and their items are not offered again. Returns the top recommendation when
 * it changed (for `recommendation.updated`), else undefined.
 */
export async function refreshRecommendations(tx: Sql, userId: string, now: number, links: TopicLinks): Promise<TopRecommendation | undefined> {
  // The nightly job and the consumer may refresh one student at once; without rows to lock both would insert.
  await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`adaptive.recommendations:${userId}`]);
  const { rows: mastery } = await tx.query<{ topic_id: string; course_id: string; mastery: string | number; misses: number }>(
    'select topic_id, course_id, mastery, misses from adaptive.mastery where user_id = $1',
    [userId],
  );
  const reviewOn = reviewDates(await practiceDays(tx, userId), new Map(mastery.map((m) => [m.topic_id, Number(m.mastery)])));
  const courses = [...new Set(mastery.map((m) => m.course_id))];
  const { rows: items } = await tx.query<{ item_id: string; topic_ids: string[]; difficulty: Difficulty | null }>(
    `select item_id, topic_ids, difficulty from adaptive.topic_items
      where course_id = any($1::text[]) and item_type = 'exercise' and unpublished_at is null`,
    [courses],
  );
  const { rows: existing } = await tx.query<{ recommendation_id: string; item_id: string; reason_code: string; hidden: boolean }>(
    `select recommendation_id, item_id, reason_code, (dismissed_at is not null or coalesce(snoozed_until > $2::timestamptz, false)) as hidden
       from adaptive.recommendations where user_id = $1 order by rank, recommendation_id for update`,
    [userId, new Date(now).toISOString()],
  );
  const active = existing.filter((r) => !r.hidden);
  const desired = rankRecommendations(
    mastery.map((m) => ({ topicId: m.topic_id, mastery: Number(m.mastery), misses: m.misses, reviewOn: reviewOn.get(m.topic_id) })),
    items.map((i) => ({ itemId: i.item_id, topicIds: i.topic_ids, difficulty: i.difficulty })),
    new Set(existing.filter((r) => r.hidden).map((r) => r.item_id)),
    await attemptedExercises(tx, userId),
    stockholmDate(now),
    links,
  ).map((r) => ({ ...r, recommendationId: active.find((a) => a.item_id === r.itemId)?.recommendation_id ?? ulid(now) }));

  const kept = new Set(desired.map((r) => r.recommendationId));
  const stale = active.filter((a) => !kept.has(a.recommendation_id)).map((a) => a.recommendation_id);
  if (stale.length > 0) {
    await tx.query('delete from adaptive.recommendations where user_id = $1 and recommendation_id = any($2::text[])', [userId, stale]);
  }
  if (desired.length > 0) {
    await tx.query(
      `insert into adaptive.recommendations as r (recommendation_id, user_id, item_type, item_id, reason_code, rank, topic_id)
       select id, $1, t, i, c, k, tp from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[]) as u(id, t, i, c, k, tp)
       on conflict (recommendation_id) do update set item_type = excluded.item_type, reason_code = excluded.reason_code, rank = excluded.rank,
         topic_id = excluded.topic_id`,
      [
        userId,
        desired.map((r) => r.recommendationId),
        desired.map((r) => r.itemType),
        desired.map((r) => r.itemId),
        desired.map((r) => r.reasonCode),
        desired.map((_, rank) => rank),
        desired.map((r) => r.topicId),
      ],
    );
  }
  const top = desired[0];
  const before = active[0];
  if (!top || (before && before.item_id === top.itemId && before.reason_code === top.reasonCode)) return undefined;
  return { userId, recommendationId: top.recommendationId, nextItem: { type: top.itemType, id: top.itemId }, reasonCode: top.reasonCode };
}

/** Today's (Europe/Stockholm) point of the progress series: the mean mastery over every topic the student has met. */
export async function rebuildSummary(tx: Sql, userId: string, today: string): Promise<void> {
  const { rows } = await tx.query<{ mean: string | number | null; summary: unknown }>(
    `select (select avg(mastery) from adaptive.mastery where user_id = $1) as mean,
            (select summary from adaptive.dashboard_summary where user_id = $1) as summary`,
    [userId],
  );
  const mean = rows[0]?.mean;
  const progress = mean === null || mean === undefined ? progressOf(rows[0]?.summary) : appendProgress(progressOf(rows[0]?.summary), today, Number(mean));
  await tx.query(
    `insert into adaptive.dashboard_summary as d (user_id, summary) values ($1, $2::jsonb)
     on conflict (user_id) do update set summary = d.summary || excluded.summary`,
    [userId, JSON.stringify({ progress, rebuiltOn: today })],
  );
}
