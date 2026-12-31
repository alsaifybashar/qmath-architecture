import { MaintenanceChecker } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { applyConfigDeployed, maintenanceSource } from '../../../src/maintenance.js';
import { reconcileDashboards } from '../../../src/adaptive/engine/reconcile.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { otherKey, signIn, signToken, type SignedIn } from '../profile/support.js';
import { adaptiveApi, call, consumerFor, contractErrors, emptyQueue, event, id, send, linksFrom } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const DAY = 86_400_000;
const COURSE = id(1);
const [T1, T2, T3] = [id(11), id(12), id(13)];
const [E1, E2, L1, E3] = [id(21), id(22), id(23), id(24)];

/** A lesson that was recommended before the static outline alone decided the next one. */
const storedLesson = (owner: pg.Client, userId: string) =>
  owner.query(
    `insert into adaptive.recommendations (recommendation_id, user_id, item_type, item_id, reason_code, rank) values ($1, $2, 'lesson', $3, 'NEXT_LESSON', 1)`,
    [id(30), userId, L1],
  );

const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1] as string, 'base64url').toString()) as Record<string, unknown>;

/**
 * Drives the real engine through the consumer: a course with three exercises and a lesson, one wrong answer on T1 and two
 * right answers on T2, a streak, then the nightly reconciliation. Result: T1 weak, T2 strong, and one recommendation: E3
 * (WEAK_TOPIC, the exercise on T1 not attempted yet).
 */
async function seed(owner: pg.Client, db: ModuleDb, student: SignedIn, atMs = NOW_MS) {
  const { consume } = consumerFor(db, NOW_MS);
  await emptyQueue(owner);
  // Every event happens at atMs, not at the time of the send: the later publish wins (a test unpublishes at NOW_MS + 1 s),
  // and reviews count from the date of an attempt.
  const at = { occurredAt: new Date(atMs) };
  const published = (itemId: string, itemType: 'exercise' | 'lesson', topicIds: string[]) =>
    event('content.published', { itemId, itemType, courseId: COURSE, topicIds, version: 1 }, at);
  const attempt = (exerciseId: string, topicId: string, score: number) =>
    event('exercise.attempted', { userId: student.uid, exerciseId, lessonId: L1, topicIds: [topicId], score, maxScore: 1, correct: score === 1, durationSec: 120 }, at);
  for (const e of [published(E1, 'exercise', [T1]), published(E2, 'exercise', [T2]), published(E3, 'exercise', [T1]), published(L1, 'lesson', [T3])]) await send(owner, e);
  // A batch is read in no fixed order, so the content is drained before the attempts that need it.
  expect((await consume()).body).toMatchObject({ read: 4, handled: 4, failed: 0 });
  for (const e of [attempt(E1, T1, 0), attempt(E2, T2, 1), attempt(E2, T2, 1)]) await send(owner, e);
  await send(owner, event('study.streak.updated', { userId: student.uid, currentDays: 3, longestDays: 9, date: '2026-12-15' }, at));
  expect((await consume()).body).toMatchObject({ read: 4, handled: 4, failed: 0 });
  const dbNow = (await owner.query<{ ms: number }>('select floor(extract(epoch from now()) * 1000)::float8 as ms')).rows[0]?.ms as number;
  expect(await reconcileDashboards(db, { topicLinks: linksFrom(), now: dbNow })).toMatchObject({ rebuilt: 1, failed: 0 });
}

