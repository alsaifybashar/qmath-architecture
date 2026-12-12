import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { ACHIEVEMENTS } from '../domain/city.js';
import { contractErrors } from './contract.test-helper.js';
import { createGamificationApi } from './handlers.js';
import type { ApiContext, GamificationHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const NOW = Date.parse('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', role: 'authenticated' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; configured?: boolean; token?: string | undefined } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const api = createGamificationApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'gamification', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls };
}

async function call(handler: GamificationHandler, init: { headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request('https://qmath.test/api/gamification/v1/x', {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  try {
    return { result: await handler(request, ctx, undefined), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string } };
  }
}

const cityRow = (points: number, level = 1) => ({ level, population: 12, build_points: points, version: '4' });
const placed = { building_type: 'house', x: 1, y: 2, created_at: new Date(NOW) };

/** A city with `points`, the cell (3,3) taken, and a compare-and-set that succeeds unless `raced`. */
const world =
  (points: number, opts: { raced?: boolean; insertError?: Error } = {}): Responder =>
  (text, values) => {
    if (text.includes('from gamification.cities')) return [cityRow(points)];
    if (text.includes('select 1 from gamification.placements')) return values[1] === 3 && values[2] === 3 ? [{}] : [];
    if (text.includes('update gamification.cities')) return opts.raced ? [] : [{ ...cityRow(points - Number(values[2])), version: '5' }];
    if (text.includes('insert into gamification.placements')) return opts.insertError;
    if (text.includes('from gamification.placements')) return [placed];
    return undefined;
  };

describe('GET /v1/city', () => {
  it('returns the verified user’s city, read as the student', async () => {
    const { api, calls } = setup(world(40));
    const { result } = await call(api.getCity);
    expect(result?.body).toEqual({ level: 1, population: 12, buildPoints: 40, buildings: [{ buildingType: 'house', x: 1, y: 2, placedAt: '2026-12-12T10:00:00.000Z' }] });
    expect(contractErrors('City', result?.body)).toEqual([]);
    expect(calls.every((c) => c.actor.kind === 'student' && c.values[0] === USER)).toBe(true);
  });

  it('shows an empty level-1 city before the city is seeded', async () => {
    const { result } = await call(setup().api.getCity);
    expect(result?.body).toEqual({ level: 1, population: 0, buildPoints: 0, buildings: [] });
  });

  it('refuses a missing token and maintenance', async () => {
    expect((await call(setup(undefined, { token: undefined }).api.getCity)).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup(undefined, { maintenance: true }).api.getCity)).error?.code).toBe('MAINTENANCE');
  });
});

describe('POST /v1/city/placements', () => {
  it('spends the points with a version check and places the building as the module', async () => {
    const { api, calls } = setup(world(40));
    const { result } = await call(api.placeBuilding, { body: { buildingType: 'school', x: 7, y: 0 } });
    expect(result?.status).toBe(201);
    expect(result?.body).toMatchObject({ buildPoints: 10 });
    expect(contractErrors('City', result?.body)).toEqual([]);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('update gamification.cities'))?.values).toEqual([USER, '4', 30]);
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(1)).toEqual([USER, 'b2c', 'school', 7, 0]);
  });

  it('refuses cells outside the grid, unknown types, extra fields and a userId in the body', async () => {
    const { api, calls } = setup(world(100));
    for (const body of [{ buildingType: 'house', x: 8, y: 0 }, { buildingType: 'castle', x: 0, y: 0 }, { buildingType: 'house', x: -1, y: 0 }, { buildingType: 'house', x: 0, y: 0, userId: USER }]) {
      expect((await call(api.placeBuilding, { body })).error?.code).toBe('VALIDATION_FAILED');
    }
    expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
  });

  it('answers 409 for a taken cell, too few points, a concurrent change or a racing insert', async () => {
    expect((await call(setup(world(100)).api.placeBuilding, { body: { buildingType: 'house', x: 3, y: 3 } })).error?.code).toBe('CONFLICT');
    expect((await call(setup(world(9)).api.placeBuilding, { body: { buildingType: 'house', x: 0, y: 0 } })).error?.code).toBe('CONFLICT');
    expect((await call(setup(world(100, { raced: true })).api.placeBuilding, { body: { buildingType: 'house', x: 0, y: 0 } })).error?.code).toBe('CONFLICT');
    const unique = Object.assign(new Error('duplicate key'), { code: '23505' });
    expect((await call(setup(world(100, { insertError: unique })).api.placeBuilding, { body: { buildingType: 'house', x: 0, y: 0 } })).error?.code).toBe('CONFLICT');
  });

  it('replays an Idempotency-Key without spending twice', async () => {
    const { api, calls } = setup(world(40));
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await call(api.placeBuilding, { body: { buildingType: 'house', x: 0, y: 0 }, headers });
    expect((await call(api.placeBuilding, { body: { buildingType: 'house', x: 0, y: 0 }, headers })).result).toEqual(first.result);
    expect(calls.filter((c) => c.text.includes('update gamification.cities')).length).toBe(1);
    expect((await call(api.placeBuilding, { body: { buildingType: 'park', x: 0, y: 0 }, headers })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('GET /v1/achievements', () => {
  it('lists every achievement with the user’s progress, capped at the target', async () => {
    const [first, second] = ACHIEVEMENTS;
    const rows = [
      { achievement_id: first?.achievementId, progress: 3, unlocked_at: new Date(NOW) },
      { achievement_id: second?.achievementId, progress: 20, unlocked_at: null },
    ];
    const { result } = await call(setup((text) => (text.includes('from gamification.achievements') ? rows : undefined)).api.listAchievements);
    expect(contractErrors('AchievementList', result?.body)).toEqual([]);
    const items = (result?.body as { items: { unlockedAt?: string; progress: { current: number } }[] }).items;
    expect(items).toHaveLength(ACHIEVEMENTS.length);
    expect(items[0]).toMatchObject({ unlockedAt: '2026-12-12T10:00:00.000Z', progress: { current: 1, target: 1 } });
    expect(items[1]).toMatchObject({ progress: { current: 20, target: 50 } });
    expect(items[1]?.unlockedAt).toBeUndefined();
  });
});

describe('GET /v1/points', () => {
  it('sums the ledger by source', async () => {
    const rows = [{ source: 'exam.graded', points: 30 }, { source: 'lesson.completed', points: 12 }];
    const { result } = await call(setup((text) => (text.includes('from gamification.ledger') ? rows : undefined)).api.getPoints);
    expect(result?.body).toEqual({ total: 42, bySource: rows });
    expect(contractErrors('PointsSummary', result?.body)).toEqual([]);
  });
});

describe('GET /v1/health', () => {
  it('checks Postgres and configuration only, even in maintenance', async () => {
    const { api, calls } = setup(undefined, { maintenance: true });
    expect((await call(api.getHealth)).result?.body).toEqual({ status: 'ok', module: 'gamification', version: 'abc123' });
    expect(calls).toEqual([expect.objectContaining({ actor: { kind: 'system' } })]);
  });

  it('answers 503 on missing configuration or a failed probe', async () => {
    expect((await call(setup(undefined, { configured: false }).api.getHealth)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect((await call(setup(() => new Error('down')).api.getHealth)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
