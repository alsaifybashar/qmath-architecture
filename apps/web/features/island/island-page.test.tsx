// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import { ModuleStatusContext } from '../../components/shell/module-status';
import Page from '../../app/[locale]/(app)/island/page';
import { loadIsland, reopenStudy } from './focus/store';
import { insightMessages } from './insights/messages';
import { archiveMessages } from './archive/messages';
import type { Island } from './layout';
import { heroMessages } from './hero/messages';
import { journeyMessages } from './journey/messages';
import { islandMessages } from './messages';
import { progressMessages } from './progress/messages';

const three = vi.hoisted(() => ({
  fails: false,
  options: undefined as { onPick: (topicId?: string) => void; onLost: () => void } | undefined,
  scene: { show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), pause: vi.fn(), dispose: vi.fn() },
}));
// React in the browser cannot render its server component; island-id.test.ts covers it.
vi.mock('./island-page', async () => ({ IslandPage: (await import('./island-view')).IslandView }));
vi.mock('../practice/student-id', () => ({ studentId: async () => 'A' }));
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
  let idle: (() => void)[];
  let cards: Record<string, () => Response>;
  const text = () => document.body.textContent;
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
  /** The page has nothing to do any more, so the scene loads. */
  const settle = () =>
    act(async () => {
      for (const f of idle.splice(0)) f();
      await vi.dynamicImportSettled();
    });
  const press = async (name: string) => {
    await act(async () => button(name)?.click());
    await settle();
  };
  const level = () => document.querySelector<HTMLProgressElement>('.qm-level-panel progress');
  const nextPanel = () => document.querySelector('.qm-isle-next')?.textContent;
  const journey = () => document.querySelector('.qm-journey')?.textContent ?? '';
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => url);
  const goal = (current: number) => ({ achievementId: 'A', title: { en: 'Right answers', sv: 'Rätta svar' }, progress: { current, target: 100 } });
  const finished = (weekStart: string, level: number, xp: number) => ({ weekStart, biome: 'autumn', xp, xpPerLevel: 40, level, focusMin: 0 });
  /** What stands below the island. */
  const far = ({ total, items, goals }: { total: number; items: object[]; goals: object[] }) => ({
    '/api/gamification/v1/points': () => Response.json({ total, bySource: [] }),
    '/api/gamification/v1/achievements': () => Response.json({ items: goals }),
    '/api/gamification/v1/islands?limit=6': () => Response.json({ items, nextCursor: null }),
  });
  const hrefs = () => [...document.querySelectorAll('.qm-island-list a')].map((a) => a.getAttribute('href'));
  const show = async (locale: 'en' | 'sv' = 'en', modules: object = {}) => {
    const page = await Page({ params: Promise.resolve({ locale }) });
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>{page}</ModuleStatusContext>));
    await settle();
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    localStorage.clear();
    idle = [];
    vi.stubGlobal('requestIdleCallback', (f: () => void) => idle.push(f));
    three.fails = false;
    answer = () => Response.json(week);
    cards = {};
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

  it.each(['en', 'sv'] as const)('shows the week, level and XP (%s)', async (locale) => {
    const m = islandMessages(locale);
    await show(locale);
    for (const part of [m.level(4), m.toNextLevel(13, 40, 5), m.daysLeft(4), `22 ${m.ofGoal(40)}`]) expect(text()).toContain(part);
    expect(text()).toMatch(locale === 'en' ? /Week 1, Jan 4\s–\s10/ : /Vecka 1, 4–10 jan/);
    expect(level()?.value).toBe(13);
  });

  it('links each landmark to practice, or to a lesson when it has no exercises', async () => {
    await show();
    // T4 is not in the catalogue, so it has a number and no link.
    expect(hrefs()).toEqual(['/en/practice/C/T1', '/en/practice/C/T2', '/en/courses/C/lessons/L1']);
    expect(text()).toContain('Topic 4');
  });

  const landmarks = () => document.querySelector<HTMLDetailsElement>('.qm-isle-marks');

  it('chooses a landmark in the list or in the scene, which opens the list, and says so', async () => {
    const m = islandMessages('en');
    await show();
    expect(landmarks()?.open).toBe(false);
    await press('Derivatives');
    expect(three.scene.choose).toHaveBeenLastCalledWith('T1');
    await act(async () => three.options?.onPick('T2'));
    expect(landmarks()?.open).toBe(true);
    expect(button('Limits')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.qm-isle > [role=status].qm-progress-sr')?.textContent).toBe(`Limits ${m.xpThisWeek(34)} ${m.strongMeans}`);
    await act(async () => three.options?.onPick(undefined));
    expect(document.querySelectorAll('.qm-island-list [aria-pressed=true]')).toHaveLength(0);
  });

  it('opens the list of landmarks when the scene is lost, and keeps the focus in it', async () => {
    await show();
    const chosen = button('Derivatives');
    chosen?.focus();
    await act(async () => three.options?.onLost());
    expect(text()).toContain(islandMessages('en').noScene);
    expect(landmarks()?.open).toBe(true);
    expect(document.activeElement).toBe(chosen);
  });

  it('does not lose the keyboard focus with the scene or with the button that tried again', async () => {
    const m = islandMessages('en');
    const page = document.body.firstElementChild as HTMLElement;
    page.id = 'qm-content';
    page.tabIndex = -1;
    answer = () => new Response(null, { status: 503 });
    await show();
    answer = () => Response.json(week);
    button(m.retry)?.focus();
    await press(m.retry);
    expect(text()).toContain(m.landmarks(4));
    expect(document.activeElement).toBe(page);
    button(m.zoomIn)?.focus();
    await act(async () => three.options?.onLost());
    expect(document.activeElement).toBe(page);
  });

  it('has the level buttons in the level panel, and one solid button only: "Start" of the timer', async () => {
    const m = islandMessages('en');
    await show();
    expect(document.querySelector('.qm-level-panel .qm-level-steps')).not.toBeNull();
    expect([...document.querySelectorAll('.qm-button:not(.qm-button-secondary), button[type=submit]')]).toEqual([button(m.focusStart)]);
  });

  it('is only the game: no insights, exam results, habits or next step, and asks nothing of them', async () => {
    await show();
    expect(document.querySelector('.qm-ins-finding, .qm-ins-more, .qm-ins-next, .qm-work-links')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => /\/(adaptive|planner)\/|gamification\/v1\/progress/.test(url))).toEqual([]);
  });

  it.each(['en', 'sv'] as const)('says what the next level adds, as the layout has it (%s)', async (locale) => {
    const m = islandMessages(locale);
    await show(locale);
    expect(nextPanel()).toContain(m.nextAdds(5, heroMessages(locale).adds(['dock']), 27));
    expect(nextPanel()).not.toContain(m.reviewWaits);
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
    expect(document.querySelector('.qm-level-panel strong')?.textContent).toBe(m.level(4));
    for (const name of [m.turnLeft, m.turnRight, m.zoomIn, m.zoomOut]) await press(name);
    expect(three.scene.turn).toHaveBeenCalledTimes(2);
    expect(three.scene.zoom).toHaveBeenCalledTimes(2);
  });

  it('works as a list without WebGL, and when the context is lost', async () => {
    const m = islandMessages('en');
    three.fails = true;
    await show();
    expect(text()).toContain(m.noScene);
    // Nothing is wrong for the student: a plain line, not a warning.
    expect(document.querySelector('.qm-notice')).toBeNull();
    expect(button(m.zoomIn)).toBeUndefined();
    // The still picture stays, and the level buttons work on it.
    expect(document.querySelector('canvas[role=img]')?.getAttribute('aria-label')).toBe(m.picture(4));
    await press(m.earlierLevel);
    expect(document.querySelector('canvas[role=img]')?.getAttribute('aria-label')).toBe(m.picture(3));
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

  it('shows a new student what the first lesson does, and an encouraging line instead of zeros', async () => {
    const m = islandMessages('en');
    answer = () => Response.json({ ...week, xp: 0, level: 1, topics: [], today: { ...week.today, xp: 0 } });
    cards = { ...far({ total: 0, items: [], goals: [goal(0)] }) };
    await show();
    expect(nextPanel()).toContain(m.nextAdds(2, heroMessages('en').adds(['camp']), 40));
    // A row of its own below the island on a phone, as the review.
    expect(document.querySelector('.qm-hero + .qm-isle-row')?.textContent).toBe(m.empty);
    expect(nextPanel()).not.toContain(m.empty);
    expect(document.querySelector('.qm-isle-marks')).toBeNull();
    expect(three.scene.show).toHaveBeenCalledWith(expect.objectContaining({ level: 1 }), false);
    expect(journey()).toContain(journeyMessages('en').start);
    expect(journey()).not.toMatch(/\d/);
  });

  it.each(['en', 'sv'] as const)('shows how far the student has come, with a link to each finished island, the map and the progress page (%s)', async (locale) => {
    const [a, m, p] = [archiveMessages(locale), islandMessages(locale), progressMessages(locale)];
    cards = { ...far({ total: 908, items: [finished('2026-12-28', 5, 160), finished('2026-12-21', 1, 0)], goals: [goal(74), { ...goal(100), achievementId: 'B', unlockedAt: '2026-12-01T00:00:00Z' }] }) };
    await show(locale);
    for (const part of [journeyMessages(locale).totalXp((908).toLocaleString(locale)), p.countOf(74, 100), `✓ ${p.unlocked}`]) expect(journey()).toContain(part);
    expect([...document.querySelectorAll('.qm-journey-past a')].map((l) => [l.getAttribute('href'), l.textContent])).toEqual([
      [`/${locale}/island/review/2026-12-28`, `${a.shortWeek(53)}${m.level(5)} · ${a.xp(160)}`],
      [`/${locale}/island/review/2026-12-21`, `${a.shortWeek(52)}${m.level(1)}`],
    ]);
    expect([...document.querySelectorAll('.qm-journey .qm-actions a')].map((l) => l.getAttribute('href'))).toEqual([`/${locale}/island/map`, `/${locale}/island/progress`]);
    expect(asked()).toContain('/api/gamification/v1/islands?limit=6');
  });

  it.each(['points', 'achievements', 'islands?limit=6'])('leaves out only the part that cannot be read (%s)', async (broken) => {
    cards = { ...far({ total: 908, items: [finished('2026-12-28', 5, 160)], goals: [goal(74)] }), [`/api/gamification/v1/${broken}`]: () => new Response(null, { status: 503 }) };
    await show();
    expect(journey().includes(journeyMessages('en').totalXp('908'))).toBe(broken !== 'points');
    expect(document.querySelectorAll('.qm-journey-goals li')).toHaveLength(broken === 'achievements' ? 0 : 1);
    expect(document.querySelectorAll('.qm-journey-past li')).toHaveLength(broken === 'islands?limit=6' ? 0 : 1);
    expect(journey()).not.toContain(journeyMessages('en').start);
  });

  it('does not take a student with XP this week for a new one when the total cannot be read', async () => {
    cards = { ...far({ total: 0, items: [], goals: [] }), '/api/gamification/v1/points': () => new Response(null, { status: 503 }) };
    await show();
    expect(journey()).not.toContain(journeyMessages('en').start);
  });

  it('says when the first finished island comes, to a student in the first week', async () => {
    cards = { ...far({ total: 133, items: [], goals: [] }) };
    await show();
    expect(journey()).toContain(archiveMessages('en').mapEmpty);
  });

  it.each(['en', 'sv'] as const)('points out a week that waits for its review (%s)', async (locale) => {
    answer = () => Response.json({ ...week, reviewWeek: '2026-12-28' });
    await show(locale);
    // A row of its own below the island on a phone, so that the panel over the island stays low.
    const row = document.querySelector('.qm-hero + .qm-isle-row');
    expect(row?.textContent).toContain(islandMessages(locale).reviewWaits);
    expect(row?.querySelector('a')?.getAttribute('href')).toBe(`/${locale}/island/review/2026-12-28`);
    expect(row?.querySelector('a')?.textContent).toBe(archiveMessages(locale).openReview);
    expect(nextPanel()).not.toContain(islandMessages(locale).reviewWaits);
    await act(async () => root.unmount());
    width(1200);
    root = createRoot(document.body.firstElementChild as Element);
    await show(locale);
    expect(nextPanel()).toContain(islandMessages(locale).reviewWaits);
    expect(document.querySelector('.qm-isle-row')).toBeNull();
    vi.restoreAllMocks();
  });

  const order = () => [...document.querySelectorAll('.qm-isle > :is(.qm-hero, .qm-focus), .qm-isle-panels .qm-focus')].map((part) => ['qm-hero', 'qm-focus-goal', 'qm-focus'].find((name) => part.classList.contains(name)));
  /** The width of the page, in pixels. The returned function changes it, as a turned tablet does. */
  const width = (start: number) => {
    let now = start;
    const seen = new Set<() => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(private read: () => void) {}
      observe() { seen.add(this.read); }
      disconnect() { seen.delete(this.read); }
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => now);
    return (to: number) => act(async () => {
      now = to;
      for (const read of seen) read();
    });
  };
  const session = () => ({ sessionId: 'S1', startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 25 * 60_000).toISOString() });

  it.each([
    [true, false, ['qm-hero', 'qm-focus-goal', 'qm-focus']],
    [true, true, ['qm-hero', 'qm-focus-goal', 'qm-focus']],
    [false, false, ['qm-hero', 'qm-focus-goal', 'qm-focus']],
    [false, true, ['qm-focus', 'qm-hero', 'qm-focus-goal']],
  ])('has one order for the eye and the keyboard (wide: %s, a session runs: %s)', async (wide, running, expected) => {
    if (running) answer = () => Response.json({ ...week, focus: session() });
    width(wide ? 1200 : 360);
    await show();
    expect(order()).toEqual(expected);
    // On glass over the island, or as plain cards below it.
    expect(document.querySelectorAll('.qm-isle-panels .qm-frost.qm-focus')).toHaveLength(wide ? 2 : 0);
    expect(document.querySelectorAll('.qm-isle > .qm-card.qm-focus')).toHaveLength(wide ? 0 : 2);
    vi.restoreAllMocks();
  });

  it('moves the timer above the island on a phone when a session starts, and leaves it there until the next visit', async () => {
    width(360);
    const m = islandMessages('en');
    const focus = session();
    cards['/api/gamification/v1/focus-sessions'] = () => Response.json(focus, { status: 201 });
    cards['/api/gamification/v1/focus-sessions/S1/end'] = () => Response.json({ minutes: 5, xp: 1 });
    await show();
    const idle = ['qm-hero', 'qm-focus-goal', 'qm-focus'];
    const running = ['qm-focus', 'qm-hero', 'qm-focus-goal'];
    const card = document.querySelector('.qm-focus:not(.qm-focus-goal)');
    button(m.focusStart)?.focus();
    await press(m.focusStart);
    expect(order()).toEqual(running);
    // The same block, now one compact row, and the focus is still in it.
    expect(card?.classList.contains('qm-isle-clock')).toBe(true);
    // The heading is clipped in the row, so the focus is on the new button.
    expect(document.activeElement).toBe(button(m.focusEnd));
    expect(card?.contains(document.activeElement)).toBe(true);
    await press(m.focusEnd);
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(order()).toEqual(running);
    expect(card?.textContent).toContain(m.focusResult(5, 1));
    expect(document.activeElement).toBe(button(m.focusStart));
    // The minutes and the topic can be changed for the next session.
    expect(card?.querySelector('details')?.open).toBe(false);

    await act(async () => root.unmount());
    // The store still has the island of the visit before, without a session.
    root = createRoot(document.body.firstElementChild as Element);
    await show();
    expect(order()).toEqual(idle);
    vi.restoreAllMocks();
  });

  it('keeps the chosen minutes, topic and goal, and a failed save, when the page gets narrow or wide', async () => {
    const turn = width(1200);
    const m = islandMessages('en');
    await show();
    const timer = () => document.querySelector('.qm-focus:not(.qm-focus-goal)') as HTMLElement;
    const pick = (scope: string, text: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>(`${scope} .qm-focus-choices button`)].find((b) => b.textContent?.startsWith(text))?.click());
    let done: (r: Response) => void = () => undefined;
    cards['/api/gamification/v1/goal'] = () => new Promise<Response>((r) => (done = r)) as unknown as Response;
    await pick('.qm-focus:not(.qm-focus-goal)', '60');
    await act(async () => {
      const select = timer().querySelector('select') as HTMLSelectElement;
      select.value = 'T2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await pick('.qm-focus-goal', '70');
    await turn(360);
    expect(document.querySelector('.qm-isle-panels .qm-focus')).toBeNull();
    await act(async () => done(new Response(null, { status: 503 })));
    expect(timer().querySelector('.qm-number')?.textContent).toBe('1:00:00');
    expect(timer().querySelector('select')?.value).toBe('T2');
    expect(timer().querySelector('summary')?.textContent).toBe(`${m.focusMinutes}: 60 · Limits`);
    expect(text()).toContain(m.goalFailed);
    vi.restoreAllMocks();
  });

  it('says on the compact row that the time is up', async () => {
    width(360);
    const m = islandMessages('en');
    answer = () => Response.json({ ...week, focus: { sessionId: 'S1', startedAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() - 1000).toISOString() } });
    await show();
    const line = [...document.querySelectorAll('.qm-isle-clock p')].find((p) => p.textContent === m.timeUp);
    expect(line).toBeDefined();
    expect(line?.classList.contains('qm-focus-ends')).toBe(false);
    vi.restoreAllMocks();
  });

  it('drops what one student chose when another comes back to the tab', async () => {
    const m = islandMessages('en');
    width(360);
    const focus = session();
    let user = 'A';
    cards['/api/profile/v1/me'] = () => Response.json({ userId: user });
    cards['/api/gamification/v1/goal'] = () => Response.json({ dailyXp: 70 });
    cards['/api/gamification/v1/focus-sessions'] = () => Response.json(focus, { status: 201 });
    cards['/api/gamification/v1/focus-sessions/S1/end'] = () => Response.json({ minutes: 5, xp: 1 });
    await show();
    const pick = (text: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>('.qm-focus-choices button')].find((b) => b.textContent?.startsWith(text))?.click());
    await pick('60');
    await pick('70');
    await act(async () => {
      const select = document.querySelector('select') as HTMLSelectElement;
      select.value = 'T2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press(m.focusStart);
    await press(m.focusEnd);
    expect(text()).toContain(m.goalSaved);
    expect(document.querySelector('.qm-isle-clock')).not.toBeNull();

    // The same student: everything stays.
    await act(async () => reopenStudy());
    expect(text()).toContain(m.goalSaved);
    expect(document.querySelector('.qm-isle-clock')).not.toBeNull();

    user = 'B';
    let arrive: () => void = () => undefined;
    answer = () => new Promise<Response>((r) => (arrive = () => r(Response.json(week)))) as unknown as Response;
    let back: Promise<void> | undefined;
    await act(async () => void (back = reopenStudy()));
    await act(async () => {
      arrive();
      await back;
    });
    await settle();
    expect(text()).not.toContain(m.goalSaved);
    expect(document.querySelector('.qm-isle-clock')).toBeNull();
    const timer = document.querySelector('.qm-focus:not(.qm-focus-goal)');
    expect(timer?.querySelector('.qm-number')?.textContent).toBe('25:00');
    expect(timer?.querySelector('select')?.value).toBe('');
    vi.restoreAllMocks();
  });

  it('drops the topic and the message of the goal when it is not known who came back', async () => {
    const m = islandMessages('en');
    cards['/api/profile/v1/me'] = () => new Response(null, { status: 503 });
    cards['/api/gamification/v1/goal'] = () => Response.json({ dailyXp: 70 });
    await show();
    const select = () => document.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select().value = 'T2';
      select().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.qm-focus-goal .qm-focus-choices button')].find((b) => b.textContent?.startsWith('70'))?.click());
    expect([select().value, text()?.includes(m.goalSaved)]).toEqual(['T2', true]);
    await act(async () => reopenStudy());
    expect([select().value, text()?.includes(m.goalSaved)]).toEqual(['', false]);
  });

  it('closes the choices when a session starts, so that the card is as high after it', async () => {
    const m = islandMessages('en');
    cards['/api/gamification/v1/focus-sessions'] = () => Response.json(session(), { status: 201 });
    cards['/api/gamification/v1/focus-sessions/S1/end'] = () => Response.json({ minutes: 5, xp: 1 });
    await show();
    const choices = () => document.querySelector<HTMLDetailsElement>('.qm-focus:not(.qm-focus-goal) details');
    await act(async () => void ((choices() as HTMLDetailsElement).open = true));
    await press(m.focusStart);
    await press(m.focusEnd);
    expect(choices()?.open).toBe(false);
  });

  it('does not press the next button of the timer with a held key', async () => {
    const m = islandMessages('en');
    cards['/api/gamification/v1/focus-sessions'] = () => Response.json(session(), { status: 201 });
    await show();
    const key = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(event);
      return event.defaultPrevented;
    };
    button(m.focusStart)?.focus();
    expect([key(false), key(true)]).toEqual([false, true]);
    await press(m.focusStart);
    button(m.focusEnd)?.focus();
    expect([key(false), key(true)]).toEqual([false, true]);
  });

  it('puts the focus on "Start" when the session ended in another tab', async () => {
    width(360);
    const m = islandMessages('en');
    cards['/api/profile/v1/me'] = () => Response.json({ userId: 'A' });
    cards['/api/gamification/v1/focus-sessions/S1/end'] = () => Response.json({ minutes: 5, xp: 1 });
    answer = () => Response.json({ ...week, focus: session() });
    await show();
    button(m.focusEnd)?.focus();
    answer = () => Response.json(week);
    await act(async () => reopenStudy());
    await settle();
    expect(document.activeElement).toBe(button(m.focusStart));
    vi.restoreAllMocks();
  });

  it('shows the timer as a time and one button, with the daily limit only once focus or planner gave XP', async () => {
    await show();
    const timer = document.querySelector('.qm-focus:not(.qm-focus-goal)');
    expect(timer?.querySelector('.qm-number')?.textContent).toBe('25:00');
    expect(timer?.querySelector('details')?.open).toBe(false);
    expect(timer?.querySelector('.qm-focus-note')).toBeNull();
    // The days left stand at the level steps, once.
    const m = islandMessages('en');
    expect(document.querySelector('.qm-level-steps [role=status]')?.textContent).toBe(`${m.now} · ${m.daysLeft(4)}`);
    expect(document.querySelector('.qm-level-panel')?.textContent.split(m.daysLeft(4))).toHaveLength(2);
    // Turn, zoom and pause come first for the keyboard.
    const tools = document.querySelector('.qm-hero-tools') as Element;
    expect(tools.compareDocumentPosition(document.querySelector('.qm-isle-panels') as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names the chosen landmark on the island', async () => {
    await show();
    await act(async () => three.options?.onPick('T2'));
    expect(document.querySelector('.qm-hero-labels span')?.textContent).toBe('Limits');
  });

  it('loads again when Back restores the page as it was left', async () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as unknown as Location);
    await show();
    await act(async () => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(reload).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('says that the highest level is reached', async () => {
    answer = () => Response.json({ ...week, xp: 400, level: 7 });
    await show();
    expect(text()).toContain(islandMessages('en').highestLevel(400));
    expect(nextPanel()).toContain(islandMessages('en').complete(7));
    expect(level()?.value).toBe(40);
  });

  it('says so when gamification is down, and tries again', async () => {
    const m = islandMessages('sv');
    answer = () => new Response(null, { status: 503 });
    await show('sv');
    expect(text()).toContain(m.failed);
    expect([...document.querySelectorAll('.qm-work-links a')].map((a) => a.getAttribute('href'))).toEqual(['/sv/practice/review', '/sv/mistakes']);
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

  it('shows a new student no zeros while a read is still on its way', async () => {
    answer = () => Response.json({ ...week, xp: 0, level: 1, topics: [], today: { ...week.today, xp: 0 } });
    cards = { ...far({ total: 0, items: [], goals: [goal(0)] }), '/api/gamification/v1/points': () => new Promise(() => undefined) as unknown as Response };
    await show();
    expect(journey()).toContain(journeyMessages('en').loading);
    expect(journey()).not.toContain(archiveMessages('en').mapEmpty);
    expect(document.querySelector('.qm-journey-goals')).toBeNull();
  });

  it.each([
    ['points', 'null'],
    ['achievements', 'null'],
    ['achievements', '{"items":null}'],
    ['achievements', '{"items":[{"achievementId":"A","title":{"en":"x","sv":"y"}}]}'],
    ['islands?limit=6', 'null'],
    ['islands?limit=6', '{}'],
    ['islands?limit=6', '{"items":[{"weekStart":"2026-12-28","biome":"new","xp":1,"xpPerLevel":40,"level":9,"focusMin":0}]}'],
  ])('keeps the page when %s answers %s', async (path, body) => {
    cards = { ...far({ total: 908, items: [], goals: [] }), [`/api/gamification/v1/${path}`]: () => new Response(body) };
    await show();
    expect(document.querySelector('.qm-focus')).not.toBeNull();
    expect(document.querySelector('.qm-journey .qm-actions')).not.toBeNull();
  });

  it('has one calm line when nothing of how far the student has come can be read', async () => {
    await show();
    expect(journey()).toContain(insightMessages('en').failed);
  });

  it('asks a student whose session has ended to sign in, from what stands below the island too', async () => {
    let gone = false;
    answer = () => (gone ? new Response(null, { status: 401 }) : Response.json(week));
    cards = {
      ...far({ total: 908, items: [], goals: [] }),
      '/api/gamification/v1/points': () => {
        gone = true;
        return new Response(null, { status: 401 });
      },
    };
    await show();
    await settle();
    expect(text()).toContain(shellMessages('en').signedOut);
  });

  it('reads how far the student has come again after new XP', async () => {
    cards = { ...far({ total: 908, items: [], goals: [] }) };
    await show();
    const reads = () => asked().filter((url) => url === '/api/gamification/v1/points').length;
    expect(reads()).toBe(1);
    answer = () => Response.json({ ...week, xp: 150, today: { ...week.today, xp: 39 } });
    await act(async () => loadIsland());
    await settle();
    expect(reads()).toBe(2);
  });

  it('holds the place of the island while it loads', async () => {
    answer = () => new Promise(() => undefined) as unknown as Response;
    await show();
    expect(document.querySelector('.qm-isle > .qm-isle-hold')?.textContent).toBe(islandMessages('en').loading);
    // `.qm-main p` limits text to 70ch, which is narrower than the island.
    expect(styles('island')).toMatch(/\.qm-main \.qm-isle-hold \{\s*max-width: none;/);
  });
});

const styles = (file: string) => readFileSync(`${import.meta.dirname}/${file}.css`, 'utf8');

it.each(['focus/focus', 'progress/progress'])('keeps a chosen button in line with the others, and shows it without colours of its own (%s)', (file) => {
  const chosen = [...styles(file).matchAll(/button\[aria-pressed='true'\](?: small)? \{([^}]*)\}/g)].map((rule) => rule[1]);
  expect(chosen).toHaveLength(2);
  expect(chosen[0]).not.toMatch(/transform|translate|margin|top:/);
  expect(chosen[1]).toMatch(/background: Highlight;[^}]*forced-color-adjust: none/);
});
