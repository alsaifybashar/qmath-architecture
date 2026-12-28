// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonPath } from '../../components/path/lesson-path';
import { pathMessages } from '../../components/path/messages';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES } from '../../i18n/config';
import type { Counts } from '../lessons/progress';
import { DashboardView } from './dashboard-view';
import { loadPath } from './learn-path';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const lesson = (lessonId: string, premium = false) => ({ lessonId, title: `Lesson ${lessonId}`, premium, bundlePath: `/content/v1/premium/${lessonId}.json` });
const outline = (courseId = 'A', ...chapters: ReturnType<typeof lesson>[][]) =>
  ({ courseId, title: `Course ${courseId}`, chapters: chapters.map((lessons, i) => ({ chapterId: `${i}`, title: `Chapter ${i + 1}`, lessons })) }) as never;
const three = [[lesson('1'), lesson('2')], [lesson('3'), lesson('4'), lesson('5')], [lesson('6')]];

describe('loadPath', () => {
  interface Setup {
    counts?: Record<string, Counts> | null;
    done?: string[] | null;
    chapters?: ReturnType<typeof lesson>[][] | null;
    opened?: 'ok' | 'premium' | 'error';
  }
  const load = async (ids: string[], { counts = {}, done = [], chapters = three, opened = 'ok' }: Setup = {}) => {
    const path = await loadPath('en', ids.map((courseId) => ({ courseId, title: courseId })), {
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
    expect(await load(['A', 'B'], { counts: null })).toBe('failed');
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
  const draw = (props: { done?: string[]; current?: string }, locale: (typeof LOCALES)[number] = 'en') => {
    const doc = document.createElement('div');
    doc.innerHTML = renderToStaticMarkup(<LessonPath outline={outline('A', ...three)} done={props.done && new Set(props.done)} current={props.current} locale={locale} />);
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

  it('marks nothing as done or not done while the progress is unknown', () => {
    const { doc, names } = draw({});
    expect(names).toEqual(['Lesson 1', 'Lesson 2', 'Lesson 3', 'Lesson 4']);
    expect(doc.textContent).toContain(pathMessages('en').progressDown);
  });
});

describe('the path and the cards beside it on the dashboard', () => {
  let root: Root;
  let answers: Record<string, () => Response>;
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
    answers = {
      '/adaptive/v1/dashboard': () => Response.json({ progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 3, longest: 5 } }),
      '/gamification/v1/island': () => Response.json({ weekStart: '2026-12-28', biome: 'tropical', xp: 45, xpPerLevel: 40, level: 2, topics: [], today: { xp: 12, focusMin: 0 }, dailyGoal: 40 }),
      'catalog.json': () => Response.json({ courses: [{ courseId: 'A', title: 'Course A' }] }),
      'outline.json': () => Response.json(outline('A', ...three)),
      '/progress/courses/A': () => Response.json({ lessons: [{ lessonId: '1', status: 'completed' }] }),
    };
    vi.stubGlobal('fetch', async (url: string) => (Object.entries(answers).find(([path]) => url.includes(path))?.[1] ?? (() => Response.json({ items: [] })))());
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('shows the path, the streak, the XP and the daily goal', async () => {
    await show();
    expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/A/lessons/2');
    expect(text()).toContain(dashboardMessages('en').streakNow(3));
    expect(text()).toContain('45 XP this week');
    const goal = document.querySelector('[aria-labelledby=qm-daily-goal]');
    expect(goal?.textContent).toContain('12 of 40 XP');
    expect(goal?.querySelector('progress')?.value).toBe(12);
  });

  it('keeps the path with adaptive and gamification down, without their numbers', async () => {
    answers['/adaptive/v1/dashboard'] = answers['/gamification/v1/island'] = () => new Response(null, { status: 503 });
    await show();
    expect(document.querySelector('[aria-current=step]')).not.toBeNull();
    expect(document.querySelector('.qm-dash-stats')?.textContent?.trim()).toBe('');
    expect(document.querySelector('[aria-labelledby=qm-daily-goal]')).toBeNull();
  });

  it('shows no XP and no goal with gamification flagged off', async () => {
    await show({ gamification: { enabled: false } });
    expect(text()).not.toContain('XP');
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
