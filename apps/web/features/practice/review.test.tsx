// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page, { generateMetadata } from '../../app/[locale]/(app)/practice/review/page';
import Dashboard from '../../app/[locale]/(app)/dashboard/page';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES, type Locale } from '../../i18n/config';
import { clearAllLocal } from '../exams/answers';
import { exerciseMessages } from '../exercises/messages';
import { practiceMessages } from './messages';
import { loadSaved, save, withAnswer } from './practice-set';
import { PracticeView } from './practice-view';
import { REVIEW, reviewedToday, startReview, tidy, type SavedReview } from './review-set';
import { ReviewTop, ReviewView } from './review-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/practice/review' }));
vi.mock('./student-id', () => ({ studentId: async () => 'V' }));
vi.mock('../readiness/readiness', () => ({ Readiness: () => null }));

const m = practiceMessages('en');
const e = exerciseMessages('en');
const right = { status: 200, body: { correct: true, score: 1, maxScore: 1, feedback: '', solution: 'S' } };
const wrong = { status: 200, body: { correct: false, score: 0, maxScore: 1, feedback: '', solution: 'S' } };
const pending = { status: 202, body: { attemptId: 'P', status: 'GRADING_AI', solution: 'S' } };
const topic = (n: number, ...exerciseIds: string[]) => ({ topicId: `T${n}`, courseId: 'C', exerciseIds });

let root: Root;
/** What the APIs answer now; an exercise is right unless `answers` says otherwise. */
let api: { due: ReturnType<typeof topic>[]; closed: string[]; answers: Record<string, { status: number; body: object }>; graded?: object; down: Record<string, number>; hangs: string[]; lessons: object[] };

