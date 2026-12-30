// @vitest-environment happy-dom
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonPath } from '../../components/path/lesson-path';
import { pathMessages } from '../../components/path/messages';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES } from '../../i18n/config';
import { reopenStudy } from '../island/focus/store';
import type { Counts } from '../lessons/progress';
import { DashboardView } from './dashboard-view';
import { loadLearning } from './learning';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const lesson = (lessonId: string, premium = false) => ({ lessonId, title: `Lesson ${lessonId}`, premium, bundlePath: `/content/v1/premium/${lessonId}.json` });
const outline = (courseId = 'A', ...chapters: ReturnType<typeof lesson>[][]) =>
  ({ courseId, title: `Course ${courseId}`, chapters: chapters.map((lessons, i) => ({ chapterId: `${i}`, title: `Chapter ${i + 1}`, lessons })) }) as never;
const three = [[lesson('1'), lesson('2')], [lesson('3'), lesson('4'), lesson('5')], [lesson('6')]];

describe('the path of loadLearning', () => {
  interface Setup {
    counts?: Record<string, Counts> | null;
    done?: string[] | null;
    chapters?: ReturnType<typeof lesson>[][] | null;
    opened?: 'ok' | 'premium' | 'error';
  }
  const load = async (ids: string[], { counts = {}, done = [], chapters = three, opened = 'ok' }: Setup = {}) => {
    const { path } = await loadLearning('en', ids.map((courseId) => ({ courseId, title: courseId })), {
      counts: async () => (counts ? new Map(Object.entries(counts)) : undefined),
      done: async () => (done ? new Set(done) : undefined),
      bundle: (async (url: string) => {
        const id = /courses\/(\w+)\/outline/.exec(url)?.[1];
        return id === undefined ? { state: opened, data: {} } : chapters ? { state: 'ok', data: outline(id, ...chapters) } : { state: 'error' };
      }) as never,
    });
    return typeof path === 'object' ? [path.outline.courseId, path.current, path.done !== undefined] : path;
  };

  it('is the only course from its first lesson that is not done', async () => {
    expect(await load(['A'], { counts: null })).toEqual(['A', '1', true]);
    expect(await load(['A'], { done: ['1', '3'] })).toEqual(['A', '2', true]);
  });

  it('is the started course used last, and passes a finished one', async () => {
    const [half, all] = [{ done: 1, total: 6 }, { done: 6, total: 6 }];
    expect(await load(['A', 'B'], { counts: { gone: half, B: half, A: half } })).toEqual(['B', '1', true]);
    expect(await load(['A', 'B'], { counts: { B: all, A: half } })).toEqual(['A', '1', true]);
  });

  it('keeps the finished course when there is no other', async () => {
    expect(await load(['A', 'B'], { counts: { B: { done: 6, total: 6 } }, done: ['1', '2', '3', '4', '5', '6'] })).toEqual(['B', undefined, true]);
  });

  it('lets the student choose when none of several is started, or there is no lesson', async () => {
    expect(await load(['A', 'B'])).toBe('choose');
    expect(await load(['A'], { chapters: [[]] })).toBe('choose');
    expect(await load([], { counts: null })).toBe('choose');
  });

  it('shows the lessons without the progress, but fails without the course', async () => {
    expect(await load(['A'], { done: null })).toEqual(['A', undefined, false]);
    expect(await load(['A', 'B'], { counts: null })).toBe('choose');
    expect(await load(['A'], { chapters: null })).toBe('failed');
  });

  it('never starts at a premium lesson that the student cannot open', async () => {
    const chapters = [[lesson('1', true), lesson('2')]];
    expect(await load(['A'], { chapters })).toEqual(['A', '1', true]);
    expect(await load(['A'], { chapters, opened: 'premium' })).toEqual(['A', '2', true]);
    expect(await load(['A'], { chapters, opened: 'error' })).toEqual(['A', undefined, true]);
  });
});

