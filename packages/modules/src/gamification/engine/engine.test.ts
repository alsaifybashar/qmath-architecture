import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { gamificationEventHandlers } from '../events/handlers.js';
import type { StudyEvent } from '../events/handlers.js';
import { createCityEngine } from './engine.js';
import { POINTS } from './rules.js';

const USER = eventFixtures['lesson.completed'].data.userId;
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const AT = new Date(NOW).toISOString();

/** The gamification tables in memory, answering exactly the statements the engine sends. */
function store(seed: { population?: number; level?: number } = {}) {
  const ledger = new Map<string, { source: string; points: number }>();
  const progress = new Map<string, { progress: number; unlockedAt: string | null }>();
  const cities = new Map<string, { level: number; population: number; build_points: number; version: number }>();
  if (seed.population !== undefined) cities.set(USER, { level: seed.level ?? 1, population: seed.population, build_points: 0, version: 1 });
  let failOn: string | undefined;

  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      if (failOn && text.includes(failOn)) throw new Error('database is down');
      const v = values as unknown[];
      const rows: object[] = [];
      if (text.includes('insert into gamification.ledger')) {
        const key = String(v[2]);
        if (!ledger.has(key)) {
          ledger.set(key, { source: String(v[3]), points: Number(v[4]) });
          rows.push({});
        }
      } else if (text.includes('insert into gamification.achievements')) {
        const key = String(v[1]);
        const row = progress.get(key) ?? { progress: 0, unlockedAt: null };
        const value = Number(v[2]);
        row.progress = text.includes('greatest') ? Math.max(row.progress, value) : row.progress + value;
        progress.set(key, row);
      } else if (text.includes('update gamification.achievements')) {
        const row = progress.get(String(v[1]));
        if (row && row.unlockedAt === null && row.progress >= Number(v[3])) {
          row.unlockedAt = String(v[2]);
          rows.push({});
        }
      } else if (text.includes('insert into gamification.cities')) {
        if (!cities.has(USER)) cities.set(USER, { level: 1, population: 0, build_points: 0, version: 1 });
      } else if (text.includes('from gamification.cities')) {
        const c = cities.get(USER);
        if (c) rows.push({ ...c, version: String(c.version) });
      } else if (text.includes('update gamification.cities')) {
        const c = cities.get(USER);
        if (c) Object.assign(c, { population: c.population + Number(v[1]), build_points: c.build_points + Number(v[1]), level: Number(v[2]), version: c.version + 1 });
      } else {
        throw new Error(`unexpected statement: ${text}`);
      }
      return { rows: rows as R[] };
    },
  };
  return { tx, ledger, progress, cities, fail: (fragment: string) => void (failOn = fragment) };
}

let n = 0;
function study<K extends StudyEvent['detailType']>(detailType: K, data: Partial<(typeof eventFixtures)[K]['data']> = {}): StudyEvent {
  const f = eventFixtures[detailType];
  const meta = { ...f.meta, eventId: `01JG0B${String(++n).padStart(20, '0')}` };
  return { detailType, source: 'qmath.test', meta, data: { ...f.data, ...data } } as unknown as StudyEvent;
}

const engine = createCityEngine({ now: () => NOW });
const handlers = gamificationEventHandlers({ engine, writeExportPart: async () => undefined });

describe('createCityEngine: happy path', () => {
  it('a first lesson seeds the city, credits points, unlocks First lesson and pays its bonus', async () => {
    const s = store();
    const outcome = await engine.apply(s.tx, study('lesson.completed'));
    expect(outcome).toEqual({
      unlocked: [{ userId: USER, achievementId: '01JG0A0000000000000000ACH1', category: 'LESSONS', unlockedAt: AT, pointsAwarded: POINTS.achievement }],
    });
    const earned = POINTS.lesson + POINTS.achievement;
    expect(s.cities.get(USER)).toEqual({ level: 1, population: earned, build_points: earned, version: 2 });
    expect([...s.ledger.values()]).toEqual([
      { source: 'lesson.completed', points: POINTS.lesson },
      { source: 'achievement.unlocked', points: POINTS.achievement },
    ]);
  });

  it('reports a level change when the points cross a level', async () => {
    const s = store({ population: 95 });
    const outcome = await engine.apply(s.tx, study('planner.item.completed'));
    expect(outcome.levelChanged).toBeUndefined();
    const second = await engine.apply(s.tx, study('lesson.completed', { lessonId: 'les_other' }));
    expect(second.levelChanged).toEqual({ userId: USER, previousLevel: 1, level: 2 });
    expect(s.cities.get(USER)?.level).toBe(2);
  });

  it('unlocks 50 exercises on the 50th distinct correct exercise', async () => {
    const s = store();
    for (let i = 1; i < 50; i++) expect((await engine.apply(s.tx, study('exercise.attempted', { exerciseId: `exe_${i}` }))).unlocked).toEqual([]);
    expect((await engine.apply(s.tx, study('exercise.attempted', { exerciseId: 'exe_50' }))).unlocked.map((u) => u.category)).toEqual(['EXERCISES']);
  });

  it('a streak only advances the achievement; an older, shorter streak arriving late does not lower it', async () => {
    const s = store();
    const seven = await engine.apply(s.tx, study('study.streak.updated', { currentDays: 7 }));
    expect(seven.unlocked.map((u) => u.category)).toEqual(['STREAKS']);
    expect((await engine.apply(s.tx, study('study.streak.updated', { currentDays: 3 }))).unlocked).toEqual([]);
    expect(s.progress.get('01JG0A0000000000000000ACH4')?.progress).toBe(7);
    expect(s.cities.get(USER)?.population).toBe(POINTS.achievement);
  });

  it('a failed final exam pays for taking it and unlocks nothing', async () => {
    const s = store();
    expect(await engine.apply(s.tx, study('exam.graded', { passed: false }))).toEqual({ unlocked: [] });
    expect(s.cities.get(USER)?.population).toBe(POINTS.examTaken);
  });
});

