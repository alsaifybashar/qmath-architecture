import type { Sql } from '@qmath/events';
import type { CatalogRow, ExerciseRow, LessonRow, Locale, OutlineCourse, OutlineLessonRow } from '../domain/catalog.js';

/** The live version of each item in locale `$1`: each locale has its own published version, and unpublished items are gone. */
const LIVE = `
  from content.items i
  join content.courses c on c.id = i.course_id and c.archived_at is null
  join content.item_versions v
    on v.item_id = i.id and v.locale = $1 and v.status = 'published'
   and v.version = (case $1::text when 'sv' then i.published_version_sv else i.published_version_en end)
  where i.unpublished_at is null`;

export const PUBLISHED_LESSON = `${LIVE} and i.item_type = 'lesson'`;

const LIVE_IN_ANY_LOCALE = 'i.unpublished_at is null and (i.published_version_en is not null or i.published_version_sv is not null)';

/**
 * Topic names are not reviewed, so a course lists only topics of its live items. An item live in either language counts:
 * a student's results keep their topic when the student switches language.
 *
 * `hasExercises` follows `publishedExercisesById` for a free student. The catalogue is public, so a topic whose exercises are
 * premium looks like one without any. The CTEs are materialized so that each version is read once: inlined, 10,000
 * exercises took 9 s.
 */
export async function catalogRows(tx: Sql, locale: Locale): Promise<CatalogRow[]> {
  const { rows } = await tx.query<CatalogRow>(
    `with lessons as materialized (select i.id, i.course_id ${PUBLISHED_LESSON} and not i.premium),
     exercises as materialized (select i.course_id, i.topic_ids, v.body ->> 'lessonId' as lesson_id ${LIVE} and i.item_type = 'exercise' and not i.premium),
     exercise_topics as materialized (
       select distinct e.course_id, unnest(e.topic_ids) as topic_id from exercises e join lessons l on l.id = e.lesson_id and l.course_id = e.course_id)
     select c.id as course_id, c.slug, c.title ->> $1::text as title, bool_or(i.premium) as premium,
       (select coalesce(jsonb_agg(jsonb_build_object('topicId', t.id, 'title', t.title ->> $1::text,
            'hasExercises', exists (select 1 from exercise_topics e where e.course_id = t.course_id and e.topic_id = t.id))
            || case when t.book_sections = '[]' then '{}' else jsonb_build_object('bookSections', t.book_sections) end order by t.id), '[]')
          from content.topics t where t.course_id = c.id and exists (
            select 1 from content.items i where i.course_id = t.course_id and t.id = any(i.topic_ids) and ${LIVE_IN_ANY_LOCALE})) as topics
     ${PUBLISHED_LESSON} group by c.id, c.slug order by c.slug`,
    [locale],
  );
  return rows;
}

export async function outlineLessons(tx: Sql, courseId: string, locale: Locale): Promise<{ course: OutlineCourse | undefined; lessons: OutlineLessonRow[] }> {
  const { rows } = await tx.query<OutlineLessonRow & Omit<OutlineCourse, 'id'>>(
    `select i.id as lesson_id, i.premium, v.body, c.slug, c.title ->> $1::text as title, c.chapters ${PUBLISHED_LESSON} and c.id = $2 order by i.position, i.id`,
    [locale, courseId],
  );
  const first = rows[0];
  return { course: first ? { id: courseId, slug: first.slug, title: first.title, chapters: first.chapters } : undefined, lessons: rows };
}

export async function publishedLesson(tx: Sql, courseId: string | undefined, lessonId: string, locale: Locale): Promise<LessonRow | undefined> {
  const { rows } = await tx.query<LessonRow>(
    `select i.id as lesson_id, i.course_id, i.premium, i.topic_ids, v.version, v.body ${PUBLISHED_LESSON}
       and i.id = $2 and ($3::text is null or i.course_id = $3)`,
    [locale, lessonId, courseId ?? null],
  );
  return rows[0];
}

/** A free user sees only the free exercises of a free lesson; exercises of an archived course are gone. */
export async function publishedExercises(
  tx: Sql,
  courseId: string,
  lessonId: string,
  locale: Locale,
  includePremium: boolean,
): Promise<ExerciseRow[]> {
  const { rows } = await tx.query<ExerciseRow>(
    `select i.id as exercise_id, v.body ${LIVE}
       and i.item_type = 'exercise' and i.course_id = $2 and v.body ->> 'lessonId' = $3 and ($4 or not i.premium)
      order by i.position, i.id limit 200`,
    [locale, courseId, lessonId, includePremium],
  );
  return rows;
}

/**
 * The exercises among `ids` that the student can open, in the order of `ids`. As in the lesson's own list, a free user gets
 * only the free exercises of free lessons, and an exercise goes offline with its lesson.
 */