describe('LessonPath', () => {
  const draw = (props: { done?: string[]; current?: string; chapters?: typeof three; billing?: boolean }, locale: (typeof LOCALES)[number] = 'en') => {
    const doc = document.createElement('div');
    const statuses = parseClientConfig({ modules: { billing: { enabled: props.billing ?? false } } });
    doc.innerHTML = renderToStaticMarkup(<ModuleStatusContext value={{ statuses, settled: true }}><LessonPath outline={outline('A', ...(props.chapters ?? three))} done={props.done && new Set(props.done)} current={props.current} locale={locale} /></ModuleStatusContext>);
    const names = [...doc.querySelectorAll('ol a')].map((a) => a.textContent?.trim());
    return { doc, names };
  };

  it.each(LOCALES)('is an ordered list of links that says the state of each lesson in words (%s)', (locale) => {
    const m = pathMessages(locale);
    const { doc, names } = draw({ done: ['1'], current: '2' }, locale);
    expect(names).toEqual([`Lesson 1, ${m.done}`, `${m.start} Lesson 2`]);
    expect([...doc.querySelectorAll('ol a')].map((a) => a.getAttribute('href'))).toEqual(['1', '2'].map((id) => `/${locale}/courses/A/lessons/${id}`));
    expect(doc.querySelectorAll('[aria-current=step]')).toHaveLength(1);
    expect(doc.querySelector('.qm-path-banner a')?.getAttribute('href')).toBe(`/${locale}/courses/A`);
    expect(doc.textContent).toContain(m.chapter(1, 3));
  });

  it('has only the name of the next chapter', () => {
    const { doc } = draw({ done: ['1'], current: '2' });
    expect(doc.querySelector('h3')?.textContent).toBe('Up next: Chapter 2');
    expect(doc.textContent).not.toMatch(/Lesson [3-6]/);
    expect(draw({ done: ['1', '2', '3', '4', '5'], current: '6' }).doc.querySelector('h3')).toBeNull();
  });

  it.each([
    ['in order', ['1', '2', '3'], '4', ['Lesson 3, done', 'Start Lesson 4', 'Lesson 5, not done yet']],
    ['out of order', ['1', '2', '5'], '3', ['Lesson 2, done', 'Start Lesson 3', 'Lesson 4, not done yet', 'Lesson 5, done']],
    ['with one passed over', ['1', '3'], '4', ['Lesson 2, not done yet', 'Lesson 3, done', 'Start Lesson 4', 'Lesson 5, not done yet']],
    ['from the first lesson', ['2', '3'], '1', ['Start Lesson 1', 'Lesson 2, done', 'Lesson 3, done', 'Lesson 4, not done yet', 'Lesson 5, not done yet']],
  ])('has at most one done lesson before the current one, done %s', (_, done, current, names) => {
    expect(draw({ done, current, chapters: [['1', '2', '3', '4', '5'].map((id) => lesson(id))] }).names).toEqual(names);
  });

  it('is on the chapter of the current lesson, or on the last one when all are done', () => {
    expect(draw({ done: ['1', '2'], current: '3' }).doc.querySelector('h2')?.textContent).toBe('Chapter 2');
    expect(draw({ done: ['1', '2', '3', '4', '5', '6'] }).names).toEqual(['Lesson 6, done']);
  });

  it('stays on the first chapter with a lesson left when none can be opened, and says what to do', () => {
    const { doc, names } = draw({ done: ['1', '2', '3'] });
    expect(doc.querySelector('h2')?.textContent).toBe('Chapter 2');
    expect(names[0]).toBe('Lesson 3, done');
    expect(doc.textContent).toContain(pathMessages('en').blocked);
    expect([...doc.querySelectorAll('.qm-path-note a')].map((a) => a.getAttribute('href'))).toEqual(['/en/practice/A', '/en/courses']);
    expect(draw({ done: ['1', '2', '3', '4', '5', '6'] }).doc.textContent).not.toContain(pathMessages('en').blocked);
  });

  it('marks a premium lesson only while billing is on', () => {
    const chapters = [[lesson('1', true), lesson('2')]];
    expect(draw({ chapters, billing: true }).doc.querySelectorAll('.qm-badge')).toHaveLength(1);
    expect(draw({ chapters, billing: false }).doc.querySelector('.qm-badge')).toBeNull();
  });

  it('keeps its list role without markers', () => {
    expect(draw({}).doc.querySelectorAll('ol[role=list]')).toHaveLength(1);
  });

  it('marks nothing as done or not done while the progress is unknown', () => {
    const { doc, names } = draw({});
    expect(names).toEqual(['Lesson 1', 'Lesson 2']);
    expect(doc.textContent).toContain(pathMessages('en').progressDown);
  });
});

