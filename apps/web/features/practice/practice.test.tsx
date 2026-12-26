import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import Page, { generateMetadata } from '../../app/[locale]/(app)/practice/[courseId]/[[...topic]]/page';
import { LOCALES } from '../../i18n/config';
import { clearAllLocal } from '../exams/answers';
import type { ApiResult } from '../exams/api';
import type { Attempt } from '../exercises/api';
import { practiceMessages } from './messages';
import { SET_SIZE, loadSaved, newSet, openSet, save, summarise, withAnswer, type PracticeSet, type SavedSet } from './practice-set';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/practice/C/T',
  notFound: () => {
    throw new Error('not found');
  },
}));
const { PracticeBody } = await import('./practice-view');

const exercise = (exerciseId: string) => ({ exerciseId, type: 'numeric', stem: `Stem ${exerciseId}` });
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const refused = (status: number, code: string): ApiResult<never> => ({ ok: false, problem: { status, code } });
const result = (exerciseId: string): Attempt => ({ attemptId: '', exerciseId, status: 'GRADED', correct: false, submittedAt: '2026-12-26T10:00:00Z' });

/** `locked` exercises are left out by content. */
function api(itemIds: string[], unattemptedCount: number, locked: string[] = []) {
  return {
    pick: vi.fn(async () => ok({ itemIds, unattemptedCount })),
    exercises: vi.fn(async (ids: readonly string[]) => ok({ items: ids.filter((id) => !locked.includes(id)).map(exercise) })),
  };
}
const idsOf = (set: ApiResult<PracticeSet>) => (set.ok ? set.body.saved.exerciseIds : set.problem);

describe('newSet', () => {
  it('keeps the order, fills the set past locked exercises and stops at its size', async () => {
    const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const set = await newSet('C', 'T', undefined, api(ids, 7, ['B']));
    expect(idsOf(set)).toEqual(['A', 'C', 'D', 'E', 'F']);
    expect(set.ok && set.body.exercises).toHaveLength(SET_SIZE);
    expect(set.ok && set.body.saved.repeats).toBe(false);
  });

  it('puts the exercises just done last, though adaptive has not heard of them yet', async () => {
    const previous: SavedSet = { exerciseIds: ['A', 'B'], results: { A: result('A') }, repeats: false };
    expect(idsOf(await newSet('C', undefined, previous, api(['A', 'B', 'X'], 2)))).toEqual(['B', 'X', 'A']);
    expect(await newSet('C', undefined, previous, api(['A', 'X'], 1))).toMatchObject({ body: { saved: { exerciseIds: ['X', 'A'], repeats: true } } });
  });

  it('is empty without exercises, or when the student can open none', async () => {
    const none = api([], 0);
    expect(await newSet('C', 'T', undefined, none)).toMatchObject({ body: { exercises: [], saved: { repeats: true } } });
    expect(none.exercises).not.toHaveBeenCalled();
    expect(await newSet('C', 'T', undefined, api(['A'], 1, ['A']))).toMatchObject({ body: { exercises: [], saved: { repeats: true } } });
  });

  it('passes on a refusal of either module', async () => {
    const down = refused(503, 'MAINTENANCE');
    expect(await newSet('C', 'T', undefined, { ...api(['A'], 1), pick: async () => down })).toEqual(down);
    expect(await newSet('C', 'T', undefined, { ...api(['A'], 1), exercises: async () => down })).toEqual(down);
  });
});

describe('openSet', () => {
  const middle: SavedSet = { exerciseIds: ['A', 'B'], results: { A: result('A') }, repeats: false };

  it('goes on with a set in the middle, results included', async () => {
    const a = api(['X'], 1);
    expect(await openSet('C', 'T', middle, a)).toEqual(ok({ exercises: [exercise('A'), exercise('B')], saved: middle }));
    expect(a.pick).not.toHaveBeenCalled();
  });

  it('starts a new one when it is finished, or when its exercises are gone', async () => {
    expect(idsOf(await openSet('C', 'T', { ...middle, exerciseIds: ['A'] }, api(['X'], 1)))).toEqual(['X']);
    expect(idsOf(await openSet('C', 'T', middle, api(['X'], 1, ['A', 'B'])))).toEqual(['X']);
  });

  it('keeps the saved set when it cannot be read now', async () => {
    const a = { ...api(['X'], 1), exercises: async () => refused(401, 'UNAUTHENTICATED') };
    expect(idsOf(await openSet('C', 'T', middle, a))).toMatchObject({ status: 401 });
    expect(a.pick).not.toHaveBeenCalled();
  });
});

describe('the saved set', () => {
  afterEach(() => vi.unstubAllGlobals());
  const set: SavedSet = { exerciseIds: ['A'], results: {}, repeats: false };

  it('is kept per course and topic, and leaves the device on sign-out', () => {
    const storage: Record<string, unknown> = {};
    const define = (name: string, value: unknown) => Object.defineProperty(storage, name, { value, enumerable: false });
    define('getItem', (k: string) => storage[k] ?? null);
    define('setItem', (k: string, v: string) => void (storage[k] = v));
    define('removeItem', (k: string) => Reflect.deleteProperty(storage, k));
    vi.stubGlobal('localStorage', storage);
    save('C', 'T', set);
    expect(loadSaved('C', 'T')).toEqual(set);
    expect(loadSaved('C', undefined)).toBeUndefined();
    clearAllLocal();
    expect(loadSaved('C', 'T')).toBeUndefined();
  });

  it('survives blocked or broken storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{"exerciseIds":1}', setItem: () => { throw new Error('full'); } });
    expect(loadSaved('C', 'T')).toBeUndefined();
    expect(() => save('C', 'T', set)).not.toThrow();
  });
});

