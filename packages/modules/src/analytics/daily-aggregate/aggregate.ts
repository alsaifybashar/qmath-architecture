import type { Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';

const DAY_MS = 86_400_000;
/** Yesterday and the day before, so a night whose run failed is rebuilt by the next run. */
export const DEFAULT_DAYS = 2;
/** A day is rebuilt from events_raw, so it must still be inside the 30-day raw retention (README §5.5). */
const MAX_AGE_DAYS = 25;

/** Only facts of users who still have a pseudonym and no tombstone: an erased user's raw rows are never re-curated. */
const facts = (join = '') => `from analytics.events_raw e
  join analytics.pseudonyms p on p.pseudo_id = e.pseudo_id ${join}
 where e.category = 'learning' and e.created_at >= $2::timestamptz and e.created_at < $3::timestamptz
   and not exists (select 1 from analytics.tombstones t where t.user_id = p.user_id)`;

// A non-number can never fail the cast, so one bad fact cannot block its day on every run.
const num = (key: string) => `case when jsonb_typeof(e.props->'${key}') = 'number' then (e.props->>'${key}')::numeric end`;

const ACTIVITY = `insert into analytics.daily_activity
    (pseudo_id, day, tenant_id, lessons_completed, exercises_attempted, exams_graded, tutor_questions, active_seconds)
  select e.pseudo_id, $1::date, min(e.tenant_id),
         count(*) filter (where e.name = 'lesson.completed'),
         count(*) filter (where e.name = 'exercise.attempted'),
         count(*) filter (where e.name = 'exam.graded' and e.props->>'final' = 'true'),
         count(*) filter (where e.name = 'tutor.question.answered'),
         least(coalesce(sum(least(greatest(coalesce(${num('timeSpentSec')}, ${num('durationSec')}, 0), 0), 86400))
           filter (where e.name in ('lesson.completed', 'exercise.attempted', 'exam.submitted')), 0), 86400)::integer
  ${facts()}
  group by e.pseudo_id`;

// tutor_topics.topic_id is a ULID column, so topic IDs of another shape are skipped rather than failing the day.
const TUTOR_TOPICS = `insert into analytics.tutor_topics (pseudo_id, day, topic_id, tenant_id, questions)
  select e.pseudo_id, $1::date, topic.id, min(e.tenant_id), count(*)
  ${facts(`cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(e.props->'topicIds') = 'array' then e.props->'topicIds' else '[]'::jsonb end) topic(id)`)}
   and e.name = 'tutor.question.answered' and topic.id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'
  group by e.pseudo_id, topic.id`;

/** Anonymous totals, only for cells with at least 10 learners (k-anonymity, README §5.5). */
const AGGREGATES = `insert into analytics.daily_aggregates (day, metric, dimension, value, subjects)
  select $1::date, m.metric, '', sum(m.v), count(*) filter (where m.v > 0)
    from analytics.daily_activity d
   cross join lateral (values ('active_learners', 1), ('lessons_completed', d.lessons_completed),
     ('exercises_attempted', d.exercises_attempted), ('exams_graded', d.exams_graded),
     ('tutor_questions', d.tutor_questions), ('active_seconds', d.active_seconds)) m(metric, v)
   where d.day = $1::date
   group by m.metric
  having count(*) filter (where m.v > 0) >= 10`;

export interface DayResult {
  day: string;
  learners: number;
  topics: number;
  aggregates: number;
}

export interface AggregateResult {
  done: DayResult[];
  failed: string[];
}

/**
 * Rebuilds one UTC day (by server `created_at`, so a client timestamp cannot move a fact into another day) of the curated
 * tables and the k >= 10 aggregates. Delete-then-insert in one transaction, so a rerun gives the same rows.
 */
export async function aggregateDay(tx: Sql, day: string): Promise<DayResult> {
  const start = new Date(`${day}T00:00:00Z`);
  const bounds = [day, start.toISOString(), new Date(start.getTime() + DAY_MS).toISOString()];
  for (const table of ['daily_aggregates', 'tutor_topics', 'daily_activity']) {
    await tx.query(`delete from analytics.${table} where day = $1::date`, [day]);
  }
  const learners = (await tx.query(`${ACTIVITY} returning 1`, bounds)).rows.length;
  const topics = (await tx.query(`${TUTOR_TOPICS} returning 1`, bounds)).rows.length;
  const aggregates = (await tx.query(`${AGGREGATES} returning 1`, [day])).rows.length;
  return { day, learners, topics, aggregates };
}

/**
 * The nightly `analytics-daily-aggregate` job (README §5.5). Each day runs in its own transaction as the system actor,
 * so one failing day leaves the others built; it is rebuilt on the next run while it is within `days`.
 */
export async function dailyAggregate(
  db: ModuleDb,
  options: { now?: number; days?: number; onError?: (day: string, error: unknown) => void } = {},
): Promise<AggregateResult> {
  const today = Math.floor((options.now ?? Date.now()) / DAY_MS) * DAY_MS;
  const count = Math.min(Math.max(Math.trunc(options.days ?? DEFAULT_DAYS), 1), MAX_AGE_DAYS);
  const result: AggregateResult = { done: [], failed: [] };
  for (let i = count; i >= 1; i--) {
    const day = new Date(today - i * DAY_MS).toISOString().slice(0, 10);
    try {
      result.done.push(await db.run({ kind: 'system' }, (tx) => aggregateDay(tx, day)));
    } catch (error) {
      result.failed.push(day);
      options.onError?.(day, error);
    }
  }
  return result;
}