let searches = 0;
let urls: string[] = [];
const requests = (path: string) => urls.filter((url) => url.includes(path)).length;
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const text = () => document.body.textContent ?? '';
const open = async (view = <ReviewView locale="en" owner="U" />) => {
  await act(async () => root.render(view));
  await flush();
};
const reload = async (locale: Locale = 'en') => {
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await open(<ReviewView locale={locale} owner="U" />);
};
const press = async (name: string) => {
  await act(async () => [...document.querySelectorAll('button')].find((b) => !b.closest('[hidden]') && (b.getAttribute('aria-label') ?? b.textContent) === name)?.click());
  await flush();
};
const items = () => [...document.querySelectorAll<HTMLElement>('.qm-exercise')];
const idOf = (section: HTMLElement) => /Stem (\w+)/.exec(section.textContent ?? '')?.[1] ?? '';
const shown = () => items().map(idOf).sort();
const answer = async (id: string) => {
  const section = items().find((s) => idOf(s) === id);
  await act(async () => section?.querySelector<HTMLInputElement>('input[type=radio]')?.click());
  await act(async () => section?.querySelector<HTMLButtonElement>('button[type=submit]')?.click());
  await flush();
  // Only there once every exercise has an answer.
  await press(m.seeResult);
};
const answerAll = async () => {
  for (const id of shown()) await answer(id);
};
/** On screen, not only in the page. */
const result = () => document.querySelector('[aria-labelledby=qm-set-result]:not([hidden])');
const wrongIn = (...names: string[]) => `${m.wrongIn} ${names.join(', ')}.`;
const announcing = () => result()?.parentElement?.getAttribute('aria-live');

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  searches = 0;
  urls = [];
  api = { due: [], closed: [], answers: {}, down: {}, hangs: [], lessons: [] };
  // happy-dom and Node time a signal with their own clocks.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), ms);
    return limit.signal;
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    urls.push(url);
    if (api.hangs.some((path) => url.includes(path)))
      return new Promise((_, reject) => {
        const abort = () => reject(new Error('aborted'));
        if (init?.signal?.aborted) abort();
        else init?.signal?.addEventListener('abort', abort);
      });
    const down = Object.entries(api.down).find(([path]) => url.includes(path));
    if (down) return Response.json({}, { status: down[1] });
    if (url.endsWith('catalog.json')) return Response.json({ courses: [{ courseId: 'C', title: 'Calculus', topics: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ topicId: `T${n}`, title: `Name ${n}` })) }] });
    if (url.endsWith('search.json')) return (searches++, Response.json({ lessons: api.lessons }));
    if (url.endsWith('/adaptive/v1/dashboard')) return Response.json({ progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 }, reviewToday: api.due });
    if (url.includes('/practice-sets')) return Response.json({ itemIds: ['A', 'B'], unattemptedCount: 0 });
    if (url.includes('/content/v1/exercises?ids=')) {
      const ids = [...new Set((url.split('ids=')[1] ?? '').split(','))].filter((id) => !api.closed.includes(id));
      return Response.json({ items: ids.map((exerciseId) => ({ exerciseId, type: 'mc', stem: `Stem ${exerciseId}`, options: ['1', '2'] })) });
    }
    if (url.includes('/exercise-attempts/')) return Response.json({ attemptId: 'P', submittedAt: '2026-12-26T12:00:00Z', ...(api.graded ?? { status: 'GRADING_AI' }) });
    const id = /exercises\/(\w+)\/attempts/.exec(url)?.[1];
    if (id) return Response.json((api.answers[id] ?? right).body, { status: (api.answers[id] ?? right).status });
    return Response.json({ items: [] });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the exercises of a review', () => {
  const due = (n: number) => Array.from({ length: n }, (_, i) => topic(i + 1, `E${i + 1}a`, `E${i + 1}b`, `E${i + 1}c`));
  const perTopic = () => due(7).map((t) => shown().filter((id) => t.exerciseIds.includes(id)).length);

  it.each([
    [1, [2, 0, 0, 0, 0, 0, 0]],
    [3, [2, 2, 1, 0, 0, 0, 0]],
    [7, [1, 1, 1, 1, 1, 0, 0]],
  ])('takes with %d due topics the longest due first', async (n, expected) => {
    api.due = due(n);
    await open();
    expect(perTopic()).toEqual(expected);
  });

  it('takes one that two topics share once, for both', async () => {
    api.due = [topic(1, 'X'), topic(2, 'X')];
    api.answers = { X: wrong };
    await open();
    expect(shown()).toEqual(['X']);
    expect(text()).not.toContain('Name');
    await answer('X');
    expect([...document.querySelectorAll('ol a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Name 1', '/en/practice/C/T1'], ['Name 2', '/en/practice/C/T2']]);
    expect(result()?.textContent).toContain(wrongIn('Name 1', 'Name 2'));
    expect(result()?.textContent).toContain(m.tomorrow(2));
  });

  it('passes over exercises that do not open, and says that nothing is due when none does', async () => {
    api.due = due(7);
    api.closed = ['E1a', 'E1b', 'E1c', 'E2a', 'E2b'];
    await open();
    expect(perTopic()).toEqual([0, 1, 1, 1, 1, 1, 0]);
    expect(shown()).toContain('E2c');
    api.closed = due(7).flatMap((t) => t.exerciseIds);
    localStorage.clear();
    await reload();
    expect(text()).toContain(m.nothingDue);
    const onward = document.querySelector('.qm-exam-state a');
    expect([onward?.getAttribute('href'), onward?.textContent]).toEqual(['/en/dashboard', m.toDashboard]);
  });

  it('keeps the set and its results over a reload in the middle, and takes the exercises of yesterday last', async () => {
    api.due = [topic(1, 'A', 'B', 'C', 'D')];
    await open();
    const first = shown();
    await answer(first[0] ?? '');
    await reload();
    expect(shown()).toEqual(first);
    expect(text().match(/Correct · /g)).toHaveLength(1);
    expect(result()).toBeNull();
    // Midnight in Stockholm.
    vi.setSystemTime(new Date('2026-12-26T23:00:01Z'));
    await reload();
    expect(shown()).toHaveLength(2);
    expect(shown().filter((id) => first.includes(id))).toEqual([]);
    expect(text()).not.toContain('Correct · ');
  });
});

