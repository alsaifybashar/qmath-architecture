// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MapRoute from '../../../app/[locale]/(app)/island/map/page';
import ReviewRoute from '../../../app/[locale]/(app)/island/review/[weekStart]/page';
import { parseClientConfig } from '../../../components/shell/client-config';
import { shellMessages } from '../../../components/shell/messages';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import { islandMessages } from '../messages';
import { progressMessages } from '../progress/messages';
import { archiveMessages } from './messages';
import { isOver, toRepeat, type IslandReview, type IslandSummary } from './weeks';

const three = vi.hoisted(() => ({
  fails: false,
  map: undefined as { onPick: (weekStart: string) => void; onEnd: () => void; onLost: () => void } | undefined,
  mapScene: { show: vi.fn(), move: vi.fn(), dispose: vi.fn() },
  scene: { show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), pause: vi.fn(), dispose: vi.fn() },
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/en/island/map', notFound: () => undefined }));
vi.mock('../scene', () => ({
  createScene: () => {
    if (three.fails) throw new Error('no WebGL');
    return three.scene;
  },
}));
vi.mock('./map-scene', () => ({
  createMapScene: (options: typeof three.map) => {
    if (three.fails) throw new Error('no WebGL');
    three.map = options;
    return three.mapScene;
  },
}));

const island: IslandSummary = { weekStart: '2026-12-14', biome: 'volcano', xp: 236, xpPerLevel: 40, level: 6, focusMin: 195 };
const week: IslandReview = {
  island,
  topics: [{ topicId: 'T1', xp: 48, strong: false }, { topicId: 'T9', xp: 10, strong: true }],
  bySource: [
    { source: 'exercise.attempted', count: 32, xp: 96 },
    { source: 'focus.session', count: 5, xp: 65 },
    { source: 'lesson.completed', count: 1, xp: 10 },
    { source: 'exam.graded', count: 1, xp: 30 },
    { source: 'something.new', count: 1, xp: 1 },
  ],
};
const older = (n: number, from = 0): IslandSummary[] =>
  Array.from({ length: n }, (_, i) => ({ ...island, weekStart: new Date(Date.UTC(2026, 11, 14 - 7 * (from + i))).toISOString().slice(0, 10) }));
const topics = [
  { topicId: 'T1', title: 'Derivatives' },
  { topicId: 'T2', title: 'Limits' },
  { topicId: 'T3', title: 'Sets', hasExercises: false },
  { topicId: 'T4', title: 'Integrals' },
  { topicId: 'T5', title: 'Matrices' },
  { topicId: 'T6', title: 'Series' },
];
const REVIEW = '/api/gamification/v1/islands/2026-12-14';

describe('the finished islands', () => {
  let root: Root;
  let answers: Record<string, () => Response | Promise<Response>>;
  const fetched = vi.fn();
  const text = () => document.body.textContent;
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
  const press = (name: string) => act(async () => button(name)?.click());
  const links = () => [...document.querySelectorAll('.qm-island-list a')];
  const hrefs = () => links().map((a) => a.getAttribute('href'));
  /** The part of the layout that takes the focus. */
  const content = () => Object.assign(document.body.firstElementChild as HTMLElement, { id: 'qm-content', tabIndex: -1 });
  const calls = (part: string) => fetched.mock.calls.filter(([url]) => String(url).includes(part));
  const render = async (page: ReactNode, modules: object = {}) => {
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>{page}</ModuleStatusContext>));
    await act(async () => void (await vi.dynamicImportSettled()));
  };
  const showMap = async (locale: 'en' | 'sv' = 'en', modules?: object) => render(await MapRoute({ params: Promise.resolve({ locale }) }), modules);
  const showReview = async (locale: 'en' | 'sv' = 'en', weekStart = '2026-12-14') => render(await ReviewRoute({ params: Promise.resolve({ locale, weekStart }) }));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // The scene comes when the page is idle, which here it is at once.
    vi.stubGlobal('requestIdleCallback', (f: () => void) => f());
    vi.clearAllMocks();
    three.fails = false;
    answers = {
      '/api/gamification/v1/islands?limit=12': () => Response.json({ items: older(12), nextCursor: 'c/2' }),
      '/api/gamification/v1/islands?limit=12&cursor=c%2F2': () => Response.json({ items: older(3, 12), nextCursor: null }),
      [REVIEW]: () => Response.json(week),
      [`${REVIEW}/review`]: () => new Response(null, { status: 204 }),
      '/api/adaptive/v1/mastery': () =>
        Response.json({ items: [['T1', 0.5], ['T2', 0.8], ['T3', 0.1], ['T4', 0.2], ['T5', 0.3], ['T6', 0.6], ['T9', 0]].map(([topicId, mastery]) => ({ topicId, mastery })) }),
      '/content/v1/en/search.json': () => Response.json({ lessons: [{ lessonId: 'L1', courseId: 'C', title: 'About sets', premium: false, topics: ['Sets'], headings: [] }] }),
      '/content/v1/en/catalog.json': () => Response.json({ locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics }] }),
    };
    vi.stubGlobal('fetch', fetched.mockImplementation(async (url: string) => (answers[url.replace('/sv/', '/en/')] ?? (() => new Response(null, { status: 404 })))()));
    document.body.innerHTML = '<div></div>';
    root = createRoot(document.body.firstElementChild as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['en', 'sv'] as const)('has one link back to the island, above the heading, on both pages (%s)', async (locale) => {
    const back = progressMessages(locale).back;
    for (const [show, heading] of [[showMap, archiveMessages(locale).mapHeading], [showReview, archiveMessages(locale).reviewHeading]] as const) {
      await show(locale);
      expect([...(document.body.firstElementChild?.children ?? [])].slice(0, 2).map((e) => [e.tagName, e.textContent])).toEqual([['P', back], ['H1', heading]]);
      expect([...document.querySelectorAll(`a[href="/${locale}/island"]`)].map((a) => a.textContent)).toEqual([back]);
    }
  });

  describe('week in review', () => {
    it.each(['en', 'sv'] as const)('goes through three steps and marks the week once (%s)', async (locale) => {
      const [m, a] = [islandMessages(locale), archiveMessages(locale)];
      await showReview(locale);
      expect(text()).toMatch(locale === 'en' ? /Week 51, Dec 14\s–\s20/ : /Vecka 51, 14–20 dec/);
      expect(text()).toContain(m.level(6));
      expect(three.scene.show).toHaveBeenCalledWith(expect.objectContaining({ level: 6, biome: 'volcano' }), false);
      // Two parts side by side: the picture, then the words and the way on.
      const parts = () => [...document.querySelectorAll('.qm-columns > div')];
      expect(parts()[0]?.querySelector('.qm-hero')).not.toBeNull();
      expect([...document.querySelectorAll('.qm-week-totals > div')].map((e) => e.textContent)).toEqual([`${a.level}6`, 'XP236']);
      expect(parts()[1]?.textContent).toContain(a.finished);
      expect([...(parts()[1]?.querySelectorAll('button, a') ?? [])].map((e) => e.textContent)).toEqual([a.next, a.toMap]);

      await press(a.next);
      for (const part of ['exercise.attempted', 'lesson.completed', 'exam.graded']) expect(text()).toContain(a.did[part]?.(part === 'exercise.attempted' ? 32 : 1));
      expect(text()).toContain(`${a.focus}: 3 h 15 min`);
      expect(text()).toContain('Derivatives');
      expect(calls('/review')).toHaveLength(0);

      await press(a.next);
      await vi.waitFor(() => expect(document.activeElement?.textContent).toBe(a.repeatStep), 10_000);
      // Weakest first. T3 has no exercises, so it has its lesson; T9 is not in the catalogue and T2 is strong.
      expect(hrefs()).toEqual([`/${locale}/courses/C/lessons/L1`, `/${locale}/practice/C/T4`, `/${locale}/practice/C/T5`]);
      expect(links()[0]?.textContent).toBe(m.readLesson);
      expect(document.querySelector('.qm-actions a.qm-button')?.getAttribute('href')).toBe(`/${locale}/island/map`);

      await press(a.back);
      await press(a.next);
      expect(calls('/review').map(([url, init]) => [url, (init as RequestInit).method])).toEqual([[`${REVIEW}/review`, 'POST']]);
    });

    it('opens any step at once', async () => {
      const a = archiveMessages('en');
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(document.querySelector('[aria-current="step"]')?.textContent).toBe('3');
      expect(calls('/review')).toHaveLength(1);
    });

    it('can be done again: a second visit shows the same and is answered in the same way', async () => {
      const a = archiveMessages('en');
      for (const visit of [1, 2]) {
        await showReview();
        await press(a.step(3, a.repeatStep));
        expect(text()).toContain('Integrals');
        expect(calls('/review')).toHaveLength(visit);
        await act(async () => root.unmount());
        root = createRoot(document.body.firstElementChild as Element);
      }
    });

    it('shows work that gave no XP because of the daily limit, without a zero', async () => {
      const a = archiveMessages('en');
      answers[REVIEW] = () =>
        Response.json({
          island: { ...island, xp: 0, level: 1, focusMin: 2 },
          topics: [{ topicId: 'T1', xp: 0, strong: false }, { topicId: 'T2', xp: 0, strong: true }],
          bySource: [{ source: 'focus.session', count: 1, xp: 0 }, { source: 'planner.item.completed', count: 3, xp: 0 }],
        });
      await showReview();
      expect(document.querySelector('.qm-week-totals')?.textContent).toBe(`${a.level}1`);
      await press(a.next);
      expect([...document.querySelectorAll('.qm-island-list li')].map((li) => li.textContent)).toEqual(['3 finished planner items', 'Focus time: 2 min', 'Derivatives', 'LimitsStrong']);
    });

    it('does not say that all is well when weak topics have nothing to open', async () => {
      const a = archiveMessages('en');
      answers['/api/adaptive/v1/mastery'] = () => Response.json({ items: [{ topicId: 'T9', mastery: 0.1 }] });
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(text()).toContain(a.repeatUnlisted);
      expect(text()).not.toContain(a.repeatNone);
    });

    it('waits for the lessons before it names topics, so that the list does not move', async () => {
      const a = archiveMessages('en');
      const file = '/content/v1/en/search.json';
      const lessons = answers[file];
      let arrive = (_: Response): void => undefined;
      answers[file] = () => new Promise((resolve) => (arrive = resolve));
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(text()).toContain(a.repeatLoading);
      expect(text()).not.toContain(a.repeatUnlisted);
      expect(links()).toEqual([]);
      await act(async () => arrive((await lessons?.()) as Response));
      expect(links()).toHaveLength(3);
    });

    it('goes on without the lessons when they cannot be read', async () => {
      const a = archiveMessages('en');
      answers['/content/v1/en/search.json'] = () => new Response(null, { status: 500 });
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(hrefs()).toEqual(['/en/practice/C/T4', '/en/practice/C/T5', '/en/practice/C/T1']);
    });

    it('does not hold up a review that cannot be saved', async () => {
      const a = archiveMessages('en');
      answers[`${REVIEW}/review`] = () => {
        throw new TypeError('offline');
      };
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(text()).toContain('Integrals');
    });

    it('steps through the levels of the finished island, on the island itself', async () => {
      await showReview();
      await press(islandMessages('en').earlierLevel);
      expect(three.scene.show).toHaveBeenLastCalledWith(expect.objectContaining({ level: 5 }), false);
    });

    it('says nothing about what a short week did not have', async () => {
      const a = archiveMessages('en');
      answers[REVIEW] = () => Response.json({ island: { ...island, xp: 3, level: 1, focusMin: 0 }, topics: [], bySource: [{ source: 'exercise.attempted', count: 1, xp: 3 }] });
      await showReview();
      await press(a.next);
      expect([...document.querySelectorAll('.qm-island-list li')].map((li) => li.textContent)).toEqual(['1 solved exercise3 XP']);
      expect(text()).not.toContain(a.topics);
      // The one list takes the width of the card.
      expect(document.querySelector('.qm-week-one')).not.toBeNull();
    });

    it('works without WebGL', async () => {
      const a = archiveMessages('en');
      three.fails = true;
      await showReview();
      expect(text()).toContain(a.noScene);
      await press(a.next);
      expect(text()).toContain('32 solved exercises');
    });

    it('offers the courses when mastery cannot be read, or when nothing is weak', async () => {
      const a = archiveMessages('en');
      answers['/api/adaptive/v1/mastery'] = () => new Response(null, { status: 503 });
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(text()).toContain(a.repeatFailed);
      expect(document.querySelector('a[href="/en/courses"]')).not.toBeNull();
      await act(async () => root.unmount());

      answers['/api/adaptive/v1/mastery'] = () => Response.json({ items: [] });
      root = createRoot(document.body.firstElementChild as Element);
      await showReview();
      await press(a.step(3, a.repeatStep));
      expect(text()).toContain(a.repeatNone);
    });

    it.each([
      ['an unknown week', '2026-11-02', 404],
      ['no date', 'x', 400],
    ])('leads to the map for %s', async (_, weekStart, status) => {
      answers[`/api/gamification/v1/islands/${weekStart}`] = () => new Response(null, { status });
      await showReview('en', weekStart);
      expect(text()).toContain(archiveMessages('en').unknownWeek);
      expect(document.querySelector('.qm-actions a')?.getAttribute('href')).toBe('/en/island/map');
    });

    it('does not review a week that is not over', async () => {
      answers['/api/gamification/v1/islands/2999-01-07'] = () => Response.json({ ...week, island: { ...island, weekStart: '2999-01-07' } });
      await showReview('en', '2999-01-07');
      expect(text()).toContain(archiveMessages('en').unknownWeek);
    });

    it('tries again after a failure', async () => {
      const a = archiveMessages('en');
      answers[REVIEW] = () => new Response(null, { status: 500 });
      await showReview();
      expect(text()).toContain(a.reviewFailed);
      answers[REVIEW] = () => Response.json(week);
      content();
      button(islandMessages('en').retry)?.focus();
      await press(islandMessages('en').retry);
      expect(text()).toContain(a.finished);
      expect(document.activeElement?.id).toBe('qm-content');
    });
  });

  describe('the map', () => {
    it('reads one page, then the next at the end of the map, each once', async () => {
      await showMap();
      expect(links()).toHaveLength(12);
      expect(calls('/islands')).toHaveLength(1);
      await act(async () => {
        three.map?.onEnd();
        three.map?.onEnd();
      });
      expect(links()).toHaveLength(15);
      expect(three.mapScene.show).toHaveBeenLastCalledWith(older(15));
      expect(button(archiveMessages('en').showOlder)).toBeUndefined();
      await act(async () => three.map?.onEnd());
      expect(calls('/islands')).toHaveLength(2);
    });

    it('opens the review of the island chosen on the map', async () => {
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
      await showMap('sv');
      act(() => three.map?.onPick('2026-12-14'));
      expect(assign).toHaveBeenCalledWith('/sv/island/review/2026-12-14');
      expect(hrefs()[0]).toBe('/sv/island/review/2026-12-14');
    });

    it('has the same weeks in the list without WebGL, and moves the focus to the first new one', async () => {
      const a = archiveMessages('en');
      three.fails = true;
      await showMap();
      expect(text()).toContain(a.noMap);
      await press(a.showOlder);
      expect(links()).toHaveLength(15);
      expect(document.activeElement).toBe(links()[12]);
    });

    it('keeps the islands when an older page fails, and asks again only when told to', async () => {
      const a = archiveMessages('en');
      const second = '/api/gamification/v1/islands?limit=12&cursor=c%2F2';
      const works = answers[second] as () => Response;
      answers[second] = () => new Response(null, { status: 500 });
      await showMap();
      for (let i = 0; i < 3; i++) await act(async () => three.map?.onEnd());
      expect(calls('/islands')).toHaveLength(2);
      expect(text()).toContain(a.olderFailed);
      expect(links()).toHaveLength(12);
      answers[second] = works;
      await press(islandMessages('en').retry);
      expect(links()).toHaveLength(15);
    });

    it('tries again after a failure, and keeps the keyboard focus on the page, also when the map is lost', async () => {
      const first = '/api/gamification/v1/islands?limit=12';
      const works = answers[first] as () => Response;
      answers[first] = () => new Response(null, { status: 500 });
      content();
      await showMap();
      answers[first] = works;
      button(islandMessages('en').retry)?.focus();
      await press(islandMessages('en').retry);
      expect(links()).toHaveLength(12);
      expect(document.activeElement?.id).toBe('qm-content');
      button(archiveMessages('en').older)?.focus();
      await act(async () => three.map?.onLost());
      expect(text()).toContain(archiveMessages('en').noMap);
      expect(document.activeElement?.id).toBe('qm-content');
    });

    it('leads to the island of this week when none is finished', async () => {
      answers['/api/gamification/v1/islands?limit=12'] = () => Response.json({ items: [], nextCursor: null });
      await showMap();
      expect(text()).toContain(archiveMessages('en').mapEmpty);
      expect(three.mapScene.show).not.toHaveBeenCalled();
    });

    it('asks a signed-out visitor to sign in, and nothing of a module in maintenance', async () => {
      await showMap('en', { gamification: { maintenance: true } });
      expect(fetched).not.toHaveBeenCalled();
      answers['/api/gamification/v1/islands?limit=12'] = () => new Response(null, { status: 401 });
      await showMap();
      expect(text()).toContain(shellMessages('en').signedOut);
    });
  });
});

it('a week is over at midnight in Stockholm', () => {
  expect(isOver('2026-12-14', new Date('2026-12-20T22:59:00Z'))).toBe(false);
  expect(isOver('2026-12-14', new Date('2026-12-20T23:00:00Z'))).toBe(true);
});

it('repeats at most three topics', () => {
  const listed = new Map(['A', 'B', 'C', 'D'].map((id) => [id, { title: id, courseId: 'X' }]));
  expect(toRepeat(['A', 'B', 'C', 'D'].map((topicId, i) => ({ topicId, mastery: 0.4 - i / 10 })), listed, () => [], 'en').map((t) => t.title)).toEqual(['D', 'C', 'B']);
});
