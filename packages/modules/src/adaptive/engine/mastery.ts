import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { ULID } from '../domain/learner.js';
import { BKT, hintedEvidence, traceMastery } from './bkt.js';

/** `profile.mastery.updated` data: the topics one event moved. */
export type MasteryChange = EventData<'profile.mastery.updated'>;

/** One event's activity counts at most 4 h, so a stuck timer cannot flood the habit totals. */
const MAX_ACTIVITY_SEC = 4 * 3600;

/**
 * Adds `seconds` to the student's day in Europe/Stockholm, the day the dashboard counts. Only timed activity is a session,
 * so untimed exercise attempts mark the day active without dragging the mean session length down.
 */
export async function recordActivity(tx: Sql, userId: string, at: string, seconds: number): Promise<void> {
  await tx.query(
    `insert into adaptive.habits as h (user_id, day, sessions, active_seconds)
     values ($1, ($2::timestamptz at time zone 'Europe/Stockholm')::date, ($3 > 0)::int, $3)
     on conflict (user_id, day) do update set sessions = h.sessions + excluded.sessions, active_seconds = h.active_seconds + excluded.active_seconds`,
    [userId, at, Math.min(MAX_ACTIVITY_SEC, Math.max(0, Math.round(seconds)))],
  );
}

/**
 * Marks the Stockholm date of the answer as practised for each topic. The date fails when an exercise, or the topic's part
 * of an exam, gave less than half of its points; a right answer the same date does not undo that (review.ts).
 */
async function recordPractice(tx: Sql, userId: string, topicIds: readonly string[], failed: readonly boolean[], occurredAt: string): Promise<void> {
  await tx.query(
    `insert into adaptive.practice_days as p (user_id, topic_id, day, failed)
     select $1, t, ($4::timestamptz at time zone 'Europe/Stockholm')::date, bool_or(f) from unnest($2::text[], $3::boolean[]) as u(t, f) group by t order by t
     on conflict (user_id, topic_id, day) do update set failed = p.failed or excluded.failed`,
    [userId, topicIds, failed, occurredAt],
  );
}

/**
 * Traces each observed topic one step. Attempts accumulate, so an event that arrives late still counts; the caller
 * dedupes on `meta.eventId`. Rows are created at the prior, then locked, so concurrent events for a topic serialise.
 */
async function observe(
  tx: Sql,
  userId: string,
  courseId: string,
  observations: readonly { topicId: string; evidence: number; share: number }[],
  occurredAt: string,
  countMisses: boolean,
): Promise<MasteryChange | undefined> {
  const byTopic = new Map(observations.filter((o) => ULID.test(o.topicId)).map((o) => [o.topicId, o]));
  if (byTopic.size === 0) return undefined;
  const ids = [...byTopic.keys()];
  await tx.query(
    `insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
     select $1, t, $3, $4, $5 from unnest($2::text[]) t on conflict (user_id, topic_id) do nothing`,
    [userId, ids, courseId, BKT.prior, occurredAt],
  );
  const { rows } = await tx.query<{ topic_id: string; mastery: string | number }>(
    'select topic_id, mastery from adaptive.mastery where user_id = $1 and topic_id = any($2::text[]) order by topic_id for update',
    [userId, ids],
  );
  const topics = rows.map((r) => {
    const before = Number(r.mastery);
    const o = byTopic.get(r.topic_id);
    const evidence = o?.evidence ?? 0;
    const mastery = traceMastery(before, evidence);
    return { topicId: r.topic_id, mastery, delta: Math.round((mastery - before) * 1e4) / 1e4, correct: (o?.share ?? 0) >= 0.5 ? 1 : 0 };
  });
  await tx.query(
    `update adaptive.mastery m
        set mastery = u.mastery, attempts = m.attempts + 1, correct = m.correct + u.correct,
            misses = case when not $6::boolean or $5::timestamptz < m.source_event_at then m.misses when u.correct = 0 then m.misses + 1 else 0 end,
            source_event_at = greatest(m.source_event_at, $5::timestamptz)
       from unnest($2::text[], $3::numeric[], $4::int[]) as u(topic_id, mastery, correct)
      where m.user_id = $1 and m.topic_id = u.topic_id`,
    [userId, topics.map((t) => t.topicId), topics.map((t) => t.mastery), topics.map((t) => t.correct), occurredAt, countMisses],
  );
  await recordPractice(tx, userId, topics.map((t) => t.topicId), topics.map((t) => t.correct === 0), occurredAt);
  return { userId, courseId, topics: topics.map(({ topicId, mastery, delta }) => ({ topicId, mastery, delta })) };
}

/**
 * `exercise.attempted`: one observation per topic of the exercise, scored by its share of the points. Only the first attempt
 * is evidence: every answer returns the solution, so a later attempt can copy it (first-attempt BKT). A later attempt only
 * marks its topics as practised, which moves their next review (ADR-0055). Every attempt sets when the exercise last went
 * wrong or right, for the repeats in practice sets. Only a first attempt at an exercise counts for the run of misses, not an exam.
 */