describe.skipIf(url === undefined)('adaptive routes against Postgres', () => {
  it('answers 401 on every student route without a valid token carrying qm:uid; health is public', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = adaptiveApi(dbFor('adaptive'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'adp07-auth');
      const forged = signToken(claimsOf(a.token()), otherKey);
      for (const token of [undefined, forged, a.token({ drop: ['qm:uid'] }), a.token({ drop: ['role'] })]) {
        await expect(call(api.getDashboard, '/dashboard', { token })).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
        await expect(call(api.listRecommendations, '/recommendations', { token })).rejects.toMatchObject({ status: 401 });
        await expect(call(api.getMastery, '/mastery', { token })).rejects.toMatchObject({ status: 401 });
        await expect(call(api.getInsights, '/insights', { token })).rejects.toMatchObject({ status: 401 });
        await expect(call(api.createPracticeSet, '/practice-sets', { token, body: { courseId: COURSE, size: 1, focus: 'weak' } })).rejects.toMatchObject({
          status: 401,
        });
        await expect(
          call(api.dismissRecommendation, `/recommendations/${E1}/dismiss`, { token, body: {}, params: { recommendationId: E1 } }),
        ).rejects.toMatchObject({ status: 401 });
      }
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'adaptive', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('serves dashboard, mastery, recommendations, dismiss and practice sets to the contract from the engine’s state', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const api = adaptiveApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'adp07-journey');
      await seed(owner, db, a);
      const t = a.token();

      const dashboard = await call(api.getDashboard, '/dashboard', { token: t });
      expect(dashboard.status).toBe(200);
      expect(dashboard.headers).toMatchObject({ 'cache-control': 'private, no-store' });
      expect(contractErrors('Dashboard', dashboard.body)).toEqual([]);
      expect(dashboard.body).toMatchObject({
        progress: [{ date: expect.any(String), mastery: expect.any(Number) }],
        strengths: [{ topicId: T2 }],
        weaknesses: [{ topicId: T1 }],
        // Exercise seconds are the browser's and stay out of study time: the day is active, with no timed session.
        studyHabits: { activeDaysLast30: 1, avgSessionMin: 0 },
        streak: { current: 3, longest: 9 },
        topRecommendation: { type: 'exercise', id: E3, reasonCode: 'WEAK_TOPIC', topicId: T1 },
      });

      const recs = await call(api.listRecommendations, '/recommendations', { token: t });
      expect(contractErrors('RecommendationList', recs.body)).toEqual([]);
      const items = (recs.body as { items: { recommendationId: string; id: string; reasonCode: string; reason: object }[] }).items;
      expect(items.map((r) => [r.id, r.reasonCode])).toEqual([[E3, 'WEAK_TOPIC']]);
      expect(items[0]?.reason).toEqual({ en: expect.any(String), sv: expect.any(String) });

      const all = await call(api.getMastery, '/mastery', { token: t });
      expect(contractErrors('MasteryList', all.body)).toEqual([]);
      expect(all.body).toEqual({ items: [{ topicId: T1, mastery: expect.any(Number) }, { topicId: T2, mastery: expect.any(Number) }] });
      const byCourse = await call(api.getMastery, `/mastery?courseId=${COURSE}`, { token: t });
      expect(contractErrors('MasteryList', byCourse.body)).toEqual([]);
      expect(byCourse.body).toMatchObject({ courseId: COURSE, items: [{ topicId: T1 }, { topicId: T2 }] });
      expect((await call(api.getMastery, `/mastery?courseId=${id(999)}`, { token: t })).body).toEqual({ courseId: id(999), items: [] });
      await expect(call(api.getMastery, '/mastery?courseId=nope', { token: t })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });

      // Practice sets are free (ADR-0055). E3 was never attempted, so it comes first.
      const set = { courseId: COURSE, size: 3, focus: 'weak' };
      const { consume } = consumerFor(db, NOW_MS);
      const practice = await call(api.createPracticeSet, '/practice-sets', { token: t, body: set, key: id(31) });
      expect(contractErrors('PracticeSet', practice.body)).toEqual([]);
      expect(practice.body).toEqual({ itemIds: [E3, E1, E2], unattemptedCount: 1 });
      const oneTopic = await call(api.createPracticeSet, '/practice-sets', { token: t, body: { ...set, topicId: T2 } });
      expect(oneTopic.body).toEqual({ itemIds: [E2], unattemptedCount: 0 });
      expect(await call(api.createPracticeSet, '/practice-sets', { token: t, body: set, key: id(31) })).toEqual(practice);
      await expect(call(api.createPracticeSet, '/practice-sets', { token: t, body: { ...set, size: 1 }, key: id(31) })).rejects.toMatchObject({
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
      for (const bad of [{ ...set, size: 0 }, { ...set, focus: 'all' }, { ...set, extra: 1 }, { ...set, topicId: 'x' }, { size: 2, focus: 'weak' }]) {
        await expect(call(api.createPracticeSet, '/practice-sets', { token: t, body: bad })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      }

      // Dismiss for good, then snooze: both hide the item, and a later re-rank does not bring E3 back.
      await storedLesson(owner, a.uid);
      const [weak, lesson] = [items[0] as (typeof items)[0], { recommendationId: id(30) }];
      const dismiss = (recommendationId: string, body: object, key?: string) =>
        call(api.dismissRecommendation, `/recommendations/${recommendationId}/dismiss`, { token: t, body, params: { recommendationId }, ...(key ? { key } : {}) });
      const dismissed = await dismiss(weak.recommendationId, {}, id(32));
      expect(dismissed).toMatchObject({ status: 204 });
      expect(await dismiss(weak.recommendationId, {}, id(32))).toEqual(dismissed);
      await expect(dismiss(weak.recommendationId, { snoozeDays: 2 }, id(32))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
      await expect(dismiss(weak.recommendationId, { snoozeDays: 0 })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(dismiss(id(998), {})).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
      await expect(dismiss('not-a-ulid', {})).rejects.toMatchObject({ status: 404 });
      expect((await dismiss(lesson.recommendationId, { snoozeDays: 3 })).status).toBe(204);
      const snoozed = await owner.query<{ days: number }>(
        `select round(extract(epoch from snoozed_until - now()) / 86400)::int as days from adaptive.recommendations where recommendation_id = $1`,
        [lesson.recommendationId],
      );
      expect(snoozed.rows).toEqual([{ days: 3 }]);
      await send(owner, event('exercise.attempted', { userId: a.uid, exerciseId: E1, lessonId: L1, topicIds: [T1], score: 0, maxScore: 1, correct: false }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect((await call(api.listRecommendations, '/recommendations', { token: t })).body).toEqual({ items: [] });
      const after = await call(api.getDashboard, '/dashboard', { token: t });
      expect(contractErrors('Dashboard', after.body)).toEqual([]);
      expect(after.body).not.toHaveProperty('topRecommendation');
      expect(after.body).toMatchObject({ recommendationSnoozed: true });

      // The nightly rebuild keeps the snooze.
      expect(await reconcileDashboards(db, { topicLinks: linksFrom(), now: NOW_MS + 86_400_000 })).toMatchObject({ failed: 0 });
      const read = async () => (await call(api.getDashboard, '/dashboard', { token: t })).body;
      expect(await read()).toMatchObject({ recommendationSnoozed: true });

      // It ends when the snooze expires, the item is unpublished, or the student dismisses it for good.
      const expire = `update adaptive.recommendations set snoozed_until = now() - interval '1 second' where recommendation_id = $1`;
      await owner.query(expire, [lesson.recommendationId]);
      const expired = await read();
      expect(expired).toMatchObject({ topRecommendation: { id: L1 } });
      expect(expired).not.toHaveProperty('recommendationSnoozed');
      await dismiss(lesson.recommendationId, { snoozeDays: 1 });
      await owner.query('update adaptive.topic_items set unpublished_at = now() where item_id = $1', [L1]);
      expect(await read()).not.toHaveProperty('recommendationSnoozed');
      await owner.query('update adaptive.topic_items set unpublished_at = null where item_id = $1', [L1]);
      expect(await read()).toMatchObject({ recommendationSnoozed: true });
      await dismiss(lesson.recommendationId, {});
      expect(await read()).not.toHaveProperty('recommendationSnoozed');
    } finally {
      await rollback();
    }
  });

  it('hides an unpublished item from the dashboard, the recommendations and practice sets before the student’s next activity', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const api = adaptiveApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'adp-unpublished');
      await seed(owner, db, a);
      const token = a.token();
      const { consume } = consumerFor(db, NOW_MS);
      await send(owner, event('content.unpublished', { itemId: E3, itemType: 'exercise', version: 1 }, { occurredAt: new Date(NOW_MS + 1000) }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });

      expect((await owner.query('select 1 from adaptive.recommendations where user_id = $1 and item_id = $2', [a.uid, E3])).rows).toHaveLength(1);
      expect((await call(api.getDashboard, '/dashboard', { token })).body).not.toHaveProperty('topRecommendation');
      expect((await call(api.listRecommendations, '/recommendations', { token })).body).toEqual({ items: [] });
      const set = await call(api.createPracticeSet, '/practice-sets', { token, body: { courseId: COURSE, size: 2, focus: 'weak' } });
      expect(set.body).toEqual({ itemIds: [E1, E2], unattemptedCount: 0 });

      // A stored lesson still opens until the student's next activity ranks again.
      await storedLesson(owner, a.uid);
      const stored = (await call(api.getDashboard, '/dashboard', { token })).body;
      expect(contractErrors('Dashboard', stored)).toEqual([]);
      expect(stored).toMatchObject({ topRecommendation: { id: L1, courseId: COURSE } });
      await send(owner, event('exercise.attempted', { userId: a.uid, exerciseId: E1, lessonId: L1, topicIds: [T1], attemptNo: 2, score: 1, maxScore: 1, correct: true }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      expect((await call(api.listRecommendations, '/recommendations', { token })).body).toEqual({ items: [] });
    } finally {
      await rollback();
    }
  });

  it('repeats an exercise that went wrong until a right answer on a later date in Stockholm', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const a = await signIn(owner, NOW_MS, 'lrn45-repeat');
      const exercises = [31, 32, 33, 34, 35, 36, 37, 38].map(id);
      for (const [i, e] of exercises.entries()) {
        await owner.query("insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version) values ($1, 'exercise', $2, $3, 1)", [e, COURSE, i === 7 ? [T1, T2] : [T1]]);
      }
      // Midnight in Stockholm is 23:00 UTC in winter and 22:00 UTC in summer.
      const answers: [string | null, string | null][] = [
        ['2026-12-10T22:30:00Z', '2026-12-10T23:30:00Z'], // right after midnight: done
        ['2026-12-10T23:30:00Z', '2026-12-11T22:30:00Z'], // right the same date, on another date in UTC: repeat
        ['2026-07-10T21:30:00Z', '2026-07-10T22:30:00Z'], // summer, right after midnight: done
        ['2026-07-10T22:30:00Z', '2026-07-11T21:30:00Z'], // summer, the same date: repeat
        ['2026-12-12T12:00:00Z', '2026-12-01T12:00:00Z'], // wrong after right: repeat
        ['2026-12-01T12:00:00Z', null], // only wrong: repeat
        [null, null], // from before the times
      ];
      for (const [i, [wrong, right]] of answers.entries()) {
        await owner.query('insert into adaptive.attempted_exercises (user_id, exercise_id, last_wrong_at, last_right_at) values ($1, $2, $3, $4)', [a.uid, exercises[i], wrong, right]);
      }
      const [winterDone, winterRepeat, summerDone, summerRepeat, wrongLast, onlyWrong, untimed, fresh] = exercises;
      const order = [fresh, summerRepeat, onlyWrong, winterRepeat, wrongLast, untimed, summerDone, winterDone];
      const api = adaptiveApi(db, NOW_MS);
      for (const topic of [{}, { topicId: T1 }]) {
        const { body } = await call(api.createPracticeSet, '/practice-sets', { token: a.token(), body: { courseId: COURSE, size: 50, focus: 'weak', ...topic } });
        expect(body).toEqual({ itemIds: order, unattemptedCount: 1 });
      }
    } finally {
      await rollback();
    }
  });

  it('goes on with the topic the student has met and then with the next one of the course', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      const a = await signIn(owner, NOW_MS, 'lrn45-course');
      const course: [string, string][] = [[id(41), T1], [id(42), T1], [id(43), T2], [id(44), T2], [id(45), T3]];
      // The topic graph is filled from the last chapter on.
      for (const [e, topic] of [...course].reverse()) await send(owner, event('content.published', { itemId: e, itemType: 'exercise', courseId: COURSE, topicIds: [topic], version: 1 }));
      expect((await consume()).body).toMatchObject({ handled: 5, failed: 0 });
      const set = async () =>
        (await call(adaptiveApi(db, NOW_MS).createPracticeSet, '/practice-sets', { token: a.token(), body: { courseId: COURSE, size: 5, focus: 'weak' } })).body;
      expect(await set()).toEqual({ itemIds: course.map(([e]) => e), unattemptedCount: 5 });
      await send(owner, event('exercise.attempted', { userId: a.uid, exerciseId: id(41), lessonId: L1, topicIds: [T1], attemptNo: 1, score: 1, maxScore: 1, correct: true }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      expect(await set()).toEqual({ itemIds: [42, 43, 44, 45, 41].map(id), unattemptedCount: 4 });
    } finally {
      await rollback();
    }
  });

  it('returns a failed topic the next day and a mastered one later, and leaves out a topic whose exercises are unpublished', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const a = await signIn(owner, NOW_MS, 'lrn03-review');
      // Noon, so that adding 24 h always gives the next Stockholm date, also when the clocks change.
      const noon = Math.floor(NOW_MS / DAY) * DAY + DAY / 2;
      await seed(owner, db, a, noon);
      const dueIn = async (days: number, student = a) => {
        const { body } = await call(adaptiveApi(db, noon + days * DAY).getDashboard, '/dashboard', { token: student.token() });
        expect(contractErrors('Dashboard', body)).toEqual([]);
        return (body as { reviewToday: unknown }).reviewToday;
      };
      const t1 = { topicId: T1, courseId: COURSE, exerciseIds: [E3, E1] };
      const t2 = { topicId: T2, courseId: COURSE, exerciseIds: [E2] };
      expect(await dueIn(0)).toEqual([]);
      expect(await dueIn(2)).toEqual([t1]);
      expect(await dueIn(8)).toEqual([t1, t2]);
      await owner.query('update adaptive.topic_items set unpublished_at = now() where item_id = any($1)', [[E1, E3]]);
      expect(await dueIn(8)).toEqual([t2]);

      // A right repeat a week later: the mastery stays, and the topic returns 6 + 7 days after it.
      const { consume } = consumerFor(db, NOW_MS);
      const repeat = (student: SignedIn, days: number) =>
        event(
          'exercise.attempted',
          { userId: student.uid, exerciseId: E2, lessonId: L1, topicIds: [T2], attemptNo: 2, score: 1, maxScore: 1, correct: true },
          { occurredAt: new Date(noon + days * DAY) },
        );
      const masteryOf = async (student: SignedIn) => (await owner.query('select mastery from adaptive.mastery where user_id = $1 and topic_id = $2', [student.uid, T2])).rows;
      const before = await masteryOf(a);
      await send(owner, repeat(a, 7));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      expect(await masteryOf(a)).toEqual(before);
      expect(await dueIn(19)).toEqual([]);
      expect(await dueIn(20)).toEqual([t2]);

      // The first try was never graded, so the first event is attempt 2: a review, but no mastery. A lesson only read is no review.
      const b = await signIn(owner, NOW_MS, 'lrn03-ungraded');
      await send(owner, repeat(b, 0));
      await send(owner, event('lesson.completed', { userId: b.uid, courseId: COURSE, lessonId: L1, topicIds: [T3] }));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });
      expect(await masteryOf(b)).toEqual([]);
      expect(await dueIn(2, b)).toEqual([t2]);
      expect((await owner.query('select topic_id from adaptive.practice_days where user_id = $1', [b.uid])).rows).toEqual([{ topic_id: T2 }]);
    } finally {
      await rollback();
    }
  });

  it('stores the same practice in any order of delivery, by Stockholm date', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await send(owner, event('content.published', { itemId: E1, itemType: 'exercise', courseId: COURSE, topicIds: [T1], version: 1 }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      const practise = (userId: string, [attemptNo, score, at]: readonly [number, number, string]) =>
        event('exercise.attempted', { userId, exerciseId: E1, lessonId: L1, topicIds: [T1], attemptNo, score, maxScore: 1, correct: score === 1 }, { occurredAt: new Date(at) });
      const histories = [
        [[[1, 1, '2026-01-10T10:00:00Z'], [2, 0, '2026-01-10T10:05:00Z']], [['2026-01-10', true]]],
        [[[1, 0, '2026-01-10T10:00:00Z'], [2, 1, '2026-01-10T10:05:00Z']], [['2026-01-10', true]]],
        [[[1, 0, '2026-01-10T22:30:00Z'], [2, 1, '2026-01-10T23:30:00Z']], [['2026-01-10', true], ['2026-01-11', false]]],
      ] as const;
      for (const [h, [events, expected]] of histories.entries()) {
        for (const [o, order] of [events, events.toReversed()].entries()) {
          const userId = id(400 + 2 * h + o);
          for (const e of order) {
            await send(owner, practise(userId, e));
            expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
          }
          const { rows } = await owner.query<{ day: string; failed: boolean }>('select day::text, failed from adaptive.practice_days where user_id = $1 order by day', [userId]);
          expect(rows.map((r) => [r.day, r.failed])).toEqual(expected);
        }
      }
    } finally {
      await rollback();
    }
  });

  it('returns a topic practised before its practice days were stored, a day after its last practice', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const a = await signIn(owner, NOW_MS, 'lrn03-legacy');
      await owner.query(`insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version) values ($1, 'exercise', $2, $3, 1)`, [E1, COURSE, [T1, T2]]);
      await owner.query(
        `insert into adaptive.mastery (user_id, topic_id, course_id, mastery, attempts, source_event_at) values ($1, $2, $4, 0.9, 1, $5), ($1, $3, $4, 0.3, 0, $5)`,
        [a.uid, T1, T2, COURSE, new Date(NOW_MS).toISOString()],
      );
      const due = async (days: number) =>
        ((await call(adaptiveApi(db, NOW_MS + days * DAY).getDashboard, '/dashboard', { token: a.token() })).body as { reviewToday: unknown }).reviewToday;
      expect(await due(0)).toEqual([]);
      // T2 was only read about, never practised.
      expect(await due(2)).toEqual([{ topicId: T1, courseId: COURSE, exerciseIds: [E1] }]);
    } finally {
      await rollback();
    }
  });

  it('adds the last final exam results and the topics that lost most points, over those exams only', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const a = await signIn(owner, NOW_MS, 'lrn61-exams');
      const [T4, T5] = [id(14), id(15)];
      const exam = (n: number, day: string, score: number, final: boolean, perTopic: unknown) =>
        owner.query(
          `insert into adaptive.exam_summaries (attempt_id, user_id, course_id, template_id, score, max_score, passed, final, graded_at, per_topic)
           values ($1, $2, $3, $4, $5::numeric, 10, $5::numeric >= 5, $6, $7, $8::jsonb)`,
          [id(500 + n), a.uid, COURSE, id(550), score, final, `${day}T10:00:00Z`, perTopic === null ? null : JSON.stringify(perTopic)],
        );
      const topic = (topicId: string, score: number, max: number) => ({ topicId, score, max });
      await exam(1, '2026-12-01', 4, true, [topic(T1, 1, 5), topic(T2, 3, 5)]);
      await exam(2, '2026-12-10', 7, true, [topic(T1, 4, 5), topic(T2, 3, 5), topic(T3, 5, 5), topic(T4, 0, 2), topic(T5, 1, 2)]);
      await exam(3, '2026-12-15', 9, true, null);
      await exam(4, '2026-12-20', 1, false, [topic(T5, 0, 10)]);
      const body = (await call(adaptiveApi(db, NOW_MS).getDashboard, '/dashboard', { token: a.token() })).body as Record<string, unknown>;
      expect(contractErrors('Dashboard', body)).toEqual([]);
      expect(body['examResults']).toEqual([
        { date: '2026-12-01', share: 0.4, passed: false },
        { date: '2026-12-10', share: 0.7, passed: true },
        { date: '2026-12-15', share: 0.9, passed: true },
      ]);
      // T1 lost 4 + 1, T2 2 + 2, T4 2, T5 1; T3 lost nothing; the provisional exam and the one without topics add nothing. At most 3.
      expect(body['examTopics']).toEqual([{ topicId: T1, lostPoints: 5 }, { topicId: T2, lostPoints: 4 }, { topicId: T4, lostPoints: 2 }]);
      const other = await signIn(owner, NOW_MS, 'lrn61-none');
      const none = (await call(adaptiveApi(db, NOW_MS).getDashboard, '/dashboard', { token: other.token() })).body;
      expect(none).not.toHaveProperty('examResults');
      expect(none).not.toHaveProperty('examTopics');
    } finally {
      await rollback();
    }
  });

  it('computes the insights from the caller\'s own answers in exams and the levels in the topic graph (LRN-65)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const exams = dbFor('exams');
      const [a, b] = [await signIn(owner, NOW_MS, 'lrn65-a'), await signIn(owner, NOW_MS, 'lrn65-b')];
      const noon = Math.floor(NOW_MS / DAY) * DAY + DAY / 2;
      await seed(owner, db, a, noon);
      await owner.query('update adaptive.topic_items set difficulty = $2 where item_id = $1', [E1, 'hard']);
      // Read about, never practised.
      await owner.query('insert into adaptive.mastery (user_id, topic_id, course_id, mastery, attempts, source_event_at) values ($1, $2, $3, 0.3, 0, now())', [a.uid, T3, COURSE]);
      for (const [exerciseId, topicId] of [[E1, T1], [E2, T2]]) {
        await owner.query(
          `insert into exams.question_bank (item_id, item_type, question_id, version, course_id, type, stem, answer_key, topic_ids, published_at)
           values ($1, 'exercise', $1, 1, $2, 'tf', '{"en": "A", "sv": "A"}', 'true', $3, now())`,
          [exerciseId, COURSE, [topicId]],
        );
      }
      for (const [i, [exerciseId, correct, hints]] of ([[E1, false, 0], [E2, true, 1], [E2, true, 0]] as const).entries()) {
        await exams.run({ kind: 'system' }, (tx) => tx.query(
          `insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, correct, duration_sec, hints_used, created_at)
           values ($1, $2, $3, 1, 'true', 'GRADED', $4, 60, $5, $6)`,
          [id(600 + i), a.uid, exerciseId, correct, hints, new Date(noon + i * 60_000).toISOString()],
        ));
      }
      const api = adaptiveApi(db, noon + 2 * DAY, undefined, true, undefined, exams);
      const { status, body } = await call(api.getInsights, '/insights', { token: a.token() });
      expect(status).toBe(200);
      expect(contractErrors('Insights', body)).toEqual([]);
      const none = { firstTries: 0, right: 0, groups: [] };
      const lastPractisedOn = new Date(noon).toISOString().slice(0, 10);
      expect(body).toEqual({
        answersAvailable: true,
        firstTries: 2,
        findings: [],
        levels: [{ difficulty: 'easy', ...none }, { difficulty: 'medium', firstTries: 1, right: 1, groups: [] }, { difficulty: 'hard', ...none, firstTries: 1 }],
        mistakes: { open: 1, repaired: 0 },
        reviewToday: [{ topicId: T1, courseId: COURSE, exerciseIds: [E3, E1] }],
        topics: [
          { topicId: T1, mastery: expect.any(Number), reviewOn: new Date(noon + DAY).toISOString().slice(0, 10), lastPractisedOn, answers: 1, firstTries: 1, right: 0, rightWithHint: 0, mistakes: { open: 1, repaired: 0 }, lastFive: [false] },
          { topicId: T2, mastery: expect.any(Number), reviewOn: expect.any(String), lastPractisedOn, answers: 2, firstTries: 1, right: 1, rightWithHint: 1, mistakes: { open: 0, repaired: 0 }, lastFive: [true, true] },
          { topicId: T3, mastery: 0.3, answers: 0, firstTries: 0, right: 0, rightWithHint: 0, mistakes: { open: 0, repaired: 0 }, lastFive: [] },
        ],
      });
      // Unpublished: no mistake to repair any more, but the answer and its level still count.
      await owner.query('update adaptive.topic_items set unpublished_at = now() where item_id = $1', [E1]);
      await owner.query('update exams.question_bank set unpublished_at = now() where item_id = $1', [E1]);
      expect((await call(api.getInsights, '/insights', { token: a.token() })).body).toMatchObject({
        firstTries: 2,
        levels: [{}, { firstTries: 1 }, { difficulty: 'hard', firstTries: 1, right: 0 }],
        mistakes: { open: 0, repaired: 0 },
        topics: [{ topicId: T1, answers: 1, mistakes: { open: 0, repaired: 0 } }, {}, {}],
      });
      // B's token with A's auth user as sub, and A's ID in the query: still B, who has nothing.
      const bAsSubA = signToken({ ...claimsOf(b.token()), sub: a.authId });
      expect((await call(api.getInsights, `/insights?userId=${a.uid}`, { token: bAsSubA })).body).toMatchObject({ firstTries: 0, reviewToday: [], topics: [] });
    } finally {
      await rollback();
    }
  });

  it('takes the student from qm:uid only and isolates students by RLS', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const api = adaptiveApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'adp07-rls-a');
      const b = await signIn(owner, NOW_MS, 'adp07-rls-b');
      await seed(owner, db, a);
      const recA = (await owner.query<{ recommendation_id: string }>('select recommendation_id from adaptive.recommendations where user_id = $1 order by rank', [a.uid]))
        .rows[0]?.recommendation_id as string;

      // B's token with A's auth user as sub is still B: sub is never the user ID.
      const bAsSubA = signToken({ ...claimsOf(b.token()), sub: a.authId });
      for (const token of [b.token(), bAsSubA]) {
        expect((await call(api.getMastery, '/mastery', { token })).body).toEqual({ items: [] });
        expect((await call(api.listRecommendations, '/recommendations', { token })).body).toEqual({ items: [] });
        expect((await call(api.getDashboard, '/dashboard', { token })).body).toMatchObject({ strengths: [], weaknesses: [], streak: { current: 0 } });
      }
      await expect(
        call(api.dismissRecommendation, `/recommendations/${recA}/dismiss`, { token: b.token(), body: {}, params: { recommendationId: recA } }),
      ).rejects.toMatchObject({ status: 404 });
      expect((await owner.query('select dismissed_at from adaptive.recommendations where recommendation_id = $1', [recA])).rows).toEqual([{ dismissed_at: null }]);

      const asB = { kind: 'student', claims: { 'qm:uid': b.uid } } as const;
      const asA = { kind: 'student', claims: { 'qm:uid': a.uid } } as const;
      const seen = await db.run(asB, (tx) =>
        tx.query<{ n: string }>(
          `select (select count(*) from adaptive.mastery) + (select count(*) from adaptive.recommendations) + (select count(*) from adaptive.habits)
                + (select count(*) from adaptive.dashboard_summary) + (select count(*) from adaptive.exam_summaries)
                + (select count(*) from adaptive.tier_projection) + (select count(*) from adaptive.topic_items) as n`,
        ),
      );
      expect(Number(seen.rows[0]?.n)).toBe(0);
      expect((await db.run(asB, (tx) => tx.query('update adaptive.recommendations set dismissed_at = now() where user_id = $1 returning 1', [a.uid]))).rows).toEqual([]);
      await expect(
        db.run(asA, (tx) => tx.query(`insert into adaptive.mastery (user_id, topic_id, course_id, mastery) values ($1, $2, $3, 1)`, [a.uid, id(14), COURSE])),
      ).rejects.toThrow(/row-level security/);
      // A student's only write is dismissing their own recommendation; re-ranking it is refused.
      await expect(db.run(asA, (tx) => tx.query('update adaptive.recommendations set rank = 99 where recommendation_id = $1', [recA]))).rejects.toThrow(
        /may only dismiss/,
      );
      await expect(db.run({ kind: 'student', claims: {} }, async () => undefined)).rejects.toThrow(/without qm:uid/);
    } finally {
      await rollback();
    }
  });

  it('answers 503 MAINTENANCE on student routes in maintenance while health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('adaptive');
      const api = adaptiveApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'adp07-maint');
      await owner.query('delete from adaptive.maintenance_state');
      await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'adaptive', { version: 'it-1', modulesInMaintenance: ['adaptive'] }, '2099-01-01T00:00:00Z'));
      const t = a.token();
      await expect(call(api.getDashboard, '/dashboard', { token: t })).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      await expect(call(api.listRecommendations, '/recommendations', { token: t })).rejects.toMatchObject({ code: 'MAINTENANCE' });
      await expect(call(api.getMastery, '/mastery', { token: t })).rejects.toMatchObject({ code: 'MAINTENANCE' });
      await expect(call(api.getInsights, '/insights', { token: t })).rejects.toMatchObject({ code: 'MAINTENANCE' });
      await expect(call(api.createPracticeSet, '/practice-sets', { token: t, body: { courseId: COURSE, size: 1, focus: 'weak' } })).rejects.toMatchObject({
        code: 'MAINTENANCE',
      });
      await expect(
        call(api.dismissRecommendation, `/recommendations/${E1}/dismiss`, { token: t, body: {}, params: { recommendationId: E1 } }),
      ).rejects.toMatchObject({ code: 'MAINTENANCE' });
      expect(await call(api.getHealth, '/health')).toMatchObject({ status: 200, body: { status: 'ok', module: 'adaptive' } });
      // Maintenance only for another module leaves adaptive serving.
      await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'adaptive', { version: 'it-2', modulesInMaintenance: ['tutor'] }, '2099-01-01T00:00:01Z'));
      expect((await call(api.getMastery, '/mastery', { token: t })).status).toBe(200);
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 DEPENDENCY_UNAVAILABLE and student routes fail without a partial answer', async () => {
    const down = createModuleDb('adaptive', { connectionString: 'postgresql://qm_adaptive:x@127.0.0.1:1/postgres' });
    const { owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const errors: unknown[] = [];
      const maintenance = new MaintenanceChecker({ module: 'adaptive', load: maintenanceSource(down, 'adaptive'), ttlMs: 0, onError: (e) => void errors.push(e) });
      const api = adaptiveApi(down, NOW_MS, maintenance);
      await expect(call(api.getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(call(adaptiveApi(down, NOW_MS, maintenance, false).getHealth, '/health')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      const a = await signIn(owner, NOW_MS, 'adp07-outage');
      await expect(call(api.getDashboard, '/dashboard', { token: a.token() })).rejects.toThrow();
      // The maintenance copy is unreadable too: the checker reports it and fails open rather than blocking the route.
      expect(errors.length).toBeGreaterThan(0);
    } finally {
      await rollback();
      await down.end();
    }
  });
});
