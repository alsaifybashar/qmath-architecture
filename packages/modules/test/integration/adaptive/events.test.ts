import { assertPublishable } from '@qmath/events';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { maintenanceSource } from '../../../src/maintenance.js';
import { reconcileDashboards } from '../../../src/adaptive/engine/reconcile.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor, emptyQueue, event, id, outbox, send, linksFrom } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const COURSE = id(101);
const [T1, T2] = [id(111), id(112)];
const [E1, E2, L1] = [id(121), id(122), id(123)];
const [A, B] = [id(131), id(132)];

const published = (itemId: string, itemType: 'exercise' | 'lesson', topicIds: string[], version = 1, sec = 0) =>
  event('content.published', { itemId, itemType, courseId: COURSE, topicIds, version }, { occurredAt: new Date(NOW_MS + sec * 1000) });
const unpublished = (itemId: string, version: number, sec: number) =>
  event('content.unpublished', { itemId, itemType: 'exercise', version }, { occurredAt: new Date(NOW_MS + sec * 1000) });
const attempt = (userId: string, score: number, eventId?: string) =>
  event(
    'exercise.attempted',
    { userId, exerciseId: E1, lessonId: L1, topicIds: [T1], score, maxScore: 1, correct: score === 1, durationSec: 60 },
    eventId === undefined ? {} : { eventId },
  );

async function rows(owner: pg.Client, sql: string, values: unknown[]) {
  return (await owner.query(sql, values)).rows;
}

