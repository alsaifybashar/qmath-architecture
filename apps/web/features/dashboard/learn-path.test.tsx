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
import type { Counts } from '../lessons/progress';
import { DashboardView, MaintenanceNextStep } from './dashboard-view';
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
    expect(names).toEqual([`Lesson 1, ${m.done}`, `${m.start} Lesson 2`, `Lesson 3, ${m.notDone}`, `Lesson 4, ${m.notDone}`]);
    expect([...doc.querySelectorAll('ol a')].map((a) => a.getAttribute('href'))).toEqual(['1', '2', '3', '4'].map((id) => `/${locale}/courses/A/lessons/${id}`));
    expect(doc.querySelectorAll('[aria-current=step]')).toHaveLength(1);
    expect(doc.querySelector('.qm-path-banner a')?.getAttribute('href')).toBe(`/${locale}/courses/A`);
    expect(doc.textContent).toContain(m.chapter(1, 3));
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
    expect(draw({}).doc.querySelectorAll('ol[role=list]')).toHaveLength(2);
  });

  it('marks nothing as done or not done while the progress is unknown', () => {
    const { doc, names } = draw({});
    expect(names).toEqual(['Lesson 1', 'Lesson 2', 'Lesson 3', 'Lesson 4']);
    expect(doc.textContent).toContain(pathMessages('en').progressDown);
  });
});

describe('the path and the cards beside it on the dashboard', () => {
  let root: Root;
  let answers: Record<string, () => Response>;
  let calls: string[];
  const text = () => document.body.textContent ?? '';
  const show = async (modules: object = {}) => {
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
          <DashboardView locale="en" owner="U" />
        </ModuleStatusContext>,
      ),
    );
    for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    calls = [];
    answers = {
      '/adaptive/v1/dashboard': () => Response.json({ progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 3, longest: 5 } }),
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

  const buttons = () => [...document.querySelectorAll('.qm-dash-rail a.qm-button')];

  it('shows the path, the streak and the XP of today once, and asks for the progress once', async () => {
    await show();
    expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/A/lessons/2');
    expect(text()).toContain(dashboardMessages('en').streakNow(3));
    expect(text().split('12 of 40 XP')).toHaveLength(2);
    expect(calls.filter((url) => url.includes('/content/v1/progress'))).toHaveLength(1);
  });

  it('has the current lesson as its only filled button', async () => {
    await show();
    expect(buttons()).not.toHaveLength(0);
    expect(buttons().every((b) => b.classList.contains('qm-button-secondary'))).toBe(true);
    answers['/progress/courses/A'] = () => Response.json({ lessons: ['1', '2', '3', '4', '5', '6'].map((lessonId) => ({ lessonId, status: 'completed' })) });
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await show();
    expect(document.querySelector('.qm-dash-next a')?.className).toBe('qm-button');
  });

  it('keeps the button of a recommendation quiet beside a current lesson', async () => {
    const topRecommendation = { recommendationId: 'R', type: 'exam', id: 'E', reasonCode: 'X', reason: { en: 'Because', sv: 'x' } };
    answers['/adaptive/v1/dashboard'] = () => Response.json({ progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 3, longest: 5 }, topRecommendation });
    await show();
    expect(document.querySelector('.qm-dash-next')?.textContent).toContain('Because');
    expect(document.querySelector('.qm-dash-next a')?.className).toBe('qm-button qm-button-secondary');
  });

  it.each([[true, '.qm-dash-rail .qm-island-card'], [false, '.qm-dash-rail ~ .qm-island-card, .qm-dash ~ .qm-island-card']])('puts the island beside the path only on a wide screen (%s)', async (matches, place) => {
    vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }));
    await show();
    expect(document.querySelectorAll('.qm-island-card')).toHaveLength(1);
    expect(document.querySelector(place)).not.toBeNull();
  });

  it('keeps the path with adaptive and gamification down, without their numbers', async () => {
    answers['/adaptive/v1/dashboard'] = answers['/gamification/v1/island'] = () => new Response(null, { status: 503 });
    await show();
    expect(document.querySelector('[aria-current=step]')).not.toBeNull();
    expect(document.querySelector('.qm-dash-streak')).toBeNull();
    expect(text()).not.toContain('XP');
  });

  it('asks a signed-out visitor to sign in with adaptive in maintenance', async () => {
    answers['/progress/courses/A'] = () => new Response(null, { status: 401 });
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules: { adaptive: { maintenance: true } } }), settled: true }}><MaintenanceNextStep locale="en" /></ModuleStatusContext>));
    for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(document.querySelector('a')?.getAttribute('href')).toContain('/en/sign-in');
    expect(text()).not.toContain(pathMessages('en').progressDown);
  });

  it('reads the loading and the failed text out in one element that stays', async () => {
    answers['catalog.json'] = () => new Response(null, { status: 500 });
    answers['/adaptive/v1/dashboard'] = () => new Response(null, { status: 503 });
    flushSync(() => root.render(<ModuleStatusContext value={{ statuses: {}, settled: true }}><DashboardView locale="en" owner="U" /></ModuleStatusContext>));
    const status = document.querySelector('.qm-dash-rail > [role=status]');
    expect(status?.textContent).toContain(pathMessages('en').loading);
    await show();
    expect(document.querySelector('.qm-dash-rail > [role=status]')).toBe(status);
    expect(status?.textContent).toContain(pathMessages('en').failed);
    expect(status?.textContent).toContain(dashboardMessages('en').hidden);
  });

  it('does not ask the student to choose a course beside a path without progress', async () => {
    answers['/progress/courses/A'] = () => new Response(null, { status: 403 });
    await show();
    expect(text()).toContain(pathMessages('en').progressDown);
    expect(document.querySelector('.qm-dash-next')?.textContent).toContain('Pick any lesson');
    expect(text()).not.toContain('Choose a course');
  });

  it('lets a new student choose between courses', async () => {
    answers['catalog.json'] = () => Response.json({ courses: ['A', 'B'].map((courseId) => ({ courseId, title: `Course ${courseId}` })) });
    await show();
    const choose = document.querySelector('.qm-path-choose');
    expect(choose?.querySelector('h2')?.textContent).toBe(pathMessages('en').choose);
    expect([...(choose?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual(['/en/courses/A', '/en/courses/B']);
  });

  it('links to the courses when the catalogue fails', async () => {
    answers['catalog.json'] = () => new Response(null, { status: 500 });
    await show();
    expect(document.querySelector('.qm-path-choose')?.textContent).toContain(pathMessages('en').failed);
    expect(document.querySelector('.qm-path-choose a')?.getAttribute('href')).toBe('/en/courses');
  });
});