describe('the summary of a review', () => {
  it('counts the right answers, names the topics that return tomorrow, and is read aloud once', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B'), topic(3, 'C')];
    api.answers = { B: wrong, C: { status: 200, body: { ...wrong.body, status: 'UNDETERMINED' } } };
    await open();
    await answer('A');
    expect(result()).toBeNull();
    await answer('B');
    await answer('C');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 3)}${wrongIn('Name 2', 'Name 3')} ${m.tomorrow(2)}`);
    expect(announcing()).toBe('polite');
    await reload();
    expect(result()?.textContent).toContain(m.right(1, 3));
    expect(announcing()).toBe('off');
    await reload('sv');
    expect(result()?.textContent).toContain('1 av 3 rätt.');
  });

  it('keeps a wrong answer wrong after a right one, and says why', async () => {
    api.due = [topic(1, 'A')];
    api.answers = { A: wrong };
    await open();
    await answer('A');
    api.answers = {};
    await answer('A');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(0, 1)}${m.retried}${wrongIn('Name 1')} ${m.tomorrow(1)}`);
    expect(announcing()).toBe('off');
  });

  it('does not say "tomorrow" for an answer from before midnight', async () => {
    vi.setSystemTime(new Date('2026-12-26T22:59:50Z'));
    api.due = [topic(1, 'A'), topic(2, 'B')];
    api.answers = { A: wrong };
    await open();
    await answer('A');
    vi.setSystemTime(new Date('2026-12-26T23:00:10Z'));
    await answer('B');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}${wrongIn('Name 1')} `);
  });

  it('takes in a late grade without reading it aloud', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B')];
    api.answers = { B: pending };
    await open();
    await answerAll();
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 1)}${m.grading(1)}`);
    expect(announcing()).toBe('polite');
    api.graded = { exerciseId: 'B', status: 'GRADED', ...wrong.body };
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}${wrongIn('Name 2')} ${m.tomorrow(1)}`);
    expect(announcing()).toBe('off');
    expect((loadSaved('U', REVIEW, undefined) as SavedReview).results['B']?.status).toBe('GRADED');
  });

  it('follows a grade after a reload, and again after "Refresh"', async () => {
    api.due = [topic(1, 'A')];
    api.answers = { A: pending };
    await open();
    await answer('A');
    await reload();
    await act(async () => void (await vi.advanceTimersByTimeAsync(301_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.grading(1)} Refresh`);
    api.graded = { exerciseId: 'A', status: 'NOT_GRADED' };
    await press('Refresh');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.grading(1)}`);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.notGraded(1)}`);
    // Nothing reached the adaptive module, so the topic is still due.
    expect(reviewedToday('U')).toEqual([]);
  });

  it('waits for the grade of a first answer that a right one replaced, also after a reload', async () => {
    api.due = [topic(1, 'A')];
    api.answers = { A: pending };
    await open();
    await answer('A');
    api.answers = {};
    await answer('A');
    expect(text()).toContain('Correct · ');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.grading(1)}`);
    await reload();
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.grading(1)}`);
    api.graded = { exerciseId: 'A', status: 'GRADED', ...wrong.body };
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    const final = `${m.resultHeading}${m.right(0, 1)}${m.retried}${wrongIn('Name 1')} ${m.tomorrow(1)}`;
    expect(result()?.textContent).toBe(final);
    expect(text()).toContain('Correct · ');
    await reload();
    expect(result()?.textContent).toBe(final);
  });

  describe('a grade that takes longer than five minutes', () => {
    const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const refresh = () => [...(result()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Refresh');
    const pressRefresh = async () => {
      await act(async () => {
        refresh()?.focus();
        refresh()?.click();
      });
    };
    /** The first answer waits for its grade; a right one has replaced it. */
    const replaced = async () => {
      api.due = [topic(1, 'A')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      api.answers = {};
      await answer('A');
    };

    it.each([
      ['wrong', wrong.body, () => `${m.right(0, 1)}${m.retried}${wrongIn('Name 1')} ${m.tomorrow(1)}`],
      ['right', right.body, () => m.right(1, 1)],
    ])('is asked for again from the summary for a replaced answer, and comes as %s', async (_, body, outcome) => {
      await replaced();
      await later(290_000);
      expect(refresh()).toBeUndefined();
      await later(11_000);
      expect(refresh()).toBeDefined();
      expect(announcing()).toBe('off');
      const asked = requests('/exercise-attempts/');
      await later(600_000);
      expect(requests('/exercise-attempts/')).toBe(asked);

      api.graded = { exerciseId: 'A', status: 'GRADED', ...body };
      await pressRefresh();
      expect(refresh()).toBeUndefined();
      expect(document.activeElement).toBe(document.getElementById('qm-set-result'));
      await later(2_000);
      expect(result()?.textContent).toBe(`${m.resultHeading}${outcome()}`);
      expect(announcing()).toBe('off');
    });

    it('can be asked for once more when that fails, at once or after another five minutes', async () => {
      await replaced();
      await later(301_000);
      api.down = { '/exercise-attempts/': 404 };
      await pressRefresh();
      await later(2_000);
      expect(refresh()).toBeDefined();
      expect(announcing()).toBe('off');
      api.down = { '/exercise-attempts/': 503 };
      await pressRefresh();
      await later(290_000);
      expect(refresh()).toBeUndefined();
      await later(11_000);
      expect(refresh()).toBeDefined();
    });

    it('can be asked for again when the server never answers', async () => {
      await replaced();
      api.hangs = ['/exercise-attempts/'];
      await later(310_000);
      expect(refresh()).toBeDefined();
    });

    it('is one question for the exercise and the summary, and both get the grade', async () => {
      api.due = [topic(1, 'A'), topic(2, 'B')];
      api.answers = { B: pending };
      await open();
      await answerAll();
      await later(2_000);
      expect(requests('/exercise-attempts/')).toBe(1);
      await later(300_000);
      expect([...document.querySelectorAll('button')].filter((b) => b.textContent === 'Refresh')).toHaveLength(2);
      const asked = requests('/exercise-attempts/');
      api.graded = { exerciseId: 'B', status: 'GRADED', ...wrong.body };
      await pressRefresh();
      expect([...document.querySelectorAll('button')].filter((b) => b.textContent === 'Refresh')).toHaveLength(0);
      await later(2_000);
      expect(requests('/exercise-attempts/')).toBe(asked + 1);
      expect(result()?.textContent).toContain(m.right(1, 2));
      expect(text()).toContain('Not correct · ');
    });

    it('offers the button after a reload when the answer is older than that', async () => {
      api.due = [topic(1, 'A')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      vi.setSystemTime(new Date('2026-12-26T12:06:00Z'));
      const asked = requests('/exercise-attempts/');
      await reload('sv');
      expect(result()?.textContent).toBe(`${practiceMessages('sv').resultHeading}${practiceMessages('sv').grading(1)} Uppdatera`);
      await later(60_000);
      expect(requests('/exercise-attempts/')).toBe(asked);
    });

    /** The student answers A again in another tab, and is right at once. */
    const answerElsewhere = async () => {
      const stored = loadSaved('U', REVIEW, undefined) as SavedReview;
      save('U', REVIEW, undefined, withAnswer(stored, { attemptId: '', exerciseId: 'A', submittedAt: '2026-12-26T12:00:01Z', status: 'GRADED', correct: true, score: 1, maxScore: 1 }));
      await act(async () => void window.dispatchEvent(new Event('storage')));
    };

    it('leaves the newer answer of another tab on the card, and counts in the summary', async () => {
      api.due = [topic(1, 'A')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      await reload();
      await answerElsewhere();
      expect(text()).toContain('Correct · ');
      api.graded = { exerciseId: 'A', status: 'GRADED', ...wrong.body };
      await later(2_000);
      expect(text()).toContain('Correct · ');
      expect(text()).not.toContain('Not correct · ');
      expect(result()?.textContent).toContain(`${m.right(0, 1)}${m.retried}`);
    });

    it('goes on with "Refresh" when another tab changes a different exercise', async () => {
      // A comes first.
      vi.spyOn(Math, 'random').mockReturnValue(0);
      api.due = [topic(1, 'A'), topic(2, 'B')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      await reload();
      await later(301_000);
      await press(m.previous);
      api.graded = { exerciseId: 'A', status: 'GRADED', ...wrong.body };
      await press('Refresh');
      const stored = loadSaved('U', REVIEW, undefined) as SavedReview;
      save('U', REVIEW, undefined, withAnswer(stored, { attemptId: '', exerciseId: 'B', submittedAt: '2026-12-26T12:05:02Z', status: 'GRADED', correct: true, score: 1, maxScore: 1 }));
      await act(async () => void window.dispatchEvent(new Event('storage')));
      await later(2_000);
      expect(text()).toContain('Not correct · ');
    });

    it('reaches the summary too when "Refresh" is pressed on a card that another tab has overtaken', async () => {
      api.due = [topic(1, 'A')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      await later(301_000);
      await answerElsewhere();
      api.graded = { exerciseId: 'A', status: 'GRADED', ...wrong.body };
      await act(async () => [...(items()[0]?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Refresh')?.click());
      await later(2_000);
      expect(text()).toContain('Not correct · ');
      expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(0, 1)}${m.retried}${wrongIn('Name 1')} ${m.tomorrow(1)}`);
    });

    it('does not touch a newer answer when another tab took it in first', async () => {
      api.due = [topic(1, 'A')];
      api.answers = { A: pending };
      await open();
      await answer('A');
      // The other tab has the grade, and the student answered again there.
      const stored = loadSaved('U', REVIEW, undefined) as SavedReview;
      const newer = { attemptId: '', exerciseId: 'A', submittedAt: '2026-12-26T12:00:01Z', status: 'GRADED' as const, correct: true, score: 1, maxScore: 1 };
      save('U', REVIEW, undefined, { ...stored, results: { A: newer }, waiting: [], wrong: { A: '2026-12-26T12:00:00Z' } });
      api.graded = { exerciseId: 'A', status: 'GRADED', ...wrong.body };
      await later(2_000);
      expect(loadSaved('U', REVIEW, undefined)?.results['A']).toEqual(newer);
    });
  });

  it('drops "tomorrow" at midnight, and takes in the answers of another tab', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B')];
    api.answers = { A: wrong };
    await open();
    await answer('A');
    const stored = loadSaved('U', REVIEW, undefined) as SavedReview;
    save('U', REVIEW, undefined, withAnswer(stored, { attemptId: '', exerciseId: 'B', submittedAt: '2026-12-26T12:00:00Z', status: 'GRADED', correct: true, score: 1, maxScore: 1 }));
    await act(async () => void window.dispatchEvent(new Event('storage')));
    await press(m.seeResult);
    expect(result()?.textContent).toContain(m.right(1, 2));
    expect(announcing()).toBe('off');
    expect(text()).toContain('Correct · ');
    vi.setSystemTime(new Date('2026-12-26T23:00:01Z'));
    // The dashboard in another tab removes what is from yesterday; this page keeps what it shows.
    tidy('U');
    await act(async () => void window.dispatchEvent(new Event('storage')));
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}${wrongIn('Name 1')} `);
  });

  it('links each topic with a wrong answer to its first lesson, and loads the file once and only for that', async () => {
    const lesson = (lessonId: string, courseId: string, ...topics: string[]) => ({ lessonId, courseId, title: `About ${lessonId}`, premium: false, topics, headings: [] });
    api.due = [topic(1, 'A'), topic(2, 'B'), topic(3, 'D')];
    api.answers = { B: wrong, D: wrong };
    api.lessons = [lesson('other', 'X', 'Name 2'), lesson('L1', 'C', 'Name 1', 'Name 22'), lesson('L2', 'C', 'Name 2'), lesson('L3', 'C', 'Name 2')];
    await open();
    await answer('A');
    expect(searches).toBe(0);
    await answer('B');
    await answer('D');
    expect(searches).toBe(1);
    expect(result()?.textContent).toContain(wrongIn('Name 2', 'Name 3'));
    expect([...(result()?.querySelectorAll('a[href]') ?? [])].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('title')])).toEqual([['Name 2', '/en/courses/C/lessons/L2', `${m.toLesson}: About L2`]]);
  });

  it('leaves out a wrong answer to an exercise that is gone, also from "tomorrow"', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B'), topic(3, 'D')];
    api.answers = { A: wrong };
    await open();
    await answer('A');
    await answer('B');
    api.closed = ['A'];
    await reload();
    await answer('D');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(2, 2)}`);
    api.answers = { D: wrong };
    await answer('D');
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}${wrongIn('Name 3')} ${m.tomorrow(1)}`);
    vi.setSystemTime(new Date('2026-12-26T23:00:01Z'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}${wrongIn('Name 3')} `);
  });

  it.each([['fails', () => (api.down = { 'search.json': 500 })], ['hangs', () => (api.hangs = ['search.json'])]])('stays as it is when the search file %s', async (_, break_) => {
    break_();
    api.due = [topic(1, 'A')];
    api.answers = { A: wrong };
    await open();
    await answer('A');
    await act(async () => void (await vi.advanceTimersByTimeAsync(11_000)));
    expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(0, 1)}${wrongIn('Name 1')} ${m.tomorrow(1)}`);
    expect(result()?.querySelector('a[href]')).toBeNull();
  });

  it('works without storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    api.due = [topic(1, 'A')];
    await open();
    await answer('A');
    expect(result()?.textContent).toContain(m.right(1, 1));
  });
});

describe('after a review', () => {
  it('goes on with the topics that are left, before the adaptive module has the answers', async () => {
    api.due = [1, 2, 3, 4, 5, 6, 7].map((n) => topic(n, `E${n}`, 'X'));
    api.closed = ['X'];
    await open();
    const more = () => [...document.querySelectorAll('button')].find((b) => b.textContent === m.moreReview)?.closest('[hidden]');
    expect(more()).not.toBeNull();
    expect(text()).toContain(m.reviewIntro);
    await answerAll();
    expect(more()).toBeNull();
    expect(text()).not.toContain(m.reviewIntro);
    await press(m.moreReview);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(shown()).toEqual(['E6', 'E7']);
    await answerAll();
    await press(m.moreReview);
    expect(text()).toContain(m.nothingDue);
    // The finished set is still there.
    await reload();
    expect(result()?.textContent).toContain(m.right(2, 2));
  });

  it('starts with the topics that are left when asked from the dashboard, and goes on with a set in the middle', async () => {
    api.due = [1, 2, 3, 4, 5, 6, 7].map((n) => topic(n, `E${n}`));
    await open();
    await answer('E1');
    startReview('U');
    await reload();
    expect(shown()).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
    await answerAll();
    startReview('U');
    await reload();
    expect(shown()).toEqual(['E6', 'E7']);
  });

  it('starts a new set from the dashboard when an exercise of the finished one went offline', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B')];
    await open();
    await answer('A');
    api.closed = ['B'];
    await reload();
    expect(result()?.textContent).toContain(m.right(1, 1));
    api.due = [...api.due, topic(3, 'C')];
    startReview('U');
    await reload();
    expect(shown()).toEqual(['C']);
    await answer('C');
    await reload();
    expect(result()?.textContent).toContain(m.right(1, 1));
  });

  it('shows and counts nothing of another student on the same device', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B')];
    await open();
    await answerAll();
    // Signed out by the end of the session: nobody is told, and nothing is lost.
    await open(<ReviewView locale="en" owner={undefined} />);
    expect(result()).toBeNull();
    expect(reviewedToday(undefined)).toEqual([]);
    expect(reviewedToday('U')).toEqual(['T1', 'T2']);
    expect(reviewedToday('V')).toEqual([]);
    tidy('V');
    expect(localStorage.getItem('qm:exam:practice:review:')).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await open();
    await answerAll();
    await open(<ReviewView locale="en" owner="V" />);
    expect(shown()).toEqual(['A', 'B']);
    expect(result()).toBeNull();
    expect(text()).not.toContain('Correct · ');
  });

  it('is removed by the dashboard of the next student, in maintenance too', async () => {
    api.due = [topic(1, 'A')];
    await open();
    const maintenance = { statuses: parseClientConfig({ modules: { adaptive: { maintenance: true } } }), settled: true };
    await open(<ModuleStatusContext value={maintenance}>{await Dashboard({ params: Promise.resolve({ locale: 'en' }) })}</ModuleStatusContext>);
    expect(localStorage).toHaveLength(0);
  });

  it('keeps only the exercises of an earlier day, from the next visit on', async () => {
    api.due = [topic(1, 'A')];
    await open();
    await answer('A');
    const kept = () => JSON.parse(localStorage.getItem('qm:exam:practice:review:') ?? 'null') as unknown;
    const ids = { owner: 'U', at: expect.any(Number), exerciseIds: ['A'], results: {}, repeats: false };
    expect(kept()).toMatchObject({ results: { A: { solution: 'S' } } });
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
    const before = localStorage.getItem('qm:exam:practice:review:') ?? '';
    tidy('U');
    expect(reviewedToday('U')).toEqual([]);
    expect(kept()).toEqual(ids);
    localStorage.setItem('qm:exam:practice:review:', before);
    api.due = [];
    await reload();
    expect(text()).toContain(m.nothingDue);
    expect(kept()).toEqual(ids);
  });

  it('starts an exercise of the last set empty', async () => {
    api.due = [topic(1, 'A')];
    api.answers = { A: { status: 202, body: { attemptId: 'P', status: 'GRADING_AI' } } };
    api.graded = { exerciseId: 'A', status: 'NOT_GRADED' };
    await open();
    await answer('A');
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await press(m.moreReview);
    expect(shown()).toEqual(['A']);
    expect(result()).toBeNull();
    expect(text()).not.toContain('Name 1');
  });

  it('knows the done topics until sign-out, for the island page', async () => {
    api.due = [topic(1, 'A'), topic(2, 'B')];
    api.answers = { B: { status: 500, body: {} } };
    // The page hands over the ID, as it does for the review.
    api.down = { '/profile/v1/me': 503 };
    await open();
    await answer('A');
    expect(reviewedToday('U')).toEqual(['T1']);
    clearAllLocal();
    expect(reviewedToday('U')).toEqual([]);
  });
});

