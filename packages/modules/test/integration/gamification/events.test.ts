import { assertPublishable } from '@qmath/events';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { maintenanceSource } from '../../../src/maintenance.js';
import { reportGamificationQueueMetrics } from '../../../src/gamification/ops/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor, emptyQueue, event, id, outbox, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const [A, B] = [id(101), id(102)];
const [FIRST_LESSON, , FIRST_EXAM, STREAK7] = ['01JG0A0000000000000000ACH1', '01JG0A0000000000000000ACH2', '01JG0A0000000000000000ACH3', '01JG0A0000000000000000ACH4'];

async function rows(owner: pg.Client, sql: string, values: unknown[] = []) {
  return (await owner.query(sql, values)).rows;
}
const city = (owner: pg.Client, userId: string) => rows(owner, 'select level, population, build_points from gamification.cities where user_id = $1', [userId]);
const ledger = (owner: pg.Client, userId: string) =>
  rows(owner, 'select source, sum(points)::int as points from gamification.ledger where user_id = $1 group by source order by source', [userId]);

describe.skipIf(url === undefined)('gamification consumer against Postgres', () => {
  it('seeds the city, credits each action once, unlocks achievements and levels up through the outbox, and drops tombstoned users', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('gamification'), NOW_MS);
      await emptyQueue(owner);
      await owner.query('insert into gamification.tombstones (user_id) values ($1)', [B]);
      const lesson = (n: number, eventId?: string) => event('lesson.completed', { userId: A, lessonId: id(n) }, eventId === undefined ? {} : { eventId });
      const first = lesson(1, id(111));
      for (const e of [
        event('user.created', { userId: A }),
        event('user.created', { userId: A }),
        first,
        first,
        event('exercise.attempted', { userId: A, exerciseId: id(20), correct: false }),
        event('exercise.attempted', { userId: A, exerciseId: id(21), correct: true }),
        event('planner.item.completed', { userId: A, itemId: id(30) }),
        event('planner.item.completed', { userId: A, itemId: id(30) }),
        event('lesson.completed', { userId: B }),
      ]) {
        await send(owner, e);
      }

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ read: 9, handled: 7, duplicate: 1, tombstoned: 1, ignored: 0, 'dead-lettered': 0, failed: 0 });
      // The same lesson again under a new eventId. A batch is read in no fixed order, so it is drained after the event that unlocks.
      await send(owner, lesson(1));
      expect((await consume()).body).toEqual({ read: 1, handled: 1, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 });

      // 10 (lesson, once per lessonId) + 3 (correct exercise only) + 2 (planner item, once per itemId) + 20 (first-lesson bonus).
      expect(await ledger(owner, A)).toEqual([
        { source: 'achievement.unlocked', points: 20 },
        { source: 'exercise.attempted', points: 3 },
        { source: 'lesson.completed', points: 10 },
        { source: 'planner.item.completed', points: 2 },
      ]);
      expect(await city(owner, A)).toEqual([{ level: 1, population: 35, build_points: 35 }]);
      const unlocked = await outbox(owner, 'achievement.unlocked', A);
      expect(unlocked.map((e) => e.data)).toEqual([{ userId: A, achievementId: FIRST_LESSON, category: 'LESSONS', unlockedAt: expect.any(String), pointsAwarded: 20 }]);
      expect(unlocked[0]?.meta).toMatchObject({ causationId: first.meta.eventId, correlationId: first.meta.correlationId, producer: 'gamification' });
      expect(await city(owner, B)).toEqual([]);
      expect(await rows(owner, 'select count(*)::int as n from gamification.outbox where envelope -> \'data\' ->> \'userId\' = $1', [B])).toEqual([{ n: 0 }]);

      // Seven more lessons (70 points) take the island from 35 to 105 XP, 40 for a level: two levels, each emitted once.
      // The city still fills until the contract step of ADR-0059, but its level is not told.
      for (let n = 2; n <= 8; n++) await send(owner, lesson(n));
      expect((await consume()).body).toMatchObject({ handled: 7, failed: 0 });
      expect(await city(owner, A)).toEqual([{ level: 2, population: 105, build_points: 105 }]);
      expect((await outbox(owner, 'city.level.changed', A)).map((e) => e.data)).toEqual([
        { userId: A, previousLevel: 1, level: 2 },
        { userId: A, previousLevel: 2, level: 3 },
      ]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_gamification_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('applies guards: exam points once per attempt on its first final grade, streak progress never goes down', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('gamification'), NOW_MS);
      await emptyQueue(owner);
      const graded = (attemptId: string, final: boolean, passed: boolean) => event('exam.graded', { userId: A, attemptId, final, passed });
      const streak = (currentDays: number) => event('study.streak.updated', { userId: A, currentDays, longestDays: currentDays });
      for (const e of [graded(id(40), false, true), graded(id(40), true, true), graded(id(41), true, false), streak(7)]) await send(owner, e);
      expect((await consume()).body).toMatchObject({ read: 4, handled: 4, failed: 0 });
      // A batch is read in no fixed order, so the second final grade and the lower streak are drained after the first ones.
      for (const e of [graded(id(40), true, false), streak(3), streak(7)]) await send(owner, e);
      expect((await consume()).body).toMatchObject({ read: 3, handled: 3, failed: 0 });

      // 30 (passed) + 10 (taken) + 2 x 20 (first exam passed, 7-day streak).
      expect(await ledger(owner, A)).toEqual([
        { source: 'achievement.unlocked', points: 40 },
        { source: 'exam.graded', points: 40 },
      ]);
      expect(await rows(owner, 'select achievement_id, progress from gamification.achievements where user_id = $1 order by achievement_id', [A])).toEqual([
        { achievement_id: FIRST_EXAM, progress: 1 },
        { achievement_id: STREAK7, progress: 7 },
      ]);
      expect((await outbox(owner, 'achievement.unlocked', A)).map((e) => (e.data as { category: string }).category).sort()).toEqual(['EXAMS', 'STREAKS']);
    } finally {
      await rollback();
    }
  });

  it('dead-letters poison and over-read messages, and the queue metrics see them', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      const poison = event('lesson.completed', { userId: A });
      await send(owner, { ...poison, data: { ...poison.data, lessonId: 42 } });
      const stuck = event('lesson.completed', { userId: A });
      await send(owner, stuck);
      await owner.query("update pgmq.q_gamification_events set read_ct = 5 where message -> 'meta' ->> 'eventId' = $1", [stuck.meta.eventId]);
      expect((await consume()).body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
      const dlq = await owner.query<{ id: string; reason: string | null; n: string | null }>(
        `select message -> 'meta' ->> 'eventId' as id, headers ->> 'dlq-reason' as reason, headers ->> 'dlq-read-ct' as n from pgmq.q_gamification_events_dlq
          where message -> 'meta' ->> 'eventId' = any($1) order by msg_id`,
        [[poison.meta.eventId, stuck.meta.eventId]],
      );
      expect(dlq.rows).toEqual([
        { id: stuck.meta.eventId, reason: null, n: '6' },
        { id: poison.meta.eventId, reason: 'invalid-detail', n: null },
      ]);
      expect(await ledger(owner, A)).toEqual([]);

      const gauges: unknown[] = [];
      const metrics = { increment: () => undefined, observe: () => undefined, gauge: (...args: unknown[]) => void gauges.push(args) };
      const depth = await reportGamificationQueueMetrics({ db, metrics: metrics as never });
      expect(depth.deadLetterDepth).toBeGreaterThanOrEqual(2);
      expect(gauges).toEqual([['dead_letter_depth', { module: 'gamification' }, depth.deadLetterDepth]]);
    } finally {
      await rollback();
    }
  });

  // shortcut: sends config.deployed on gamification_events, where the consumer reads it today; move it to gamification_config when ADR-0046 is built.
  it('config.deployed sets the maintenance copy and an older one does not undo it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from gamification.maintenance_state');
      const at = (s: number) => ({ occurredAt: new Date(Date.UTC(2099, 0, 1, 0, 0, s)) });
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-2', modulesInMaintenance: ['gamification'] }, at(2)));
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-1', modulesInMaintenance: [] }, at(1)));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(await maintenanceSource(db, 'gamification')('gamification')).toEqual({ enabled: true, until: null });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('gamification GDPR export and erasure against Postgres', () => {
  it('exports only the requester’s data, fails closed while Storage is down, skips the write on replay and erases every row on user.deleted', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const { consume, written } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      for (const user of [A, B]) await send(owner, event('lesson.completed', { userId: user, lessonId: id(1) }));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });
      await owner.query(`insert into gamification.placements (placement_id, user_id, building_type, x, y) values ($1, $2, 'house', 0, 0)`, [id(50), A]);
      await owner.query(
        `insert into gamification.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at) values ($1, $2, 'completed', repeat('a', 64), now() + interval '1 day')`,
        [`${A}:${id(51)}`, A],
      );

      const exportId = id(52);
      const failing = consumerFor(db, NOW_MS, async () => Promise.reject(new Error('storage unavailable')));
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: exportId }));
      expect((await failing.consume()).body).toMatchObject({ read: 1, failed: 1 });
      expect(await rows(owner, "select 1 from gamification.outbox where detail_type = 'gdpr.export.part.ready'")).toEqual([]);
      await owner.query('update pgmq.q_gamification_events set vt = now()');
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect(written.map((w) => w.key)).toEqual([`staging/${exportId}/gamification.json`]);
      const part = JSON.parse(written[0]?.body as string) as Record<string, unknown>;
      expect(part).toMatchObject({ module: 'gamification', city: { population: 30 }, placements: [{ building_type: 'house' }], achievements: [{ progress: 1 }] });
      expect(written[0]?.body).not.toContain(B);
      const ready = await owner.query<{ envelope: unknown }>("select envelope from gamification.outbox where detail_type = 'gdpr.export.part.ready'");
      expect(ready.rows.map((r) => assertPublishable('gamification', r.envelope).data)).toEqual([
        { exportRequestId: exportId, module: 'gamification', s3Key: `staging/${exportId}/gamification.json`, bytes: Buffer.byteLength(written[0]?.body as string) },
      ]);
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: id(53) }), { 'replay-name': 'it-replay' });
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect(written).toHaveLength(1);

      const erasureRequestId = id(54);
      const deleted = event('user.deleted', { userId: A, erasureRequestId });
      await send(owner, deleted);
      await send(owner, deleted);
      expect((await consume()).body).toMatchObject({ read: 2, handled: 1, duplicate: 1 });
      const left = await rows(
        owner,
        `select (select count(*) from gamification.cities where user_id = $1) + (select count(*) from gamification.placements where user_id = $1)
              + (select count(*) from gamification.achievements where user_id = $1) + (select count(*) from gamification.ledger where user_id = $1)
              + (select count(*) from gamification.idempotency_keys where user_id = $1) as n,
                (select count(*)::int from gamification.tombstones where user_id = $1) as tombstone`,
        [A],
      );
      expect(left).toEqual([{ n: '0', tombstone: 1 }]);
      const completed = await outbox(owner, 'gdpr.erasure.completed', A);
      expect(completed.map((e) => e.data)).toEqual([
        {
          erasureRequestId,
          userId: A,
          module: 'gamification',
          deletedCounts: expect.objectContaining({ placements: 1, cities: 1, achievements: 1, ledger: 2, idempotency_keys: 1 }),
        },
      ]);
      expect(completed[0]?.meta).toMatchObject({ causationId: deleted.meta.eventId });
      expect(await outbox(owner, 'achievement.unlocked', A)).toEqual([]);
      expect(await city(owner, B)).toEqual([{ level: 1, population: 30, build_points: 30 }]);

      // Late events for the erased student are dropped and seed no city.
      await send(owner, event('lesson.completed', { userId: A, lessonId: id(2) }));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1 });
      expect(await city(owner, A)).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