describe('the dashboard', () => {
  let root: Root;
  let answers: Record<string, () => Response>;
  let calls: string[];
  const text = () => document.body.textContent ?? '';
  const show = async (modules: object = {}, locale: (typeof LOCALES)[number] = 'en') => {
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
          <DashboardView locale={locale} owner="U" />
        </ModuleStatusContext>,
      ),
    );
    for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    calls = [];
    answers = {
      '/planner/v1/habits': () => Response.json({ days: [], currentStreak: 3, longestStreak: 5 }),
      '/gamification/v1/island': () => Response.json({ weekStart: '2026-12-28', biome: 'tropical', xp: 45, xpPerLevel: 40, level: 2, topics: [], today: { xp: 12, focusMin: 0 }, dailyGoal: 40 }),
      'catalog.json': () => Response.json({ courses: [{ courseId: 'A', title: 'Course A' }] }),
      'outline.json': () => Response.json(outline('A', ...three)),
      '/progress/courses/A': () => Response.json({ lessons: [{ lessonId: '1', status: 'completed' }] }),
    };
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), Object.entries(answers).find(([path]) => url.includes(path))?.[1] ?? (() => Response.json({ items: [] })))());
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const habits = (currentStreak: number, longestStreak: number) => () => Response.json({ days: [], currentStreak, longestStreak });
  const streak = () => document.querySelector('.qm-dash-streak');
  const all = ['1', '2', '3', '4', '5', '6'].map((lessonId) => ({ lessonId, status: 'completed' }));
  const filled = () => [...document.querySelectorAll('a.qm-button:not(.qm-button-secondary), button')].map((b) => b.getAttribute('href'));

  it('shows the streak, the path and the island, in this order, and nothing else', async () => {
    await show();
    expect([...(document.querySelector('.qm-dash')?.children ?? [])].map((part) => part.className)).toEqual(['qm-card qm-dash-streak', 'qm-dash-path', 'qm-card qm-island-card']);
    expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/A/lessons/2');
    expect(streak()?.textContent).toBe('3 day streak');
    expect(filled()).toEqual([]);
    expect(calls.filter((url) => url.includes('/content/v1/progress'))).toHaveLength(1);
    expect(calls.filter((url) => url.includes('/adaptive/'))).toEqual([]);
  });

  it.each([
    ['one day', 'sv', habits(1, 4), '1 dag i svit', false],
    ['an ended streak', 'en', habits(0, 5), 'Start a streak today', true],
    ['a student who never studied', 'sv', habits(0, 0), 'Börja en svit i dag', true],
    ['a failing planner', 'en', () => new Response(null, { status: 503 }), 'Your streak can’t be shown right now.', true],
  ] as const)('has one line for %s', async (_, locale, answer, words, grey) => {
    answers['/planner/v1/habits'] = answer;
    await show({}, locale);
    expect(streak()?.textContent).toBe(words);
    expect(streak()?.getAttribute('data-none')).toBe(String(grey));
  });

  it('asks nothing of a planner that is down, says so, and has no line when it is switched off', async () => {
    await show({ planner: { maintenance: true } });
    expect(streak()?.textContent).toBe(dashboardMessages('en').streakFailed);
    await show({ planner: { enabled: false } });
    expect(streak()).toBeNull();
    expect(calls.filter((url) => url.includes('/planner/'))).toEqual([]);
  });

  it('leads to the exams when every lesson is done, and to the courses when others are left', async () => {
    answers['/progress/courses/A'] = () => Response.json({ lessons: all });
    await show();
    expect(filled()).toEqual(['/en/exams']);
    expect([...document.querySelectorAll('.qm-dash-path a')].map((a) => a.getAttribute('href'))).toEqual(['/en/exams', '/en/courses/A']);
    answers['catalog.json'] = () => Response.json({ courses: ['A', 'B'].map((courseId) => ({ courseId, title: courseId })) });
    // After the more exact path of the lessons.
    answers['/content/v1/progress'] = () => Response.json({ items: [{ courseId: 'A', lessonsCompleted: 6, lessonsTotal: 6 }] });
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await show();
    expect(filled()).toEqual(['/en/courses']);
  });

  it('keeps the path with every module down', async () => {
    const down = () => new Response(null, { status: 503 });
    answers = { 'catalog.json': answers['catalog.json'] ?? down, 'outline.json': answers['outline.json'] ?? down, '/api/': down };
    await show();
    // After the retries of the progress.
    for (let i = 0; i < 40 && !document.querySelector('.qm-path ol a'); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
    expect(document.querySelectorAll('.qm-path ol a')).not.toHaveLength(0);
    expect(text()).toContain(pathMessages('en').progressDown);
    expect(text()).not.toContain('Choose a course');
    expect(document.querySelector('.qm-island-card')).toBeNull();
  }, 10_000);

  it.each(['/progress/courses/A', '/planner/v1/habits'])('asks a signed-out visitor to sign in (%s)', async (path) => {
    answers[path] = () => new Response(null, { status: 401 });
    await show();
    expect(document.querySelector('a')?.getAttribute('href')).toContain('/en/sign-in');
    expect(document.querySelector('.qm-dash')).toBeNull();
  });

  it('reads the loading and the failed text out in one element that stays', async () => {
    answers['catalog.json'] = () => new Response(null, { status: 500 });
    flushSync(() => root.render(<ModuleStatusContext value={{ statuses: {}, settled: true }}><DashboardView locale="en" owner="U" /></ModuleStatusContext>));
    const status = document.querySelector('.qm-dash-path > [role=status]');
    expect(status?.textContent).toBe(pathMessages('en').loading);
    await show();
    expect(document.querySelector('.qm-dash-path > [role=status]')).toBe(status);
    expect(status?.textContent).toBe(pathMessages('en').failed);
  });

  it('lets a new student choose between courses', async () => {
    answers['catalog.json'] = () => Response.json({ courses: ['A', 'B'].map((courseId) => ({ courseId, title: `Course ${courseId}` })) });
    await show();
    const choose = document.querySelector('.qm-path-choose');
    expect(choose?.querySelector('h2')?.textContent).toBe(pathMessages('en').choose);
    expect([...(choose?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual(['/en/courses/A', '/en/courses/B']);
  });

  it('has no list to choose from and no streak without courses', async () => {
    answers['catalog.json'] = () => Response.json({ courses: [] });
    await show();
    expect(text()).toContain(pathMessages('en').noCourses);
    expect(document.querySelector('.qm-dash-path ul')).toBeNull();
    expect(streak()).toBeNull();
  });

  it('shows another student in the same tab their own lesson, also under the focus', async () => {
    answers['/profile/v1/me'] = () => Response.json({ userId: 'U' });
    await show();
    document.querySelector<HTMLElement>('[aria-current=step]')?.focus();
    answers['/profile/v1/me'] = () => Response.json({ userId: 'OTHER' });
    answers['/progress/courses/A'] = () => Response.json({ lessons: all.slice(0, 3) });
    await act(async () => void (await reopenStudy()));
    await show();
    expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/A/lessons/4');
  });

  it('links to the courses when the catalogue fails', async () => {
    answers['catalog.json'] = () => new Response(null, { status: 500 });
    await show();
    expect(document.querySelector('.qm-path-choose')?.textContent).toContain(pathMessages('en').failed);
    expect(document.querySelector('.qm-path-choose a')?.getAttribute('href')).toBe('/en/courses');
  });
});