describe.skipIf(url === undefined)('adaptive consumer against Postgres', () => {
  it('drives the real engine once per eventId, emits mastery and recommendation events, drops tombstoned users', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      await owner.query('insert into adaptive.tombstones (user_id) values ($1)', [B]);
      // A batch is read in no fixed order, so the content is drained before the attempts that need it.
      for (const e of [published(E1, 'exercise', [T1]), published(E2, 'exercise', [T1]), published(L1, 'lesson', [T2])]) await send(owner, e);
      expect((await consume()).body).toMatchObject({ read: 3, handled: 3, failed: 0 });
      const first = attempt(A, 0, id(141));
      for (const e of [
        event('user.created', { userId: A }),
        first,
        first,
        // A second, untimed attempt: activity for the day, but neither evidence nor a session.
        event('exercise.attempted', { userId: A, exerciseId: E1, lessonId: L1, topicIds: [T1], attemptNo: 2, score: 1, maxScore: 1, correct: true, durationSec: 0 }),
        attempt(B, 0),
        event('tutor.question.answered', { userId: A }),
        event('achievement.unlocked', { userId: A }),
      ]) {
        await send(owner, e);
      }

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ read: 7, handled: 5, duplicate: 1, tombstoned: 1, ignored: 0, 'dead-lettered': 0, failed: 0 });

      expect(await rows(owner, 'select user_id, topic_id, course_id, mastery::float8 as m, attempts, correct, misses from adaptive.mastery where user_id = any($1)', [[A, B]])).toEqual([
        { user_id: A, topic_id: T1, course_id: COURSE, m: 0.1458, attempts: 1, correct: 0, misses: 1 },
      ]);
      expect(await rows(owner, 'select difficulty from adaptive.topic_items where item_id = $1', [E1])).toEqual([{ difficulty: null }]);
      expect(await rows(owner, 'select user_id, exercise_id from adaptive.attempted_exercises where user_id = any($1)', [[A, B]])).toEqual([{ user_id: A, exercise_id: E1 }]);
      expect(await rows(owner, 'select sessions, active_seconds from adaptive.habits where user_id = $1', [A])).toEqual([{ sessions: 0, active_seconds: 0 }]);
      expect(await rows(owner, 'select item_id, reason_code, rank from adaptive.recommendations where user_id = $1 order by rank', [A])).toEqual([
        { item_id: E2, reason_code: 'WEAK_TOPIC', rank: 0 },
      ]);
      expect(await rows(owner, 'select count(*)::int as n from adaptive.dashboard_summary where user_id = $1', [A])).toEqual([{ n: 1 }]);

      const mastery = await outbox(owner, 'profile.mastery.updated', A);
      expect(mastery.map((e) => e.data)).toEqual([{ userId: A, courseId: COURSE, topics: [{ topicId: T1, mastery: 0.1458, delta: -0.1542 }] }]);
      expect(mastery[0]?.meta).toMatchObject({ causationId: first.meta.eventId, correlationId: first.meta.correlationId, producer: 'adaptive' });
      const recommendation = await outbox(owner, 'recommendation.updated', A);
      expect(recommendation.map((e) => e.data)).toEqual([
        { userId: A, recommendationId: expect.any(String), nextItem: { type: 'exercise', id: E2 }, reasonCode: 'WEAK_TOPIC' },
      ]);
      expect(await rows(owner, 'select count(*)::int as n from adaptive.outbox where envelope -> \'data\' ->> \'userId\' = $1', [B])).toEqual([{ n: 0 }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_adaptive_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('counts the misses in a row: wrong, wrong, right gives 1, 2, 0, and a late older answer changes nothing', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      const exercises = [id(161), id(162), id(163), id(164)];
      for (const e of exercises) await send(owner, published(e, 'exercise', [T1]));
      await consume();
      const answer = (exerciseId: string, score: number, sec: number) =>
        event('exercise.attempted', { userId: A, exerciseId, lessonId: L1, topicIds: [T1], attemptNo: 1, score, maxScore: 1, correct: score === 1, durationSec: 0 }, { occurredAt: new Date(NOW_MS + sec * 1000) });
      const misses = async () => (await rows(owner, 'select misses from adaptive.mastery where user_id = $1 and topic_id = $2', [A, T1]))[0]?.misses;
      const seen: unknown[] = [];
      for (const [exerciseId, score, sec] of [[exercises[0], 0, 10], [exercises[1], 0, 20], [exercises[2], 1, 30], [exercises[3], 0, 5]] as const) {
        await send(owner, answer(exerciseId as string, score, sec));
        await consume();
        seen.push(await misses());
      }
      expect(seen).toEqual([1, 2, 0, 0]);
    } finally {
      await rollback();
    }
  });

  it('applies version and time guards: older content, subscription, streak and exam events change nothing', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      const sub = (tier: 'free' | 'premium', created: number) =>
        event('subscription.changed', { userId: A, tier, status: tier === 'premium' ? 'active' : 'canceled', stripeEventCreated: created });
      const streak = (currentDays: number, longestDays: number, date: string) => event('study.streak.updated', { userId: A, currentDays, longestDays, date });
      const graded = (attemptId: string, final: boolean, score: number) =>
        event('exam.graded', {
          userId: A, attemptId, templateId: id(151), courseId: COURSE, score, maxScore: 10, passed: score >= 5, final, durationSec: 600,
          perTopic: [{ topicId: T2, score, max: 10 }],
        });
      for (const e of [
        published(E1, 'exercise', [T1], 2, 1),
        published(E1, 'exercise', [T2], 1, 0),
        sub('premium', 1_800_000_200),
        sub('free', 1_800_000_100),
        streak(5, 9, '2026-12-10'),
        streak(1, 1, '2026-12-01'),
        graded(id(161), false, 2),
        graded(id(161), true, 8),
        graded(id(161), false, 1),
      ]) {
        await send(owner, e);
      }
      expect((await consume()).body).toMatchObject({ read: 9, handled: 9, failed: 0 });

      expect(await rows(owner, 'select topic_ids, version from adaptive.topic_items where item_id = $1', [E1])).toEqual([{ topic_ids: [T1], version: 2 }]);
      expect(await rows(owner, 'select tier, status from adaptive.tier_projection where user_id = $1', [A])).toEqual([{ tier: 'premium', status: 'active' }]);
      expect(await rows(owner, 'select current_streak, longest_streak, streak_date::text as d from adaptive.dashboard_summary where user_id = $1', [A])).toEqual([
        { current_streak: 5, longest_streak: 9, d: '2026-12-10' },
      ]);
      // The provisional grade never traces mastery; the final one does once; a late provisional cannot replace it.
      expect(await rows(owner, 'select score::float8 as s, final, per_topic from adaptive.exam_summaries where attempt_id = $1', [id(161)])).toEqual([{ s: 8, final: true, per_topic: [{ topicId: T2, score: 8, max: 10 }] }]);
      expect(await rows(owner, 'select topic_id, attempts from adaptive.mastery where user_id = $1', [A])).toEqual([{ topic_id: T2, attempts: 1 }]);
      expect(await outbox(owner, 'profile.mastery.updated', A)).toHaveLength(1);
    } finally {
      await rollback();
    }
  });

  it('takes an unpublished item offline in any delivery order, and keeps its row for a late attempt', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      const live = async (...events: object[]) => {
        for (const e of events) await send(owner, e);
        expect((await consume()).body).toMatchObject({ handled: events.length, failed: 0 });
        return (await rows(owner, 'select unpublished_at is null as live, version from adaptive.topic_items where item_id = $1', [E1]))[0];
      };
      const first = unpublished(E1, 2, 10);
      await send(owner, first);
      expect((await consume()).body).toMatchObject({ read: 1, handled: 0, failed: 1 });
      await emptyQueue(owner);

      expect(await live(published(E1, 'exercise', [T1], 2, 0))).toEqual({ live: true, version: 2 });
      expect(await live(first)).toEqual({ live: false, version: 2 });
      // A late older publish.
      expect(await live(published(E1, 'exercise', [T1], 1, -5))).toEqual({ live: false, version: 2 });
      await live(attempt(A, 0));
      expect(await rows(owner, 'select course_id from adaptive.mastery where user_id = $1', [A])).toEqual([{ course_id: COURSE }]);
      expect(await rows(owner, 'select 1 from adaptive.recommendations where user_id = $1', [A])).toEqual([]);
      // Published again at a lower version: the other language, approved before the unpublish.
      expect(await live(published(E1, 'exercise', [T1], 1, 20))).toEqual({ live: true, version: 1 });
      // A late unpublish does not hide the newer publish; a later one does, whatever its version.
      expect(await live(published(E1, 'exercise', [T1], 3, 30), unpublished(E1, 1, 25))).toEqual({ live: true, version: 3 });
      expect(await live(unpublished(E1, 1, 40))).toEqual({ live: false, version: 3 });
    } finally {
      await rollback();
    }
  });

  it('stores the last wrong and the last right answer, whatever the order, repetition or replay of the events', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      await send(owner, published(E1, 'exercise', [T1]));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      // A row from before the times: it gets them from the next answer.
      await owner.query('insert into adaptive.attempted_exercises (user_id, exercise_id) values ($1, $2)', [B, E1]);
      const answer = (userId: string, day: number, score: number, attemptNo: number) =>
        event('exercise.attempted', { userId, exerciseId: E1, lessonId: L1, topicIds: [T1], attemptNo, score, maxScore: 4 }, { occurredAt: new Date(Date.UTC(2026, 11, day)) });
      const history = (userId: string) => [answer(userId, 1, 1, 1), answer(userId, 2, 2, 2), answer(userId, 3, 0, 3), answer(userId, 4, 4, 4)];
      const drain = async (e: object, headers?: Record<string, string>) => {
        await send(owner, e, headers);
        return (await consume()).body;
      };
      const inOrder = history(A);
      for (const e of inOrder) expect(await drain(e)).toMatchObject({ handled: 1, failed: 0 });
      for (const e of history(B).reverse()) expect(await drain(e)).toMatchObject({ handled: 1, failed: 0 });
      const times = () => rows(owner, 'select user_id, last_wrong_at, last_right_at from adaptive.attempted_exercises where user_id = any($1) order by user_id', [[A, B]]);
      const expected = [A, B].map((user_id) => ({ user_id, last_wrong_at: new Date(Date.UTC(2026, 11, 3)), last_right_at: new Date(Date.UTC(2026, 11, 4)) }));
      expect(await times()).toEqual(expected);

      expect(await drain(inOrder[0] as object)).toMatchObject({ duplicate: 1 });
      await owner.query('delete from adaptive.processed_events where event_id = $1', [inOrder[1]?.meta.eventId]);
      expect(await drain(inOrder[1] as object, { 'replay-name': 'it-replay' })).toMatchObject({ handled: 1 });
      expect(await times()).toEqual(expected);
    } finally {
      await rollback();
    }
  });

  // ADR-0045 §4 (and events.md §4 exam.graded): a later final=true is a correction that replaces the stored grade and the
  // mastery evidence. Bug: applyExamGraded only updates `where not s.final`, so the first final grade is kept for good.
  it.fails('replaces the exam summary with a later corrected final grade', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      const graded = (score: number, s: number) =>
        event(
          'exam.graded',
          { userId: A, attemptId: id(162), templateId: id(151), courseId: COURSE, score, maxScore: 10, passed: score >= 5, final: true, perTopic: [{ topicId: T2, score, max: 10 }] },
          { occurredAt: new Date(NOW_MS + s * 1000) },
        );
      for (const e of [graded(8, 1), graded(3, 2)]) {
        await send(owner, e);
        expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      }
      expect(await rows(owner, 'select score::float8 as s, passed from adaptive.exam_summaries where attempt_id = $1', [id(162)])).toEqual([{ s: 3, passed: false }]);
    } finally {
      await rollback();
    }
  });

  it('retries an attempt that arrives before its content, skips side effects on replay and dead-letters poison', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('adaptive'), NOW_MS);
      await emptyQueue(owner);
      const early = attempt(A, 0);
      await send(owner, early);
      expect((await consume()).body).toMatchObject({ read: 1, failed: 1, handled: 0 });
      expect(await rows(owner, 'select 1 from adaptive.processed_events where event_id = $1', [early.meta.eventId])).toEqual([]);

      await send(owner, published(E1, 'exercise', [T1]));
      await send(owner, published(E2, 'exercise', [T1]));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      await owner.query('update pgmq.q_adaptive_events set vt = now()');
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1, failed: 0 });
      expect(await rows(owner, 'select attempts from adaptive.mastery where user_id = $1', [A])).toEqual([{ attempts: 1 }]);
      expect(await outbox(owner, 'recommendation.updated', A)).toHaveLength(1);

      // A replayed event still updates the learner model, but not the nudge-driving recommendation.updated.
      await send(owner, attempt(B, 0), { 'replay-name': 'it-replay' });
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect(await outbox(owner, 'profile.mastery.updated', B)).toHaveLength(1);
      expect(await outbox(owner, 'recommendation.updated', B)).toEqual([]);

      const poison = { ...attempt(A, 1), data: { ...attempt(A, 1).data, score: 'all' } };
      await send(owner, poison);
      const stuck = attempt(A, 1);
      await send(owner, stuck);
      await owner.query("update pgmq.q_adaptive_events set read_ct = 5 where message -> 'meta' ->> 'eventId' = $1", [stuck.meta.eventId]);
      expect((await consume()).body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
      const dlq = await owner.query<{ id: string; reason: string | null; n: string | null }>(
        `select message -> 'meta' ->> 'eventId' as id, headers ->> 'dlq-reason' as reason, headers ->> 'dlq-read-ct' as n from pgmq.q_adaptive_events_dlq
          where message -> 'meta' ->> 'eventId' = any($1) order by msg_id`,
        [[poison.meta.eventId, stuck.meta.eventId]],
      );
      expect(dlq.rows).toEqual([
        { id: stuck.meta.eventId, reason: null, n: '6' },
        { id: poison.meta.eventId, reason: 'invalid-detail', n: null },
      ]);
      expect(await rows(owner, 'select attempts from adaptive.mastery where user_id = $1', [A])).toEqual([{ attempts: 1 }]);
    } finally {
      await rollback();
    }
  });

  // shortcut: sends config.deployed on adaptive_events, where the consumer reads it today; move it to adaptive_config when ADR-0046 is built.
  it('config.deployed sets the maintenance copy and an older one does not undo it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from adaptive.maintenance_state');
      const at = (s: number) => ({ occurredAt: new Date(Date.UTC(2099, 0, 1, 0, 0, s)) });
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-2', modulesInMaintenance: ['adaptive'] }, at(2)));
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-1', modulesInMaintenance: [] }, at(1)));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(await maintenanceSource(db, 'adaptive')('adaptive')).toEqual({ enabled: true, until: null });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('adaptive-reconcile job against Postgres', () => {
  it('rebuilds today’s summary and recommendations for stale students once, skipping tombstoned ones', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      // Only this test's students in the learner model, so the job's counts are ours.
      await owner.query('delete from adaptive.mastery');
      await owner.query('insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version) values ($1, $2, $3, $4, 1)', [E1, 'exercise', COURSE, [T1]]);
      for (const [user, m] of [[A, 0.2], [B, 0.8]] as const) {
        await owner.query('insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at) values ($1, $2, $3, $4, now())', [user, T1, COURSE, m]);
      }
      await owner.query('insert into adaptive.tombstones (user_id) values ($1)', [B]);
      const { ms, today } = (
        await owner.query<{ ms: number; today: string }>(
          `select floor(extract(epoch from now()) * 1000)::float8 as ms, (now() at time zone 'Europe/Stockholm')::date::text as today`,
        )
      ).rows[0] as { ms: number; today: string };

      expect(await reconcileDashboards(db, { topicLinks: linksFrom(), now: ms })).toEqual({ due: 1, rebuilt: 1, failed: 0 });
      expect(await rows(owner, 'select summary from adaptive.dashboard_summary where user_id = $1', [A])).toEqual([
        { summary: { progress: [{ date: today, mastery: 0.2 }], rebuiltOn: today } },
      ]);
      expect(await rows(owner, 'select item_id, reason_code from adaptive.recommendations where user_id = $1', [A])).toEqual([{ item_id: E1, reason_code: 'WEAK_TOPIC' }]);
      expect(await rows(owner, 'select count(*)::int as n from adaptive.dashboard_summary where user_id = $1', [B])).toEqual([{ n: 0 }]);
      expect(await reconcileDashboards(db, { topicLinks: linksFrom(), now: ms })).toEqual({ due: 0, rebuilt: 0, failed: 0 });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('adaptive GDPR export and erasure against Postgres', () => {
  it('exports only the requester’s data, fails closed while Storage is down, and erases every row on user.deleted', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const { consume, written } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      for (const e of [published(E1, 'exercise', [T1]), published(E2, 'exercise', [T1]), published(L1, 'lesson', [T2])]) await send(owner, e);
      expect((await consume()).body).toMatchObject({ handled: 3, failed: 0 });
      for (const e of [attempt(A, 0), attempt(B, 1)]) await send(owner, e);
      await send(owner, event('study.streak.updated', { userId: A, currentDays: 2, longestDays: 2, date: '2026-12-15' }));
      await send(owner, event('subscription.changed', { userId: A }));
      expect((await consume()).body).toMatchObject({ handled: 4, failed: 0 });
      await owner.query(
        `insert into adaptive.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at) values ($1, $2, 'completed', repeat('a', 64), now() + interval '1 day')`,
        [`${A}:${id(171)}`, A],
      );

      // Storage outage: the part is not written, nothing is announced, and the message is retried.
      const exportId = id(172);
      const failing = consumerFor(db, NOW_MS, async () => Promise.reject(new Error('storage unavailable')));
      const request = event('user.export.requested', { userId: A, exportRequestId: exportId });
      await send(owner, request);
      expect((await failing.consume()).body).toMatchObject({ read: 1, failed: 1 });
      expect(await rows(owner, "select 1 from adaptive.outbox where detail_type = 'gdpr.export.part.ready'", [])).toEqual([]);
      await owner.query('update pgmq.q_adaptive_events set vt = now()');
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect(written.map((w) => w.key)).toEqual([`staging/${exportId}/adaptive.json`]);
      const part = JSON.parse(written[0]?.body as string) as Record<string, unknown>;
      expect(part).toMatchObject({ module: 'adaptive', mastery: [{ topic_id: T1 }], attemptedExercises: [{ exercise_id: E1, last_wrong_at: expect.any(String), last_right_at: null }], practiceDays: [{ topic_id: T1, failed: true }], tier: { tier: 'premium' }, dashboard: { current_streak: 2 } });
      expect(written[0]?.body).not.toContain(B);
      const ready = await owner.query<{ envelope: unknown }>("select envelope from adaptive.outbox where detail_type = 'gdpr.export.part.ready'");
      expect(ready.rows.map((r) => assertPublishable('adaptive', r.envelope).data)).toEqual([
        { exportRequestId: exportId, module: 'adaptive', s3Key: `staging/${exportId}/adaptive.json`, bytes: Buffer.byteLength(written[0]?.body as string) },
      ]);
      // A replayed export request writes nothing: it would leave an orphaned copy.
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: id(173) }), { 'replay-name': 'it-replay' });
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect(written).toHaveLength(1);

      const erasureRequestId = id(174);
      const deleted = event('user.deleted', { userId: A, erasureRequestId });
      await send(owner, deleted);
      await send(owner, deleted);
      expect((await consume()).body).toMatchObject({ read: 2, handled: 1, duplicate: 1 });
      const left = await rows(
        owner,
        `select (select count(*) from adaptive.mastery where user_id = $1) + (select count(*) from adaptive.habits where user_id = $1)
              + (select count(*) from adaptive.recommendations where user_id = $1) + (select count(*) from adaptive.dashboard_summary where user_id = $1)
              + (select count(*) from adaptive.tier_projection where user_id = $1) + (select count(*) from adaptive.exam_summaries where user_id = $1)
              + (select count(*) from adaptive.idempotency_keys where user_id = $1) + (select count(*) from adaptive.attempted_exercises where user_id = $1)
              + (select count(*) from adaptive.practice_days where user_id = $1) as n,
                (select count(*)::int from adaptive.tombstones where user_id = $1) as tombstone`,
        [A],
      );
      expect(left).toEqual([{ n: '0', tombstone: 1 }]);
      const completed = await outbox(owner, 'gdpr.erasure.completed', A);
      expect(completed.map((e) => e.data)).toEqual([
        {
          erasureRequestId,
          userId: A,
          module: 'adaptive',
          deletedCounts: expect.objectContaining({ mastery: 1, habits: 1, recommendations: 1, dashboard_summary: 1, tier_projection: 1, attempted_exercises: 1, practice_days: 1, idempotency_keys: 1 }),
        },
      ]);
      expect(completed[0]?.meta).toMatchObject({ causationId: deleted.meta.eventId });
      expect(await outbox(owner, 'profile.mastery.updated', A)).toEqual([]);
      expect(await rows(owner, 'select count(*)::int as n from adaptive.mastery where user_id = $1', [B])).toEqual([{ n: 1 }]);

      // Late events for the erased student are dropped.
      await send(owner, attempt(A, 1));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1 });
      expect(await rows(owner, 'select count(*)::int as n from adaptive.mastery where user_id = $1', [A])).toEqual([{ n: 0 }]);
      expect(await rows(owner, 'select 1 from adaptive.attempted_exercises where user_id = $1', [A])).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