describe('a review that cannot start', () => {
  it('says that nothing is due', async () => {
    await open();
    expect(text()).toContain(m.nothingDue);
    expect(loadSaved('U', REVIEW, undefined)).toBeUndefined();
  });

  it.each(['/adaptive/v1/dashboard', '/content/v1/exercises'])('offers another try when %s fails', async (path) => {
    api.due = [topic(1, 'A')];
    api.down = { [path]: 400 };
    await open();
    expect(text()).toContain(m.loadFailed);
    expect(text()).not.toContain(m.nothingDue);
    api.down = {};
    await press(m.retry);
    expect(shown()).toEqual(['A']);
  });

  it.each([
    ['content', '/content/v1/exercises', 5_000, false],
    ['content, with a saved set,', '/content/v1/exercises', 10_000, true],
    ['the dashboard', '/adaptive/v1/dashboard', 10_000, false],
  ])('offers another try when %s never answers', async (_, path, limit, saved) => {
    api.due = [topic(1, 'A')];
    if (saved) await open();
    api.hangs = [path];
    await reload();
    await act(async () => void (await vi.advanceTimersByTimeAsync(limit - 100)));
    expect(text()).toContain(e.loading);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(text()).toContain(m.loadFailed);
    api.hangs = [];
    await press(m.retry);
    expect(shown()).toEqual(['A']);
  });

  it('asks a visitor to sign in', async () => {
    api.down = { '/adaptive/v1/dashboard': 401 };
    await open();
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/en/sign-in?next=%2Fen%2Fpractice%2Freview');
  });

  it('leads to the dashboard, also while the island is in maintenance', async () => {
    const statuses = parseClientConfig({ modules: { gamification: { maintenance: true } } });
    api.due = [];
    await open(
      <ModuleStatusContext value={{ statuses, settled: true }}>
        <ReviewTop locale="en" />
        <ReviewView locale="en" owner="U" />
      </ModuleStatusContext>,
    );
    expect([...document.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      [m.backToDashboard, '/en/dashboard'],
      [m.toDashboard, '/en/dashboard'],
    ]);
  });

  it('has a title in both languages, and gives way to the maintenance notice', async () => {
    for (const locale of LOCALES) {
      const params = Promise.resolve({ locale });
      const { reviewTitle } = practiceMessages(locale);
      expect(await generateMetadata({ params })).toEqual({ title: { absolute: `${reviewTitle} · Formla` } });
      const page = renderToStaticMarkup(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules: { adaptive: { maintenance: true } } }), settled: true }}>{await Page({ params })}</ModuleStatusContext>,
      );
      expect(page).toContain(`<a href="/${locale}/dashboard">${practiceMessages(locale).backToDashboard}</a></p><h1>${reviewTitle}</h1>`);
      expect(page).toContain(shellMessages(locale).maintenanceHeading);
      expect(page).not.toContain(exerciseMessages(locale).heading);
    }
  });
});