describe('createCityEngine: retries and idempotency', () => {
  it('a redelivered event changes nothing', async () => {
    const s = store();
    const event = study('lesson.completed');
    await engine.apply(s.tx, event);
    const before = structuredClone(s.cities.get(USER));
    expect(await engine.apply(s.tx, event)).toEqual({ unlocked: [] });
    expect(s.cities.get(USER)).toEqual(before);
    expect(s.ledger.size).toBe(2);
  });

  it('redoing the same lesson under a new eventId pays nothing', async () => {
    const s = store();
    await engine.apply(s.tx, study('lesson.completed'));
    expect(await engine.apply(s.tx, study('lesson.completed'))).toEqual({ unlocked: [] });
    expect(s.progress.get('01JG0A0000000000000000ACH1')?.progress).toBe(1);
  });

  it('a second final exam.graded for the same attempt (a correction) grants nothing again (ADR-0045)', async () => {
    const s = store();
    expect((await engine.apply(s.tx, study('exam.graded'))).unlocked.map((u) => u.category)).toEqual(['EXAMS']);
    const before = structuredClone(s.cities.get(USER));
    expect(await engine.apply(s.tx, study('exam.graded', { score: 18 }))).toEqual({ unlocked: [] });
    expect(s.cities.get(USER)).toEqual(before);
  });

  it('a provisional exam grade earns nothing and leaves the attempt to its final grade', async () => {
    const s = store();
    expect(await engine.apply(s.tx, study('exam.graded', { final: false }))).toEqual({ unlocked: [] });
    expect(s.ledger.size).toBe(0);
    expect((await engine.apply(s.tx, study('exam.graded'))).unlocked).toHaveLength(1);
  });

  it('an incorrect exercise touches no table', async () => {
    const s = store();
    s.fail('gamification.');
    await expect(engine.apply(s.tx, study('exercise.attempted', { correct: false }))).resolves.toEqual({ unlocked: [] });
  });
});

describe('createCityEngine: failure isolation', () => {
  it('a database error propagates from the engine, so the handler writes no event and the message is retried', async () => {
    const s = store();
    s.fail('gamification.cities');
    const outbox: string[] = [];
    const tx: Sql = {
      query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
        if (text.includes('outbox')) outbox.push(String(values[2]));
        return text.includes('outbox') ? { rows: [] as R[] } : s.tx.query<R>(text, values);
      },
    };
    const handler = handlers['lesson.completed'];
    const event = study('lesson.completed') as never;
    await expect(handler?.(event, { tx, replayName: null, sideEffects: true })).rejects.toThrow('database is down');
    expect(outbox).toEqual([]);
  });

  it('through the real handler, an unlock reaches the outbox with the causing eventId', async () => {
    const s = store();
    const outbox: unknown[] = [];
    const tx: Sql = {
      query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
        if (!text.includes('outbox')) return s.tx.query<R>(text, values);
        outbox.push(JSON.parse(String(values[3])));
        return { rows: [] as R[] };
      },
    };
    const event = study('lesson.completed');
    await handlers['lesson.completed']?.(event as never, {
      tx,
      replayName: null,
      sideEffects: true,
    });
    expect(outbox).toMatchObject([{ 'detail-type': 'achievement.unlocked', meta: { causationId: event.meta.eventId }, data: { category: 'LESSONS' } }]);
  });
});
