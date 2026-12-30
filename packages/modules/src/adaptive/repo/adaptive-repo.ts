import type { Difficulty } from '@qmath/contracts/events/difficulty';
import type { Sql } from '@qmath/events';
import type { PastAnswers } from '../domain/learner.js';

export interface RecommendationRow {
  recommendation_id: string;
  item_type: string;
  item_id: string;
  reason_code: string;
  topic_id: string | null;
}

export interface MasteryRow {
  topic_id: string;
  mastery: string | number;
  misses: number;
}

/** Active recommendations, best first: not dismissed and not snoozed. */
export async function recommendations(tx: Sql, userId: string, limit: number): Promise<RecommendationRow[]> {
  const { rows } = await tx.query<RecommendationRow>(
    `select recommendation_id, item_type, item_id, reason_code, topic_id from adaptive.recommendations
      where user_id = $1 and dismissed_at is null and (snoozed_until is null or snoozed_until <= now())
      order by rank, recommendation_id limit $2`,
    [userId, limit],
  );
  return rows;
}

/** The items of the student's snoozed recommendations: put off, not dismissed for good, and not due again yet. */
export async function snoozedItems(tx: Sql, userId: string): Promise<string[]> {
  const { rows } = await tx.query<{ item_id: string }>(
    'select item_id from adaptive.recommendations where user_id = $1 and dismissed_at is null and snoozed_until > now()',
    [userId],
  );
  return rows.map((r) => r.item_id);
}

/** The course of each item that is still published; `topic_items` is readable to the system actor only. */
export async function itemCourses(tx: Sql, itemIds: string[]): Promise<Map<string, string>> {
  const { rows } = await tx.query<{ item_id: string; course_id: string }>(
    'select item_id, course_id from adaptive.topic_items where item_id = any($1) and unpublished_at is null',
    [itemIds],
  );
  return new Map(rows.map((r) => [r.item_id, r.course_id]));
}

/**
 * The dates the student practised each topic. A topic last practised before these rows existed has none: its last practice
 * counts as failed, so it comes back the next day.
 */
export async function practiceDays(tx: Sql, userId: string): Promise<{ topic_id: string; day: string; failed: boolean }[]> {
  const { rows } = await tx.query<{ topic_id: string; day: string; failed: boolean }>(
    `select topic_id, day::text, failed from adaptive.practice_days where user_id = $1
     union all
     select topic_id, (source_event_at at time zone 'Europe/Stockholm')::date::text, true from adaptive.mastery m
      where user_id = $1 and attempts > 0 and not exists (select 1 from adaptive.practice_days p where p.user_id = m.user_id and p.topic_id = m.topic_id)
      order by topic_id`,
    [userId],
  );
  return rows;
}

/**
 * For each topic with a published exercise: a course and its 10 newest exercises there. `topic_items` is readable to the
 * system actor only.
 * shortcut: a topic whose 10 newest exercises are all offline with their lesson is not shown, although an older one may be
 * open; send more once a topic has that many and content takes more than 50 IDs.
 */
export async function topicExercises(tx: Sql, topicIds: string[]): Promise<Map<string, { courseId: string; exerciseIds: string[] }>> {
  const { rows } = await tx.query<{ topic_id: string; course_id: string; exercise_ids: string[] }>(
    `select distinct on (t) t as topic_id, i.course_id, (array_agg(i.item_id order by i.item_id desc))[1:10] as exercise_ids
       from unnest($1::text[]) t
       join adaptive.topic_items i on i.topic_ids @> array[t] and i.item_type = 'exercise' and i.unpublished_at is null
      group by t, i.course_id order by t, i.course_id`,
    [topicIds],
  );
  return new Map(rows.map((r) => [r.topic_id, { courseId: r.course_id, exerciseIds: r.exercise_ids }]));
}

/** Snoozes for `snoozeDays`, or dismisses for good without one. False when the caller has no such recommendation. */
export async function dismiss(tx: Sql, userId: string, recommendationId: string, snoozeDays: number | undefined): Promise<boolean> {
  const { rows } = await tx.query(
    `update adaptive.recommendations
        set dismissed_at = case when $3::int is null then coalesce(dismissed_at, now()) else dismissed_at end,
            snoozed_until = case when $3::int is null then snoozed_until else now() + make_interval(days => $3::int) end
      where user_id = $1 and recommendation_id = $2 returning 1`,
    [userId, recommendationId, snoozeDays ?? null],
  );
  return rows.length > 0;
}

export async function mastery(tx: Sql, userId: string, courseId: string | undefined): Promise<MasteryRow[]> {
  const { rows } = await tx.query<MasteryRow>(
    `select topic_id, mastery, misses from adaptive.mastery where user_id = $1 and ($2::text is null or course_id = $2)
      order by topic_id`,
    [userId, courseId ?? null],
  );
  return rows;
}