describe('a practice set that cannot start', () => {
  const visit = async (locale: Locale = 'en') => {
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await open(<PracticeView locale={locale} owner="U" courseId="C" topicId="T1" />);
  };

  it.each([
    ['the pick', '/practice-sets', false, 'en'],
    ['the read of the exercises', '/content/v1/exercises', false, 'sv'],
    ['the read of a saved set', '/content/v1/exercises', true, 'en'],
  ] as const)('offers another try when %s never answers, and keeps the saved set', async (_, path, saved, locale) => {
    const t = practiceMessages(locale);
    if (saved) {
      await visit();
      await answer('A');
    }
    api.hangs = [path];
    await visit(locale);
    await act(async () => void (await vi.advanceTimersByTimeAsync(9_900)));
    expect(text()).toContain(exerciseMessages(locale).loading);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(text()).toContain(t.loadFailed);
    api.hangs = [];
    await press(t.retry);
    expect(shown()).toEqual(['A', 'B']);
    expect(Object.keys(loadSaved('U', 'C', 'T1')?.results ?? {})).toEqual(saved ? ['A'] : []);
    if (saved) expect(text()).toContain('Correct · ');
  });
});

it('a finished practice set shows the number, without a word on reviews', async () => {
  api.answers = { B: wrong };
  await open(<PracticeView locale="en" owner="U" courseId="C" topicId="T1" />);
  expect(text()).toContain(m.onlyRepeatsTopic);
  await answerAll();
  expect(result()?.textContent).toBe(`${m.resultHeading}${m.right(1, 2)}`);
  expect(announcing()).toBe('polite');
  await press(m.newSet);
  expect(result()).toBeNull();
  expect(text()).not.toContain(e.correct);
});
