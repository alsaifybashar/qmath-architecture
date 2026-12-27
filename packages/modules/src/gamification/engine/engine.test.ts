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
function store(seed: { population?: number } = {}) {
  const ledger = new Map<string, { source: string; points: number }>();
  const days = new Map<string, string>();
  const islands = new Map<string, number>();
  const progress = new Map<string, { progress: number; unlockedAt: string | null }>();
  const cities = new Map<string, { level: number; population: number; build_points: number; version: number }>();
  if (seed.population !== undefined) cities.set(USER, { level: 1, population: seed.population, build_points: 0, version: 1 });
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
          days.set(key, String(v[5]));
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
      } else if (text.includes('from gamification.ledger where source_event_id')) {
        const day = days.get(String(v[0]));
        if (day) rows.push({ day });
      } else if (text.includes('sum(points)')) {
        const self = [...ledger].filter(([k, l]) => days.get(k) === v[1] && ['planner.item.completed', 'focus.session'].includes(l.source));
        rows.push({ xp: 0, self_reported: self.reduce((sum, [, l]) => sum + l.points, 0), focus_min: 0 });
      } else if (text.includes('insert into gamification.islands')) {
        islands.set(String(v[1]), (islands.get(String(v[1])) ?? 0) + Number(v[4]));
      } else if (text.includes('from gamification.islands')) {
        const xp = islands.get(String(v[1]));
        if (xp !== undefined) rows.push({ xp, xp_per_level: 40 });
      } else if (!/advisory_xact_lock|from gamification\.goals/.test(text)) {
        throw new Error(`unexpected statement: ${text}`);
      }
      return { rows: rows as R[] };
    },
  };
  return { tx, ledger, progress, cities, islands, fail: (fragment: string) => void (failOn = fragment) };
}

let n = 0;
function study<K extends StudyEvent['detailType']>(detailType: K, data: Partial<(typeof eventFixtures)[K]['data']> = {}, at?: string): StudyEvent {
  const f = eventFixtures[detailType];
  const meta = { ...f.meta, eventId: `01JG0B${String(++n).padStart(20, '0')}`, ...(at === undefined ? {} : { occurredAt: at }) };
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

  it('fills the city until the contract step, but reports no level of it', async () => {
    const s = store({ population: 95 });
    expect((await engine.apply(s.tx, study('lesson.completed'))).levelChanged).toBeUndefined();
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

describe('createCityEngine: islands (ADR-0059)', () => {
  const SUNDAY = '2027-01-10T22:59:00Z'; // 23:59 in Stockholm
  const MONDAY = '2027-01-10T23:00:00Z'; // 00:00 in Stockholm

  it('puts XP on the island of the Stockholm week in which the study happened, also when it arrives late', async () => {
    const s = store();
    await engine.apply(s.tx, study('exercise.attempted', { exerciseId: 'exe_1' }, MONDAY));
    await engine.apply(s.tx, study('exercise.attempted', { exerciseId: 'exe_2' }, SUNDAY));
    expect([...s.islands]).toEqual([['2027-01-11', POINTS.exercise], ['2027-01-04', POINTS.exercise]]);
  });

  it('pays 2 for the same exercise in a later week, once, and does not count it as a new exercise', async () => {
    const s = store();
    const again = (at: string) => engine.apply(s.tx, study('exercise.attempted', { exerciseId: 'exe_1' }, at));
    await again(SUNDAY);
    await again(SUNDAY);
    await again(MONDAY);
    await again(MONDAY);
    expect(s.islands.get('2027-01-04')).toBe(POINTS.exercise);
    expect(s.islands.get('2027-01-11')).toBe(POINTS.repeat);
    expect([...s.progress.values()].map((p) => p.progress)).toEqual([1]);
  });

  it('reports each new level of the island of this week once, up to level 7, and none of an earlier week', async () => {
    const s = store();
    const lesson = async (i: number, at?: string) => (await engine.apply(s.tx, study('lesson.completed', { lessonId: `les_${i}` }, at))).levelChanged;
    const changes = [];
    // The first lesson gives 30 XP and each other one 10, with 40 XP for a level.
    for (let i = 0; i < 40; i++) changes.push(await lesson(i, AT));
    expect(changes.filter(Boolean)).toEqual([1, 2, 3, 4, 5, 6].map((n) => ({ userId: USER, previousLevel: n, level: n + 1 })));
    const late = [];
    for (let i = 40; i < 80; i++) late.push(await lesson(i, '2026-12-13T12:00:00Z'));
    expect(s.islands.get('2026-12-07')).toBe(400);
    expect(late.filter(Boolean)).toEqual([]);
  });

  it('caps completed planner items at half a daily goal per day', async () => {
    const s = store();
    for (let i = 0; i < 15; i++) await engine.apply(s.tx, study('planner.item.completed', { itemId: `itm_${i}` }, SUNDAY));
    expect(s.islands.get('2027-01-04')).toBe(20);
    await engine.apply(s.tx, study('planner.item.completed', { itemId: 'itm_next' }, MONDAY));
    expect(s.islands.get('2027-01-11')).toBe(POINTS.plannerItem);
  });

  it('pays once for a topic that becomes strong', async () => {
    const s = store();
    const topics = [{ topicId: 'top_a', mastery: 0.8, delta: 0.1 }];
    await engine.apply(s.tx, study('profile.mastery.updated', { topics }, SUNDAY));
    await engine.apply(s.tx, study('profile.mastery.updated', { topics }, MONDAY));
    expect([...s.islands]).toEqual([['2027-01-04', POINTS.strongTopic]]);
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