export async function habitsLast30(tx: Sql, userId: string): Promise<{ sessions: number; active_seconds: number }[]> {
  const { rows } = await tx.query<{ sessions: number; active_seconds: number }>(
    `select sessions, active_seconds from adaptive.habits
      where user_id = $1 and day > (now() at time zone 'Europe/Stockholm')::date - 30`,
    [userId],
  );
  return rows;
}

export async function dashboardSummary(
  tx: Sql,
  userId: string,
): Promise<{ summary: unknown; current_streak: number; longest_streak: number } | undefined> {
  const { rows } = await tx.query<{ summary: unknown; current_streak: number; longest_streak: number }>(
    'select summary, current_streak, longest_streak from adaptive.dashboard_summary where user_id = $1',
    [userId],
  );
  return rows[0];
}

const EXAMS_SHOWN = 10;
const TOPICS_SHOWN = 3;

export async function examResults(
  tx: Sql,
  userId: string,
): Promise<{ results: { day: string; score: string; max_score: string; passed: boolean }[]; lost: { topic_id: string; lost: string }[] }> {
  const { rows: results } = await tx.query<{ attempt_id: string; day: string; score: string; max_score: string; passed: boolean }>(
    `select attempt_id, to_char(graded_at at time zone 'Europe/Stockholm', 'YYYY-MM-DD') as day, score, max_score, passed
       from adaptive.exam_summaries where user_id = $1 and final order by graded_at desc, attempt_id desc limit $2`,
    [userId, EXAMS_SHOWN],
  );
  if (results.length === 0) return { results, lost: [] };
  const { rows: lost } = await tx.query<{ topic_id: string; lost: string }>(
    `select t->>'topicId' as topic_id, sum((t->>'max')::numeric - (t->>'score')::numeric) as lost
       from adaptive.exam_summaries s, jsonb_array_elements(coalesce(s.per_topic, '[]'::jsonb)) t
      where s.user_id = $1 and s.attempt_id = any($2)
      group by 1 having sum((t->>'max')::numeric - (t->>'score')::numeric) > 0
      order by lost desc, topic_id limit $3`,
    [userId, results.map((r) => r.attempt_id), TOPICS_SHOWN],
  );
  return { results, lost };
}

/**
 * The exercises the student has attempted, right or wrong (ADR-0055). One needs a repeat when the last wrong answer is newer
 * than the last right one, or from the same date in Stockholm, as the student had just read the solution.
 */
export async function attemptedExercises(tx: Sql, userId: string): Promise<Map<string, PastAnswers>> {
  const { rows } = await tx.query<{ exercise_id: string; needs_repeat: boolean; last_at: Date | null }>(
    `select exercise_id, greatest(last_wrong_at, last_right_at) as last_at,
            last_wrong_at is not null and (last_right_at is null
              or (last_wrong_at at time zone 'Europe/Stockholm')::date >= (last_right_at at time zone 'Europe/Stockholm')::date) as needs_repeat
       from adaptive.attempted_exercises where user_id = $1`,
    [userId],
  );
  return new Map(rows.map((r) => [r.exercise_id, { needsRepeat: r.needs_repeat, lastAt: r.last_at }]));
}

/** Every published exercise of the course, or of one topic in it, with its topics: the candidate pool for a practice set. */
export async function courseExercises(tx: Sql, courseId: string, topicId: string | undefined): Promise<{ item_id: string; topic_ids: string[]; difficulty: Difficulty | null }[]> {
  const { rows } = await tx.query<{ item_id: string; topic_ids: string[]; difficulty: Difficulty | null }>(
    `select item_id, topic_ids, difficulty from adaptive.topic_items where course_id = $1 and item_type = 'exercise' and unpublished_at is null
        and ($2::text is null or $2 = any(topic_ids))`,
    [courseId, topicId ?? null],
  );
  return rows;
}

/** The level of each exercise and whether it is published; unpublished ones too. `topic_items` is readable to the system actor only. */
export async function exerciseStates(tx: Sql, exerciseIds: string[]): Promise<Map<string, { difficulty: Difficulty | null; published: boolean }>> {
  const { rows } = await tx.query<{ item_id: string; difficulty: Difficulty | null; published: boolean }>(
    'select item_id, difficulty, unpublished_at is null as published from adaptive.topic_items where item_id = any($1)',
    [exerciseIds],
  );
  return new Map(rows.map((r) => [r.item_id, { difficulty: r.difficulty, published: r.published }]));
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from adaptive.topic_items limit 1');
}
