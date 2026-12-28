// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import { ModuleStatusContext } from '../../components/shell/module-status';
import Page from '../../app/[locale]/(app)/island/page';
import { archiveMessages } from './archive/messages';
import type { Island } from './layout';
import { islandMessages } from './messages';
import { progressMessages } from './progress/messages';

const three = vi.hoisted(() => ({
  fails: false,
  options: undefined as { onPick: (topicId?: string) => void; onLost: () => void } | undefined,
  scene: { show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), dispose: vi.fn() },
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/en/island', notFound: () => undefined }));
vi.mock('./scene', () => ({
  createScene: (options: typeof three.options) => {
    if (three.fails) throw new Error('no WebGL');
    three.options = options;
    return three.scene;
  },
}));

const week: Island = {
  weekStart: '2027-01-04',
  biome: 'tropical',
  xp: 133,
  xpPerLevel: 40,
  level: 4,
  topics: [
    { topicId: 'T1', xp: 48, strong: false },
    { topicId: 'T2', xp: 34, strong: true },
    { topicId: 'T3', xp: 10, strong: false },
    { topicId: 'T4', xp: 5, strong: false },
  ],
  today: { date: '2027-01-06', xp: 22, focusMin: 0, selfReportedXp: 0, selfReportedMax: 20 },
  dailyGoal: 40,
};
const topics = [
  { topicId: 'T1', title: 'Derivatives' },
  { topicId: 'T2', title: 'Limits' },
  { topicId: 'T3', title: 'Sets', hasExercises: false },
];
const search = { lessons: [{ lessonId: 'L1', courseId: 'C', title: 'About sets', premium: false, topics: ['Sets'], headings: [] }] };

describe('the island page', () => {
  let root: Root;
  let answer: () => Response;
  let cards: Record<string, () => Response>;
  const text = () => document.body.textContent;
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
  const press = (name: string) => act(async () => button(name)?.click());
  const hrefs = () => [...document.querySelectorAll('.qm-island-list a')].map((a) => a.getAttribute('href'));
  const show = async (locale: 'en' | 'sv' = 'en', modules: object = {}) => {
    const page = await Page({ params: Promise.resolve({ locale }) });
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>{page}</ModuleStatusContext>));
    await act(async () => void (await vi.dynamicImportSettled()));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    three.fails = false;
    answer = () => Response.json(week);
    cards = {
      '/api/gamification/v1/progress': () => Response.json({ days: [{ date: '2027-01-06', xp: 22, focusMin: 30 }], topics: [] }),
      '/api/planner/v1/habits': () => Response.json({ days: [{ date: '2027-01-06', active: true }], currentStreak: 1, longestStreak: 1 }),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/gamification/v1/island') return answer();
      if (url.endsWith('/catalog.json')) return Response.json({ locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics }] });
      if (url.endsWith('/search.json')) return Response.json(search);
      return cards[url]?.() ?? new Response(null, { status: 404 });
    }));
    document.body.innerHTML = '<div></div>';
    root = createRoot(document.body.firstElementChild as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it.each(['en', 'sv'] as const)('shows the week, level, XP and how XP is earned (%s)', async (locale) => {
    const m = islandMessages(locale);
    await show(locale);
    expect(document.querySelector(`[aria-label="${m.level(4)}"]`)?.textContent).toBe('4');
    for (const part of [m.toNextLevel(13, 40, 5), m.daysLeft(4), m.todayXp(22, 40), ...m.how(20)]) expect(text()).toContain(part);
    expect(text()).toMatch(locale === 'en' ? /Week 1, Jan 4\s–\s10/ : /Vecka 1, 4–10 jan/);
    expect(document.querySelector('progress')?.value).toBe(13);
  });

  it('links each landmark to practice, or to a lesson when it has no exercises', async () => {
    await show();
    // T4 is not in the catalogue, so it has a number and no link.
    expect(hrefs()).toEqual(['/en/practice/C/T1', '/en/practice/C/T2', '/en/courses/C/lessons/L1']);
    expect(text()).toContain('Topic 4');
  });

  it('chooses a landmark in the list or in the scene', async () => {
    const m = islandMessages('en');
    // One next action at a time: the next lesson, or the work on the chosen landmark.
    const nextLesson = () => document.querySelector<HTMLElement>('.qm-island-next')?.hidden;
    await show();
    expect(nextLesson()).toBe(false);
    await press('Derivatives');
    expect(nextLesson()).toBe(true);
    expect(three.scene.choose).toHaveBeenLastCalledWith('T1');
    expect(document.querySelector('.qm-island-chosen a')?.getAttribute('href')).toBe('/en/practice/C/T1');
    await act(async () => three.options?.onPick('T2'));
    expect(document.querySelector('.qm-island-chosen')?.textContent).toContain(`Limits ${m.xpThisWeek(34)} ${m.strongMeans}`);
    await act(async () => three.options?.onPick(undefined));
    expect(document.querySelector('.qm-island-chosen')?.textContent).toBe(m.choose);
    expect(nextLesson()).toBe(false);
  });

  it('steps through the levels of the week, turns and zooms with buttons', async () => {
    const m = islandMessages('en');
    const shown = () => (three.scene.show.mock.lastCall?.[0] as { level: number }).level;
    await show();
    expect(shown()).toBe(4);
    await press(m.laterLevel);
    expect(shown()).toBe(4);
    for (let i = 0; i < 5; i++) await press(m.earlierLevel);
    expect(shown()).toBe(1);
    expect(text()).toContain(m.levelEarlier(1));
    expect(document.querySelector(`[aria-label="${m.level(4)}"]`)).not.toBeNull();
    for (const name of [m.turnLeft, m.turnRight, m.zoomIn, m.zoomOut]) await press(name);
    expect(three.scene.turn).toHaveBeenCalledTimes(2);
    expect(three.scene.zoom).toHaveBeenCalledTimes(2);
  });

  it('works as a list without WebGL, and when the context is lost', async () => {
    const m = islandMessages('en');
    three.fails = true;
    await show();
    expect(text()).toContain(m.noScene);
    expect(button(m.zoomIn)).toBeUndefined();
    expect(hrefs()).toHaveLength(3);
    await act(async () => root.unmount());

    three.fails = false;
    root = createRoot(document.body.firstElementChild as Element);
    await show();
    expect(text()).not.toContain(m.noScene);
    await act(async () => three.options?.onLost());
    expect(text()).toContain(m.noScene);
    expect(hrefs()).toHaveLength(3);
    expect(three.scene.dispose).toHaveBeenCalled();
  });

  it('shows the empty island and one next step in a week without XP', async () => {
    const m = islandMessages('en');
    answer = () => Response.json({ ...week, xp: 0, level: 1, topics: [], today: { ...week.today, xp: 0 } });
    await show();
    expect(text()).toContain(m.empty);
    expect(text()).not.toContain(m.landmarks);
    expect(three.scene.show).toHaveBeenCalledWith(expect.objectContaining({ level: 1 }));
    await vi.waitFor(() => act(async () => expect(document.querySelectorAll('.qm-island-next a.qm-button')).toHaveLength(1)), 5_000);
  }, 10_000);

  it.each(['en', 'sv'] as const)('links to the map and to progress, and to the review only when one waits (%s)', async (locale) => {
    const a = archiveMessages(locale);
    const linked = () => [...document.querySelectorAll('.qm-island-right .qm-actions a')].map((l) => [l.getAttribute('href'), l.textContent]);
    const always = [[`/${locale}/island/map`, a.mapHeading], [`/${locale}/island/progress`, progressMessages(locale).heading]];
    await show(locale);
    expect(linked()).toEqual(always);
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    answer = () => Response.json({ ...week, reviewWeek: '2026-12-28' });
    await show(locale);
    expect(linked()).toEqual([[`/${locale}/island/review/2026-12-28`, a.openReview], ...always]);
  });

  it('shows the cards of the days, and each one only when its numbers can be read', async () => {
    const m = progressMessages('en');
    const headings = () => [...document.querySelectorAll('.qm-island-days h2')].map((h) => h.textContent);
    const fresh = async (modules?: object) => {
      await act(async () => root.unmount());
      root = createRoot(document.body.firstElementChild as Element);
      await show('en', modules);
    };
    await show();
    expect(headings()).toEqual([m.thisWeek, m.lastSevenDays, 'January 2027']);
    const { '/api/planner/v1/habits': habits, '/api/gamification/v1/progress': progress } = cards;
    cards = { '/api/planner/v1/habits': habits as () => Response };
    await fresh();
    expect(headings()).toEqual([m.lastSevenDays]);
    cards = { '/api/gamification/v1/progress': progress as () => Response };
    await fresh();
    expect(headings()).toEqual([m.thisWeek, 'January 2027']);
    expect(text()).toContain(islandMessages('en').landmarks);
    vi.mocked(fetch).mockClear();
    await fresh({ planner: { maintenance: true } });
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain('/api/planner/v1/habits');
    expect(headings()).toEqual([m.thisWeek, 'January 2027']);
  });

  it('says that the highest level is reached', async () => {
    answer = () => Response.json({ ...week, xp: 400, level: 7 });
    await show();
    expect(text()).toContain(islandMessages('en').highestLevel(400));
    expect(document.querySelector('progress')?.value).toBe(40);
  });

  it('says so when gamification is down, and tries again', async () => {
    const m = islandMessages('sv');
    answer = () => new Response(null, { status: 503 });
    await show('sv');
    expect(text()).toContain(m.failed);
    expect(three.scene.show).not.toHaveBeenCalled();
    answer = () => Response.json(week);
    await press(m.retry);
    expect(text()).toContain(m.toNextLevel(13, 40, 5));
  });

  it('asks nothing of a module in maintenance, and a signed-out visitor to sign in', async () => {
    await show('en', { gamification: { maintenance: true } });
    expect(text()).toContain(shellMessages('en').maintenanceHeading);
    expect(fetch).not.toHaveBeenCalled();
    answer = () => new Response(null, { status: 401 });
    await show();
    expect(text()).toContain(shellMessages('en').signedOut);
  });
});