export async function publishedExercisesById(tx: Sql, ids: readonly string[], locale: Locale, includePremium: boolean): Promise<ExerciseRow[]> {
  const { rows } = await tx.query<ExerciseRow>(
    `with lessons as (select i.id, i.course_id ${PUBLISHED_LESSON} and ($3 or not i.premium))
     select i.id as exercise_id, v.body ${LIVE}
       and i.item_type = 'exercise' and i.id = any($2::text[]) and ($3 or not i.premium)
       and exists (select 1 from lessons l where l.id = v.body ->> 'lessonId' and l.course_id = i.course_id)
      order by array_position($2::text[], i.id)`,
    [locale, ids, includePremium],
  );
  return rows;
}

export async function entitlementOf(tx: Sql, userId: string): Promise<{ tier: string; status: string } | undefined> {
  const { rows } = await tx.query<{ tier: string; status: string }>(
    'select tier, status from content.entitlements where user_id = $1',
    [userId],
  );
  return rows[0];
}

export async function lessonForProgress(tx: Sql, lessonId: string): Promise<{ course_id: string; topic_ids: string[] } | undefined> {
  const { rows } = await tx.query<{ course_id: string; topic_ids: string[] }>(
    `select i.course_id, i.topic_ids from content.items i
      where i.id = $1 and i.item_type = 'lesson' and ${LIVE_IN_ANY_LOCALE}`,
    [lessonId],
  );
  return rows[0];
}

export interface ProgressRow {
  lesson_id: string;
  course_id: string;
  status: 'started' | 'completed';
  time_spent_sec: number;
  last_section: string | null;
  updated_at: Date | string;
  first_completed_at: Date | string | null;
  first_completion: boolean;
}

/**
 * The database decides `course_id` and `first_completed_at` (trigger `progress_guard`). `first_completion` is true only
 * for the transaction that set `first_completed_at`, so two racing first completions emit one `lesson.completed`.
 * `completed` is sticky and time spent never goes down.
 */
export async function upsertProgress(
  tx: Sql,
  input: { userId: string; tenantId: string; lessonId: string; status: string; timeSpentSec: number; lastSection: string | undefined },
): Promise<ProgressRow> {
  const { rows } = await tx.query<ProgressRow>(
    `insert into content.progress as p (user_id, lesson_id, tenant_id, status, time_spent_sec, last_section)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id, lesson_id) do update set
       status = case when p.status = 'completed' then 'completed' else excluded.status end,
       time_spent_sec = greatest(p.time_spent_sec, excluded.time_spent_sec),
       last_section = coalesce(excluded.last_section, p.last_section)
     returning lesson_id, course_id, status, time_spent_sec, last_section, updated_at, first_completed_at,
               (first_completed_at = now()) as first_completion`,
    [input.userId, input.lessonId, input.tenantId, input.status, input.timeSpentSec, input.lastSection ?? null],
  );
  const row = rows[0];
  if (!row) throw new Error('progress upsert returned no row');
  return row;
}

export async function courseProgress(
  tx: Sql,
  userId: string,
): Promise<{ course_id: string; lessons_completed: number; lessons_total: number; last_activity_at: Date | string }[]> {
  const { rows } = await tx.query<{ course_id: string; lessons_completed: number; lessons_total: number; last_activity_at: Date | string }>(
    `select p.course_id,
            (count(*) filter (where p.status = 'completed' and ${LIVE_IN_ANY_LOCALE}))::int as lessons_completed,
            (select count(*) from content.items i
               where i.course_id = p.course_id and i.item_type = 'lesson' and ${LIVE_IN_ANY_LOCALE})::int as lessons_total,
            max(p.updated_at) as last_activity_at
       from content.progress p join content.items i on i.id = p.lesson_id where p.user_id = $1
      group by p.course_id order by max(p.updated_at) desc limit 200`,
    [userId],
  );
  return rows;
}

export async function courseExists(tx: Sql, courseId: string): Promise<boolean> {
  const { rows } = await tx.query('select 1 from content.courses where id = $1 and archived_at is null', [courseId]);
  return rows.length > 0;
}

export async function lessonProgress(
  tx: Sql,
  userId: string,
  courseId: string,
): Promise<Pick<ProgressRow, 'lesson_id' | 'status' | 'time_spent_sec' | 'last_section' | 'updated_at'>[]> {
  const { rows } = await tx.query<Pick<ProgressRow, 'lesson_id' | 'status' | 'time_spent_sec' | 'last_section' | 'updated_at'>>(
    `select lesson_id, status, time_spent_sec, last_section, updated_at from content.progress
      where user_id = $1 and course_id = $2 order by updated_at, lesson_id`,
    [userId, courseId],
  );
  return rows;
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from content.courses limit 1');
}
