import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createCoursePlan } from './index.js';

const COURSE = '01JTESTCNTC000000000000001';
type Row = { id: string; item_type: string; locale: string; lesson_id: string | null; chapter: unknown };
const lesson = (id: string, locales = ['en', 'sv'], chapter: unknown = null): Row[] => locales.map((locale) => ({ id, item_type: 'lesson', locale, lesson_id: null, chapter }));
const exercise = (id: string, lesson_id: string | null, locales = ['en', 'sv']): Row[] => locales.map((locale) => ({ id, item_type: 'exercise', locale, lesson_id, chapter: null }));

/** `rows` as the database returns them: by position and ID, the newest version first. */
const order = (chapters: string[][] | undefined, rows: Row[]) => {
  const { db, calls } = fakeDb((text) => {
    if (!text.includes('from content.courses')) return rows;
    return chapters === undefined ? [] : [{ chapters: chapters.map((lessonIds, i) => ({ title: { en: `C${i}`, sv: `K${i}` }, lessonIds })) }];
  });
  return { calls, ids: createCoursePlan(db).exerciseOrder(COURSE) };
};

describe('createCoursePlan().exerciseOrder', () => {
  it('goes by chapter, lesson and place in the lesson, with a lesson outside the chapters last, read as content (system)', async () => {
    const { calls, ids } = order(
      [['L3', 'L1'], ['L2']],
      [...lesson('L0'), ...exercise('E1', 'L2'), ...lesson('L1'), ...exercise('E9', 'L1'), ...exercise('E3', 'L1'), ...lesson('L2'), ...exercise('E4', 'L3'), ...lesson('L3'), ...exercise('E0', 'L0')],
    );
    // Within a chapter the position of the lesson counts, as in the outline.
    expect(await ids).toEqual(['E9', 'E3', 'E4', 'E1', 'E0']);
    expect(calls.every((c) => c.actor.kind === 'system' && c.values[0] === COURSE)).toBe(true);
  });

  it('keeps the lessons of a chapter that only their bodies name together', async () => {
    const [a, b] = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
    const rows = [...lesson('L1', ['en'], a), ...lesson('L2', ['en'], b), ...lesson('L3', ['en'], a), ...['1', '2', '3'].flatMap((n) => exercise(`E${n}`, `L${n}`, ['en']))];
    expect(await order([], rows).ids).toEqual(['E1', 'E3', 'E2']);
  });

  it('leaves out an exercise whose lesson is not live in a language of the exercise, or that has none', async () => {
    const rows = [...lesson('L1', ['en']), ...exercise('E1', 'L1', ['sv']), ...exercise('E2', 'OFFLINE'), ...exercise('E3', null), ...exercise('E4', 'L1', ['sv', 'en'])];
    expect(await order([['L1']], rows).ids).toEqual(['E4']);
  });

  it('takes the lesson of the newest live version when the languages differ', async () => {
    const rows = [...lesson('L1'), ...lesson('L2'), ...exercise('E1', 'L2', ['en']), ...exercise('E1', 'L1', ['sv']), ...exercise('E2', 'L1')];
    expect(await order([['L1', 'L2']], rows).ids).toEqual(['E2', 'E1']);
  });

  it('is empty for an unknown or archived course and throws on a database failure', async () => {
    expect(await order(undefined, lesson('L1')).ids).toEqual([]);
    await expect(createCoursePlan(fakeDb(() => new Error('db down')).db).exerciseOrder(COURSE)).rejects.toThrow('db down');
  });
});

describe('createCoursePlan().topicLinks', () => {
  it('gives the earlier topics of each linked topic, read as content (system)', async () => {
    const { db, calls } = fakeDb(() => [{ id: 'T2', builds_on: ['T1', 'T0'] }]);
    expect(await createCoursePlan(db).topicLinks()).toEqual(new Map([['T2', ['T1', 'T0']]]));
    expect(calls.map((c) => c.actor.kind)).toEqual(['system']);
  });

  it('throws on a database failure', async () => {
    await expect(createCoursePlan(fakeDb(() => new Error('db down')).db).topicLinks()).rejects.toThrow('db down');
  });
});
