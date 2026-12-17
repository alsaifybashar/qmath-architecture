import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { applyConfigDeployed } from '../../../src/maintenance.js';
import { gamificationMaintenance } from '../../../src/gamification/ops/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn, verify } from '../profile/support.js';
import { call, consumerFor, contractErrors, emptyQueue, event, gamificationApi, id, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const SYSTEM = { kind: 'system' } as const;

describe.skipIf(url === undefined)('gamification routes against Postgres', () => {
  it('serves an empty city, then the city, achievements and points the engine built, contract-exact and per student', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const api = gamificationApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'gam07-read-a');
      const b = await signIn(owner, NOW_MS, 'gam07-read-b');
      const t = a.token();

      const empty = await call(api.getCity, '/city', { token: t });
      expect(empty).toMatchObject({ status: 200, headers: { 'cache-control': 'private, no-store' } });
      expect(empty.body).toEqual({ level: 1, population: 0, buildPoints: 0, buildings: [] });
      expect(contractErrors('City', empty.body)).toEqual([]);
      expect((await call(api.getPoints, '/points', { token: t })).body).toEqual({ total: 0, bySource: [] });

      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await send(owner, event('lesson.completed', { userId: a.uid, lessonId: id(1) }));
      await send(owner, event('exercise.attempted', { userId: a.uid, exerciseId: id(2), correct: true }));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });

      const city = await call(api.getCity, '/city', { token: t });
      expect(city.body).toEqual({ level: 1, population: 33, buildPoints: 33, buildings: [] });
      const points = await call(api.getPoints, '/points', { token: t });
      expect(contractErrors('PointsSummary', points.body)).toEqual([]);
      expect(points.body).toEqual({
        total: 33,
        bySource: expect.arrayContaining([
          { source: 'lesson.completed', points: 10 },
          { source: 'exercise.attempted', points: 3 },
          { source: 'achievement.unlocked', points: 20 },
        ]),
      });
      const achievements = await call(api.listAchievements, '/achievements', { token: t });
      expect(contractErrors('AchievementList', achievements.body)).toEqual([]);
      const items = (achievements.body as { items: { achievementId: string; unlockedAt?: string; progress: { current: number; target: number } }[] }).items;
      expect(items.map((i) => [i.progress.current, i.progress.target, i.unlockedAt !== undefined])).toEqual([
        [1, 1, true],
        [1, 50, false],
        [0, 1, false],
        [0, 7, false],
      ]);

      // Another student sees nothing of A's.
      expect((await call(api.getCity, '/city', { token: b.token() })).body).toEqual(empty.body);
      expect((await call(api.getPoints, '/points', { token: b.token() })).body).toEqual({ total: 0, bySource: [] });
      expect(((await call(api.listAchievements, '/achievements', { token: b.token() })).body as { items: unknown[] }).items).toHaveLength(4);

      for (const [h, path] of [[api.getCity, '/city'], [api.getPoints, '/points'], [api.listAchievements, '/achievements']] as const) {
        await expect(call(h, path)).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
        await expect(call(h, path, { token: a.token({ drop: ['qm:uid'] }) })).rejects.toMatchObject({ status: 401 });
      }
    } finally {
      await rollback();
    }
  });

  it('places buildings within points and grid only, with idempotency, and students cannot write the tables directly', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const api = gamificationApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'gam07-place');
      const t = a.token();
      await owner.query('insert into gamification.cities (user_id, build_points, population) values ($1, 30, 30)', [a.uid]);

      const placed = await call(api.placeBuilding, '/city/placements', { token: t, key: id(10), body: { buildingType: 'house', x: 0, y: 0 } });
      expect(placed.status).toBe(201);
      expect(contractErrors('City', placed.body)).toEqual([]);
      expect(placed.body).toMatchObject({ buildPoints: 20, population: 30, buildings: [{ buildingType: 'house', x: 0, y: 0, placedAt: expect.any(String) }] });
      expect(await call(api.placeBuilding, '/city/placements', { token: t, key: id(10), body: { buildingType: 'house', x: 0, y: 0 } })).toEqual(placed);
      await expect(
        call(api.placeBuilding, '/city/placements', { token: t, key: id(10), body: { buildingType: 'park', x: 1, y: 0 } }),
      ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

      const place = (body: object) => call(api.placeBuilding, '/city/placements', { token: t, body });
      await expect(place({ buildingType: 'park', x: 0, y: 0 })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
      await expect(place({ buildingType: 'library', x: 1, y: 1 })).rejects.toMatchObject({ status: 409 });
      await expect(place({ buildingType: 'house', x: 8, y: 0 })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(place({ buildingType: 'castle', x: 1, y: 1 })).rejects.toMatchObject({ status: 400 });
      await expect(place({ buildingType: 'house', x: 1, y: 1, userId: a.uid })).rejects.toMatchObject({ status: 400 });
      await expect(call(api.placeBuilding, '/city/placements', { body: { buildingType: 'house', x: 1, y: 1 } })).rejects.toMatchObject({ status: 401 });
      expect(await owner.query('select build_points, version::int as v from gamification.cities where user_id = $1', [a.uid]).then((r) => r.rows)).toEqual([
        { build_points: 20, v: 2 },
      ]);
      expect((await owner.query('select count(*)::int as n from gamification.placements where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 1 });

      // RLS: the student actor may read its city but not write it; only the module (system actor) places.
      const student = { kind: 'student', claims: await verify(t) } as const;
      await expect(db.run(student, (tx) => tx.query('update gamification.cities set build_points = 9999 where user_id = $1', [a.uid]))).resolves.toMatchObject({
        rowCount: 0,
      });
      await expect(
        db.run(student, (tx) => tx.query(`insert into gamification.placements (placement_id, user_id, building_type, x, y) values ($1, $2, 'house', 2, 2)`, [id(11), a.uid])),
      ).rejects.toThrow();
      expect((await db.run(student, (tx) => tx.query('select build_points from gamification.cities where user_id = $1', [a.uid]))).rows).toEqual([{ build_points: 20 }]);
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('gamification maintenance and outages against Postgres', () => {
  it('answers 503 MAINTENANCE on every student route while health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('gamification');
      const api = gamificationApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'gam07-maint');
      const t = a.token();
      await owner.query('delete from gamification.maintenance_state');
      await db.run(SYSTEM, (tx) => applyConfigDeployed(tx, 'gamification', { version: 'it-1', modulesInMaintenance: ['gamification'] }, '2099-01-01T00:00:00Z'));
      const calls = [
        () => call(api.getCity, '/city', { token: t }),
        () => call(api.placeBuilding, '/city/placements', { token: t, body: { buildingType: 'house', x: 0, y: 0 } }),
        () => call(api.listAchievements, '/achievements', { token: t }),
        () => call(api.getPoints, '/points', { token: t }),
      ];
      for (const route of calls) await expect(route()).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'gamification', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);
      expect(await gamificationMaintenance(db).get()).toMatchObject({ enabled: true });
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 with the database or configuration missing; reads and the consumer fail without writing', async () => {
    const down = createModuleDb('gamification', { connectionString: 'postgresql://qm_gamification:x@127.0.0.1:1/postgres' });
    try {
      const api = gamificationApi(down, NOW_MS, gamificationMaintenance(down));
      await expect(call(api.getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      const { owner, rollback } = await rolledBackAdminDb(url as string);
      try {
        const a = await signIn(owner, NOW_MS, 'gam07-outage');
        await expect(call(api.getCity, '/city', { token: a.token() })).rejects.toThrow();
        await expect(call(api.placeBuilding, '/city/placements', { token: a.token(), body: { buildingType: 'house', x: 0, y: 0 } })).rejects.toThrow();
        await emptyQueue(owner);
        await send(owner, event('lesson.completed', { userId: a.uid }));
        await expect(consumerFor(down, NOW_MS).consume()).rejects.toThrow();
        expect((await owner.query('select count(*)::int as n from pgmq.q_gamification_events')).rows[0]).toEqual({ n: 1 });
        expect((await owner.query('select count(*)::int as n from gamification.ledger where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 0 });
      } finally {
        await rollback();
      }
    } finally {
      await down.end();
    }
    const { dbFor, rollback } = await rolledBackAdminDb(url as string);
    try {
      await expect(call(gamificationApi(dbFor('gamification'), NOW_MS, undefined, false).getHealth, '/health')).rejects.toMatchObject({
        status: 503,
        code: 'DEPENDENCY_UNAVAILABLE',
      });
      expect((await call(gamificationApi(dbFor('gamification'), NOW_MS).getHealth, '/health')).status).toBe(200);
    } finally {
      await rollback();
    }
  });
});