describe('summarise', () => {
  const answer = (exerciseId: string, a: Partial<Attempt>): Attempt => ({ ...result(exerciseId), ...a });
  const after = (...answers: Attempt[]) => answers.reduce(withAnswer, { exerciseIds: ['A', 'B'], results: {}, repeats: false });
  const right = { correct: true, score: 1, maxScore: 1 };

  it('waits for the last answer, and counts one without a grade as neither right nor wrong', () => {
    expect(summarise(['A', 'B'], after(answer('A', right)))).toBeUndefined();
    expect(summarise([], after())).toBeUndefined();
    expect(summarise(['A', 'B'], after(answer('A', right), answer('B', { status: 'GRADING_AI' })))).toMatchObject({ right: 1, graded: 1, grading: 1, notGraded: 0, wrong: new Map() });
    expect(summarise(['A', 'B'], after(answer('A', right), answer('B', { status: 'NOT_GRADED' })))).toMatchObject({ right: 1, graded: 1, grading: 0, notGraded: 1, wrong: new Map() });
  });

  it.each<[string, Partial<Attempt>, boolean]>([
    ['a wrong answer', { score: 0, maxScore: 1 }, true],
    ['an unreadable answer', { status: 'UNDETERMINED', score: 0, maxScore: 1 }, true],
    ['less than half of the points', { score: 2, maxScore: 5 }, true],
    ['half of the points', { score: 2, maxScore: 4 }, false],
  ])('counts %s as the adaptive module does', (_, a, wrong) => {
    expect(summarise(['A'], after(answer('A', a)))).toMatchObject({ right: 0, graded: 1, wrong: new Map(wrong ? [['A', result('A').submittedAt]] : []) });
  });

  it('keeps an answer wrong after a later right one', () => {
    expect(summarise(['A'], after(answer('A', {}), answer('A', right)))).toMatchObject({ right: 0, graded: 1, wrong: new Map([['A', result('A').submittedAt]]), retried: true });
  });
});

describe('PracticeBody', () => {
  const m = practiceMessages('en');
  const html = (set: ApiResult<PracticeSet> | undefined, topicId: string | undefined = 'T', unlisted = false) =>
    renderToStaticMarkup(<PracticeBody locale="en" courseId="C" topicId={topicId} unlisted={unlisted} set={set} onAnswer={() => {}} onRetry={() => {}} onNew={() => {}} />);
  const loaded = (ids: string[], repeats: boolean) => ok({ exercises: ids.map(exercise), saved: { exerciseIds: ids, results: {}, repeats } });

  it('shows the exercises, then the button for a new set', () => {
    const page = html(loaded(['A', 'B'], false));
    expect(page).toContain(m.intro);
    expect(page.match(/<h3 /g)).toHaveLength(2);
    expect(page.indexOf(m.newSet)).toBeGreaterThan(page.lastIndexOf('</li>'));
  });

  it('says when there is nothing new, with somewhere to go', () => {
    const empty = html(loaded([], true));
    expect(empty).toContain(m.nothingNew);
    expect(empty).toContain('href="/en/courses/C"');
    expect(empty).toContain('href="/en/practice/C"');
    expect(empty).not.toContain(m.newSet);
    // Named as review only where one topic is practised.
    expect(html(loaded(['A'], true))).toContain(m.onlyRepeatsTopic);
    expect(renderToStaticMarkup(<PracticeBody locale="en" courseId="C" topicId={undefined} set={loaded(['A'], true)} onAnswer={() => {}} onRetry={() => {}} onNew={() => {}} />)).toContain(m.onlyRepeats);
  });

  it('leads to the course list when the course has no lessons in this language', () => {
    const page = html(loaded([], true), 'T', true);
    expect(page).toContain(`href="/en/courses">${m.toCourse}</a>`);
    expect(page).not.toContain(m.toWholeCourse);
  });

  it('shows loading, signed-out, failure and maintenance', () => {
    expect(html(undefined)).toContain('role="status"');
    expect(html(refused(401, 'UNAUTHENTICATED'))).toContain('/en/sign-in?next=%2Fen%2Fpractice%2FC%2FT');
    expect(html(refused(500, 'INTERNAL'))).toContain(m.loadFailed);
    expect(html(refused(500, 'INTERNAL'))).toContain(m.retry);
    expect(html(refused(503, 'MAINTENANCE'))).toContain('under maintenance');
  });
});

describe('the practice page', () => {
  const params = (locale: string, topic?: string[]) => Promise.resolve({ locale, courseId: 'C', ...(topic ? { topic } : {}) });

  it('has a title in both languages, and gives way to the maintenance notice', async () => {
    for (const locale of LOCALES) {
      const { title } = practiceMessages(locale);
      expect(await generateMetadata({ params: params(locale) })).toEqual({ title: { absolute: `${title} · Formla` } });
      const page = renderToStaticMarkup(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules: { adaptive: { maintenance: true } } }), settled: true }}>
          {await Page({ params: params(locale, ['T']) })}
        </ModuleStatusContext>,
      );
      expect(page).toContain(`<h1>${title}</h1>`);
      expect(page).toContain(shellMessages(locale).maintenanceHeading);
    }
  });

  it('is not found below a topic', async () => {
    await expect(Page({ params: params('en', ['T', 'x']) })).rejects.toThrow('not found');
  });
});