export async function applyExerciseAttempt(
  tx: Sql,
  data: EventData<'exercise.attempted'>,
  occurredAt: string,
): Promise<MasteryChange | undefined> {
  // The seconds of an exercise answer are measured by the browser, idle time included: they stay out of the habit totals (LRN-58).
  await recordActivity(tx, data.userId, occurredAt, 0);
  const share = data.maxScore > 0 ? data.score / data.maxScore : data.correct ? 1 : 0;
  const wrong = share < 0.5;
  const evidence = hintedEvidence(share, data.hintsUsed);
  // greatest() skips nulls, so events in any order, twice or as a replay give the same times.
  await tx.query(
    `insert into adaptive.attempted_exercises as a (user_id, exercise_id, last_wrong_at, last_right_at) values ($1, $2, $3, $4)
     on conflict (user_id, exercise_id) do update set last_wrong_at = greatest(a.last_wrong_at, excluded.last_wrong_at),
       last_right_at = greatest(a.last_right_at, excluded.last_right_at)`,
    [data.userId, data.exerciseId, wrong ? occurredAt : null, wrong ? null : occurredAt],
  );
  if (data.attemptNo > 1) {
    await tx.query(
      'update adaptive.mastery set source_event_at = greatest(source_event_at, $3::timestamptz) where user_id = $1 and topic_id = any($2::text[])',
      [data.userId, data.topicIds, occurredAt],
    );
    const topicIds = data.topicIds.filter((t) => ULID.test(t));
    await recordPractice(tx, data.userId, topicIds, topicIds.map(() => wrong), occurredAt);
    return undefined;
  }
  // The event has no courseId; the topic graph from content.published has it.
  const { rows } = await tx.query<{ course_id: string }>(
    `select course_id from adaptive.topic_items where item_id = any($1::text[])
      order by item_type = 'exercise' desc limit 1`,
    [[data.exerciseId, data.lessonId]],
  );
  // Thrown so the message retries: content.published for this exercise has not been projected yet.
  if (!rows[0]) throw new Error('adaptive: exercise is not in the topic graph yet');
  return observe(tx, data.userId, rows[0].course_id, data.topicIds.map((topicId) => ({ topicId, evidence, share })), occurredAt, true);
}

/**
 * `exam.graded`: keeps the attempt summary (a final grade is never replaced) and traces the per-topic scores once,
 * when the attempt first turns final, so provisional grades never count and a redelivery never counts twice.
 * shortcut: the review counts from the grade, as `exam.graded` has no time of the answers. It is late when an answer waits for
 * AI grading or, with the grader down, for symbolic grading (up to about 7 days each); add `submittedAt` to the event before
 * AI grading launches.
 */
export async function applyExamGraded(tx: Sql, data: EventData<'exam.graded'>, occurredAt: string): Promise<MasteryChange | undefined> {
  if (data.maxScore <= 0) return undefined;
  const { rows } = await tx.query(
    `insert into adaptive.exam_summaries as s (attempt_id, user_id, course_id, template_id, score, max_score, passed, final, graded_at, per_topic)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
     on conflict (attempt_id) do update set score = excluded.score, max_score = excluded.max_score, passed = excluded.passed,
       final = excluded.final, graded_at = excluded.graded_at, per_topic = excluded.per_topic
     where s.user_id = excluded.user_id and not s.final and (excluded.final or s.graded_at <= excluded.graded_at)
     returning 1`,
    [data.attemptId, data.userId, data.courseId, data.templateId, data.score, data.maxScore, data.passed, data.final, occurredAt, JSON.stringify(data.perTopic)],
  );
  if (rows.length === 0 || !data.final) return undefined;
  await recordActivity(tx, data.userId, occurredAt, data.durationSec);
  const observations = data.perTopic.filter((t) => t.max > 0).map((t) => ({ topicId: t.topicId, evidence: t.score / t.max, share: t.score / t.max }));
  return observe(tx, data.userId, data.courseId, observations, occurredAt, false);
}

/** `lesson.completed`: the lesson's topics enter the learner model at the prior, so the lesson is not offered again. */
export async function applyLessonCompleted(tx: Sql, data: EventData<'lesson.completed'>): Promise<void> {
  await recordActivity(tx, data.userId, data.completedAt, data.timeSpentSec);
  const topics = data.topicIds.filter((t) => ULID.test(t));
  if (topics.length === 0) return;
  await tx.query(
    `insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
     select $1, t, $3, $4, $5 from unnest($2::text[]) t on conflict (user_id, topic_id) do nothing`,
    [data.userId, topics, data.courseId, BKT.prior, data.completedAt],
  );
}

/** `study.streak.updated`: a streak for an earlier date than the stored one is ignored. */
export async function applyStreak(tx: Sql, data: EventData<'study.streak.updated'>): Promise<void> {
  await tx.query(
    `insert into adaptive.dashboard_summary as d (user_id, current_streak, longest_streak, streak_date)
     values ($1, $2::int, greatest($2::int, $3::int), $4::date)
     on conflict (user_id) do update set current_streak = excluded.current_streak,
       longest_streak = greatest(d.longest_streak, excluded.longest_streak), streak_date = excluded.streak_date
     where d.streak_date is null or d.streak_date <= excluded.streak_date`,
    [data.userId, data.currentDays, data.longestDays, data.date],
  );
}
