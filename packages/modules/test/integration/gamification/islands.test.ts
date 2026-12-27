import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, consumerFor, contractErrors, corr, emptyQueue, event, gamificationApi, id, outbox, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const MIN = 60_000;
// Token checks use the real clock, so "now" is today; the finished week is the one before.
const NOW_MS = Date.now();
const WEEK_AGO = new Date(NOW_MS - 7 * 24 * 60 * MIN);
const TOPIC = id(90);

async function world(name: string) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  const db = dbFor('gamification');
  const a = await signIn(owner, NOW_MS, `${name}-a`);
  const b = await signIn(owner, NOW_MS, `${name}-b`);
  await emptyQueue(owner);
  return { db, owner, rollback, a, b, at: (ms: number) => gamificationApi(db, NOW_MS + ms), consume: consumerFor(db, NOW_MS).consume };
}
type Body = { weekStart: string; reviewWeek: string };

describe.skipIf(url === undefined)('islands against Postgres', () => {
  it('grows an island with its topics, keeps students apart and lists, reviews and closes the week before', async () => {
    const w = await world('isl-grow');
    try {
      const api = w.at(0);
      const t = w.a.token();
      const empty = await call(api.getIsland, '/island', { token: t });
      expect(contractErrors('Island', empty.body)).toEqual([]);
      expect(empty.body).toMatchObject({ xp: 0, level: 1, xpPerLevel: 40, topics: [], dailyGoal: 40 });

      const lesson = event('lesson.completed', { userId: w.a.uid, lessonId: id(1), topicIds: [TOPIC] });
      await send(w.owner, lesson);
      await send(w.owner, lesson);
      await send(w.owner, event('profile.mastery.updated', { userId: w.a.uid, topics: [{ topicId: TOPIC, mastery: 0.8, delta: 0.1 }] }));
      await send(w.owner, event('exercise.attempted', { userId: w.a.uid, exerciseId: id(2), topicIds: [TOPIC], correct: true }, { occurredAt: WEEK_AGO }));
      expect((await w.consume()).body).toMatchObject({ handled: 3, duplicate: 1, failed: 0 });

      const island = (await call(api.getIsland, '/island', { token: t })).body as Body;
      expect(contractErrors('Island', island)).toEqual([]);
      // Lesson 10, first lesson 20, strong topic 15.
      expect(island).toMatchObject({ xp: 45, level: 2, topics: [{ topicId: TOPIC, xp: 25, strong: true }], today: { xp: 45 } });
      const week = island.reviewWeek;
      expect(week).toBeDefined();
      expect((await call(api.getIsland, '/island', { token: w.b.token() })).body).toMatchObject({ xp: 0 });

      const list = await call(api.listIslands, '/islands', { token: t });
      expect(contractErrors('IslandPage', list.body)).toEqual([]);
      expect(list.body).toMatchObject({ items: [{ weekStart: week, xp: 3, level: 1 }], nextCursor: null });

      const params = { weekStart: week };
      const review = await call(api.getIslandReview, `/islands/${week}`, { token: t, params });
      expect(contractErrors('IslandReview', review.body)).toEqual([]);
      expect(review.body).toMatchObject({ island: { xp: 3 }, bySource: [{ source: 'exercise.attempted', count: 1, xp: 3 }] });
      await expect(call(api.getIslandReview, `/islands/${week}`, { token: w.b.token(), params })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(call(api.markIslandReviewed, '/x', { method: 'POST', token: w.b.token(), params })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const current = { weekStart: island.weekStart };
      await expect(call(api.markIslandReviewed, '/x', { method: 'POST', token: t, params: current })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      for (let i = 0; i < 2; i++) expect((await call(api.markIslandReviewed, '/x', { method: 'POST', token: t, params })).status).toBe(204);
      expect((await call(api.getIsland, '/island', { token: t })).body).not.toHaveProperty('reviewWeek');

      const progress = await call(api.getProgress, '/progress', { token: t });
      expect(contractErrors('Progress', progress.body)).toEqual([]);
      expect((progress.body as { days: { xp: number }[] }).days.map((d) => d.xp)).toEqual([3, 45]);
      expect(progress.body).toMatchObject({ topics: [{ topicId: TOPIC, xp: 28, focusMin: 0 }] });
    } finally {
      await w.rollback();
    }
  });

  it('pages through the archive without a gap or a repeat', async () => {
    const w = await world('isl-page');
    try {
      await w.owner.query(
        `insert into gamification.islands (user_id, week_start, biome, xp_per_level)
         select $1, date '2026-01-05' + 7 * n, 'winter', 40 from generate_series(0, 4) n`,
        [w.a.uid],
      );
      const seen: string[] = [];
      let cursor: string | null = '';
      while (cursor !== null) {
        const page = await call(w.at(0).listIslands, `/islands?limit=2${cursor ? `&cursor=${cursor}` : ''}`, { token: w.a.token() });
        const body = page.body as { items: { weekStart: string }[]; nextCursor: string | null };
        seen.push(...body.items.map((i) => i.weekStart));
        cursor = body.nextCursor;
      }
      expect(seen).toEqual(['2026-02-02', '2026-01-26', '2026-01-19', '2026-01-12', '2026-01-05']);
    } finally {
      await w.rollback();
    }
  });

  it('runs one focus session at a time, settles a forgotten one at its end and caps what the day gives', async () => {
    const w = await world('isl-focus');
    try {
      const t = w.a.token();
      const start = (ms: number, minutes: number) => call(w.at(ms).startFocusSession, '/focus-sessions', { token: t, body: { minutes, topicId: TOPIC } });
      const first = await start(0, 90);
      expect(first.status).toBe(201);
      expect(contractErrors('FocusSession', first.body)).toEqual([]);
      await expect(start(MIN, 15)).rejects.toMatchObject({ code: 'CONFLICT' });
      expect((await call(w.at(MIN).getIsland, '/island', { token: t })).body).toMatchObject({ focus: first.body as object, xp: 0 });

      const params = { sessionId: (first.body as { sessionId: string }).sessionId };
      await expect(call(w.at(MIN).endFocusSession, '/x', { method: 'POST', token: w.b.token(), params })).rejects.toMatchObject({ code: 'NOT_FOUND' });

      await expect(call(w.at(MIN).endFocusSession, '/x', { method: 'POST', token: t, params: { sessionId: 'x\0' } })).rejects.toMatchObject({ code: 'NOT_FOUND' });

      // The student comes back much later on: 90 minutes count, not more, and the day gives at most 20 XP.
      await call(w.at(300 * MIN).getIsland, '/island', { token: t });
      const ended = await call(w.at(301 * MIN).endFocusSession, '/x', { method: 'POST', token: t, params });
      expect(ended.body).toEqual({ minutes: 90, xp: 20 });
      expect(contractErrors('FocusResult', ended.body)).toEqual([]);
      expect((await call(w.at(301 * MIN).getProgress, '/progress', { token: t })).body).toMatchObject({ topics: [{ topicId: TOPIC, xp: 20, focusMin: 90 }] });
    } finally {
      await w.rollback();
    }
  });

  it('tells once when a focus session gives the island its last level', async () => {
    const w = await world('isl-last');
    try {
      const t = w.a.token();
      const { weekStart } = (await call(w.at(0).getIsland, '/island', { token: t })).body as Body;
      await w.owner.query(`insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level) values ($1, $2, 'winter', 239, 40)`, [w.a.uid, weekStart]);
      const session = await call(w.at(-3 * MIN).startFocusSession, '/focus-sessions', { token: t, body: { minutes: 15 } });
      const params = { sessionId: (session.body as { sessionId: string }).sessionId };
      for (let i = 0; i < 2; i++) await call(w.at(0).endFocusSession, '/x', { method: 'POST', token: t, params });
      const told = await outbox(w.owner, 'city.level.changed', w.a.uid);
      expect(told.map((e) => e.data)).toEqual([{ userId: w.a.uid, previousLevel: 6, level: 7 }]);
      expect(told[0]?.meta.correlationId).toBe(corr.correlationId);
    } finally {
      await w.rollback();
    }
  });

  it('ends early, gives nothing for under 3 minutes, and leaves no island behind', async () => {
    const w = await world('isl-short');
    try {
      const t = w.a.token();
      const session = await call(w.at(0).startFocusSession, '/focus-sessions', { token: t, body: { minutes: 15 } });
      const params = { sessionId: (session.body as { sessionId: string }).sessionId };
      expect((await call(w.at(2 * MIN).endFocusSession, '/x', { method: 'POST', token: t, params })).body).toEqual({ minutes: 2, xp: 0 });
      expect((await w.owner.query('select 1 from gamification.islands where user_id = $1', [w.a.uid])).rows).toEqual([]);
    } finally {
      await w.rollback();
    }
  });

  it('a new goal counts from the next island', async () => {
    const w = await world('isl-goal');
    try {
      const t = w.a.token();
      await send(w.owner, event('exercise.attempted', { userId: w.a.uid, exerciseId: id(3), correct: true }));
      await w.consume();
      expect((await call(w.at(0).setGoal, '/goal', { method: 'PUT', token: t, body: { dailyXp: 70 } })).body).toEqual({ dailyXp: 70 });
      expect((await call(w.at(0).getIsland, '/island', { token: t })).body).toMatchObject({ xpPerLevel: 40, dailyGoal: 70 });
      await expect(call(w.at(0).setGoal, '/goal', { method: 'PUT', token: t, body: { dailyXp: 50 } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    } finally {
      await w.rollback();
    }
  });
});
