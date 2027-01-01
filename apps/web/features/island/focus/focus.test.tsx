// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppNav } from '../../../components/shell/app-nav';
import { parseClientConfig } from '../../../components/shell/client-config';
import { shellMessages } from '../../../components/shell/messages';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import { LOCALES, type Locale } from '../../../i18n/config';
import { catalogPath, isCatalog } from '../../lessons/bundles';
import { useBundle } from '../../lessons/use-bundle';
import { Analytics } from '../insights/analytics';
import { DashboardView } from '../../dashboard/dashboard-view';
import { exerciseMessages } from '../../exercises/messages';
import { LessonExercises } from '../../exercises/views';
import { BIOMES, layoutOf, type Biome, type Island } from '../layout';
import { islandMessages } from '../messages';
import { IslandPage } from '../island-page';
import { progressMessages } from '../progress/messages';
import { ProgressPage } from '../progress/progress-page';
import { HEIGHT, WIDTH, drawIsland } from './picture';

let pathname = '/en/island';
// React in the browser cannot render its server component.
vi.mock('../island-page', async () => ({ IslandPage: (await import('../island-view')).IslandView }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('../scene', () => ({ createScene: () => ({ show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), pause: vi.fn(), dispose: vi.fn() }) }));
vi.mock('../../readiness/readiness', () => ({ Readiness: () => null }));

const NOW = Date.parse('2027-01-06T12:00:00Z');
const m = islandMessages('en');
const week: Island = {
  weekStart: '2027-01-04',
  biome: 'tropical',
  xp: 100,
  xpPerLevel: 40,
  level: 3,
  topics: [{ topicId: 'T1', xp: 48, strong: false }],
  today: { date: '2027-01-06', xp: 22, focusMin: 30, selfReportedXp: 10, selfReportedMax: 20 },
  dailyGoal: 40,
};
const running = (minutes: number, sessionId = 'S1') => ({ sessionId, startedAt: new Date(Date.now()).toISOString(), endsAt: new Date(Date.now() + minutes * 60_000).toISOString() });

/** The server: what it answers now, and what it was asked. */
let island: Island;
let down: boolean;
let end: { minutes: number; xp: number } | number;
let start: () => Response;
let date: number | undefined;
let asked: string[];
let user: string | undefined;
let noMe: boolean;
/** The answers behind the cards of the days; none is a 500. */
let days: { date: string; xp: number; focusMin: number }[] | undefined;
let streak: number | undefined;
let slowCards: boolean;
const ME = 'GET /api/profile/v1/me';
const count = (request: string) => asked.filter((a) => a === request).length;
const ISLAND = 'GET /api/gamification/v1/island';

let root: Root;
const text = () => document.body.textContent ?? '';
const dock = () => document.querySelector('.qm-dock')?.textContent;
const clocks = () => [...document.querySelectorAll('[role=timer]')].map((t) => t.textContent);
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name);
const press = (name: string) => act(async () => button(name)?.click());
const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (page: ReactNode, modules: object = {}, locale: Locale = 'en') => {
  const { mainNav, sections, account, unavailableBadge, unread } = shellMessages(locale);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild as Element);
  await act(async () =>
    root.render(
      <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
        <AppNav locale={locale} messages={{ mainNav, sections, account, unavailableBadge, unread }} />
        {page}
      </ModuleStatusContext>,
    ),
  );
  await after(0);
};
const back = async () => {
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await after(0);
};
// Also after a test that showed nothing, which in a shuffled order can be the first.
const leave = () => act(async () => root?.unmount());
const reload = async (page: ReactNode) => {
  await leave();
  await show(page);
};
const Dashboard = ({ owner = 'U1' }: { owner?: string | undefined }) => <DashboardView locale="en" owner={owner} />;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  pathname = '/en/island';
  island = week;
  down = false;
  end = { minutes: 25, xp: 8 };
  start = () => Response.json(running(25), { status: 201 });
  date = undefined;
  asked = [];
  user = 'U1';
  noMe = false;
  days = streak = undefined;
  slowCards = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? 'GET'} ${url}`;
    asked.push(request);
    if (url === '/api/profile/v1/me' && noMe) return new Response(null, { status: 429 });
    if (url === '/api/profile/v1/me') return user ? Response.json({ userId: user }) : new Response(null, { status: 401 });
    if (url.startsWith('/api/gamification') && !user) return new Response(null, { status: 401 });
    if (url.startsWith('/api/gamification') && down) return new Response(null, { status: 503 });
    if (request === ISLAND) return Response.json(island, date === undefined ? {} : { headers: { date: new Date(date).toUTCString() } });
    if (url.endsWith('/focus-sessions')) return start();
    if (url.endsWith('/end')) return typeof end === 'number' ? new Response(null, { status: end }) : Response.json(end);
    if (url.endsWith('/goal')) return Response.json(JSON.parse(String(init.body)));
    if (url.endsWith('/catalog.json')) return Response.json({ locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Derivatives' }] }] });
    if (url.endsWith('/lessons/L/exercises')) return Response.json({ items: [{ exerciseId: 'E', type: 'numeric', stem: 'Stem' }, { exerciseId: 'E2', type: 'numeric', stem: 'Stem' }] });
    if (url.endsWith('/attempts')) return Response.json({ correct: !String(init.body).includes('9'), score: 1, maxScore: 1, solution: 'S' });
    if (slowCards && /progress$|habits$/.test(url)) return new Promise<Response>(() => undefined);
    if (url.endsWith('/gamification/v1/progress')) return days ? Response.json({ days, topics: [] }) : new Response(null, { status: 500 });
    if (url.endsWith('/habits')) return streak ? Response.json({ days: [], currentStreak: streak, longestStreak: streak }) : new Response(null, { status: 500 });
    return new Response(null, { status: 404 });
  }));
});
afterEach(async () => {
  await leave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the focus timer', () => {
  it('starts, has the same time left after a reload and on every page, and ends early with what the server gave', async () => {
    start = () => {
      island = { ...week, focus: { ...running(45), topicId: 'T1' } };
      return Response.json(island.focus, { status: 201 });
    };
    await show(<IslandPage locale="en" />);
    await press('45 min');
    await act(async () => {
      const select = document.querySelector('select') as HTMLSelectElement;
      select.value = 'T1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press(m.focusStart);
    expect(vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body).toBe('{"minutes":45,"topicId":"T1"}');
    expect(clocks()).toEqual(['45:00']);
    expect(document.querySelector('.qm-focus-topic')?.textContent).toBe('Derivatives');
    await after(61_000);
    expect(clocks()).toEqual(['43:59']);

    pathname = '/en/dashboard';
    await reload(<Dashboard />);
    expect(clocks()).toEqual(['43:59']);
    expect(document.querySelector('.qm-dock a')?.getAttribute('href')).toBe('/en/island');
    pathname = '/en/island';
    await reload(<IslandPage locale="en" />);
    expect(clocks()).toEqual(['43:59']);

    end = { minutes: 1, xp: 0 };
    island = { ...week, xp: 104 };
    await press(m.focusEnd);
    expect(clocks()).toEqual([]);
    expect(text()).toContain(m.focusResult(1, 0));
    expect(text()).not.toContain(m.focusLimit);
    expect(text()).toContain(m.toNextLevel(24, 40, 4));
    expect(button(m.focusStart)).toBeDefined();
  });

  it('has its clock in the corner of every page but the island, which keeps no room for it', async () => {
    island = { ...week, focus: running(25) };
    pathname = '/en/exams';
    await show(null);
    expect(clocks()).toEqual(['25:00']);
    expect(document.querySelector('.qm-dock-clock')).not.toBeNull();
    pathname = '/en/island/progress';
    await reload(null);
    expect(document.querySelector('.qm-dock-clock')).not.toBeNull();
    for (const locale of LOCALES) {
      pathname = `/${locale}/island`;
      await leave();
      await show(null, {}, locale);
      // focus.css keeps the room for the clock only while the corner is there.
      expect(document.querySelector('.qm-dock')).toBeNull();
    }
  });

  it('shows the running session when a second one is started', async () => {
    await show(<IslandPage locale="en" />);
    start = () => {
      island = { ...week, focus: running(12) };
      return new Response(null, { status: 409 });
    };
    await press(m.focusStart);
    expect(text()).toContain(m.running);
    expect(clocks()).toEqual(['12:00']);
  });

  it('says when it could not start or end, and keeps a session that runs', async () => {
    await show(<IslandPage locale="en" />);
    start = () => new Response(null, { status: 503 });
    await press(m.focusStart);
    expect(text()).toContain(m.startFailed);
    start = () => Response.json((island = { ...week, focus: running(25) }).focus, { status: 201 });
    await press(m.focusStart);
    expect(text()).not.toContain(m.startFailed);
    end = 503;
    await press(m.focusEnd);
    expect(text()).toContain(m.endFailed);
    expect(clocks()).toHaveLength(1);
  });

  it('waits for the server when the time is up, never ends the session itself, and shows the XP and the daily limit', async () => {
    island = { ...week, focus: running(25) };
    end = { minutes: 25, xp: 3 };
    pathname = '/en/practice/C/T1';
    await show(null);
    await after(25 * 60_000 - 1000);
    expect(dock()).toContain('00:01');
    const before = count(ISLAND);
    await after(2000);
    // The clock of the server is a little behind.
    expect(count(ISLAND)).toBeGreaterThan(before);
    expect(asked.filter((a) => a.startsWith('POST'))).toEqual([]);
    expect(dock()).toBe('');
    island = { ...week, today: { ...week.today, selfReportedXp: 20 } };
    await after(4000);
    expect(count('POST /api/gamification/v1/focus-sessions/S1/end')).toBe(1);
    expect(dock()).toBe(`${m.focusResult(25, 3)} ${m.focusLimit}×`);
    await press(m.close);
    expect(dock()).toBe('');
  });

  it('shows what the session gave when it ended while the student was away', async () => {
    island = { ...week, focus: running(25) };
    await show(<IslandPage locale="en" />);
    // The computer slept, and the server settled the session.
    vi.setSystemTime(NOW + 3 * 3_600_000);
    island = week;
    await back();
    expect(text()).toContain(m.focusResult(25, 8));
    // After a reload the total of the day has it.
    await reload(<IslandPage locale="en" />);
    expect(text()).toContain(m.focusToday(30, 10, 20));
  });

  it('gives up on a server that does not answer when the time is up', async () => {
    island = { ...week, focus: running(15) };
    await show(<IslandPage locale="en" />);
    down = true;
    await after(15 * 60_000);
    expect(text()).toContain(m.timeUp);
    await after(61_000);
    expect(count(ISLAND)).toBeLessThanOrEqual(7);
    expect(text()).not.toContain(m.timeUp);
    expect(text()).toContain(m.stuck);
    const before = count(ISLAND);
    await after(10 * 60_000);
    expect(count(ISLAND)).toBe(before);
    down = false;
    island = week;
    await press(m.retry);
    await after(0);
    expect(text()).toContain(m.focusResult(25, 8));
    expect(text()).not.toContain(m.stuck);
  });

  it('asks again for the result when the first time fails', async () => {
    island = { ...week, focus: running(25) };
    await show(<IslandPage locale="en" />);
    island = week;
    end = 503;
    await back();
    expect(text()).not.toContain(m.focusResult(25, 8));
    end = { minutes: 25, xp: 8 };
    await after(3_000);
    expect(text()).toContain(m.focusResult(25, 8));
  });

  it('settles at the end also when the clock was corrected during the session', async () => {
    island = { ...week, focus: running(25) };
    await show(<IslandPage locale="en" />);
    vi.setSystemTime(NOW + 30 * 60_000);
    await after(2_000);
    expect(text()).toContain(m.timeUp);
    vi.setSystemTime(NOW + 60_000);
    await after(120_000);
    expect(clocks()[0]).toMatch(/^2/);
    await after(21 * 60_000);
    island = week;
    await after(120_000);
    expect(text()).toContain(m.focusResult(25, 8));
  });

  it('has separate buttons to start and end, and does not end a session whose time is up', async () => {
    await show(<IslandPage locale="en" />);
    const old = button(m.focusStart) as HTMLElement;
    old.focus();
    island = { ...week, focus: running(1) };
    await back();
    expect(old.isConnected).toBe(false);
    expect(document.activeElement?.id).toBe('qm-focus');
    await act(async () => old.click());
    expect(asked.filter((a) => a.startsWith('POST'))).toEqual([]);
    expect(button(m.focusEnd)).toBeDefined();
    await after(60_000);
    expect(button(m.focusEnd)).toBeUndefined();
  });

  it('puts the focus on "Start" when the time of a clock with the focus runs out', async () => {
    await show(<IslandPage locale="en" />);
    start = () => {
      island = { ...week, focus: running(1) };
      return Response.json(island.focus, { status: 201 });
    };
    button(m.focusStart)?.focus();
    await press(m.focusStart);
    expect(document.activeElement).toBe(button(m.focusEnd));
    await after(60_000);
    island = week;
    await after(20_000);
    expect(document.activeElement).toBe(button(m.focusStart));
  });

  it('forgets an old problem when the session changes', async () => {
    await show(<IslandPage locale="en" />);
    start = () => new Response(null, { status: 503 });
    await press(m.focusStart);
    expect(text()).toContain(m.startFailed);
    island = { ...week, focus: running(25) };
    await back();
    expect(text()).not.toContain(m.startFailed);
  });

  it('shows nothing of one student to the next, or after the session has ended', async () => {
    island = { ...week, focus: running(25) };
    pathname = '/en/dashboard';
    await show(<Dashboard />);
    island = week;
    await back();
    expect(dock()).toContain(m.focusResult(25, 8));
    user = 'U2';
    down = true;
    await back();
    expect(dock()).toBe('');
    expect(document.querySelector('.qm-level-panel')).toBeNull();
    down = false;
    island = { ...week, focus: running(25) };
    await back();
    expect(clocks()).toHaveLength(1);
    user = undefined;
    await back();
    expect(clocks()).toHaveLength(0);
    expect(document.querySelector('.qm-level-panel')).toBeNull();
    user = 'U3';
    await back();
    expect(document.querySelector('.qm-level-panel')).not.toBeNull();
  });

  /** The cards of the days stand in the insights, which are not on the island page. */
  function Insights() {
    return <Analytics locale="en" owner="U1" catalog={useBundle(catalogPath('en'), isCatalog)} />;
  }
  const cards = () => [...document.querySelectorAll('.qm-ins-two')].map((part) => part.textContent).join('');
  const openMore = async () => {
    await act(async () => void ((document.querySelector('.qm-ins-more') as HTMLDetailsElement).open = true));
    await after(0);
  };
  const SHOWN = /17 min of focus.*longest 9/;
  const showCards = async () => {
    [days, streak] = [[{ date: '2027-01-05', xp: 61, focusMin: 17 }], 9];
    await show(<Insights />);
    await openMore();
    expect(cards()).toMatch(SHOWN);
  };

  it('takes the cards of the days away at once when a known student is followed by another', async () => {
    await showCards();
    await back();
    expect(cards()).toMatch(SHOWN);
    user = 'U2';
    slowCards = true;
    await back();
    expect(document.querySelector('.qm-analytics')).not.toBeNull();
    expect(cards()).toBe('');
  });

  it('reads the cards again when an unknown student comes back, also when the island has the same numbers', async () => {
    island = { ...week, xp: 0, level: 1, topics: [], today: { ...week.today, xp: 0, focusMin: 0 } };
    await showCards();
    user = 'U2';
    [days, streak] = [[], 2];
    await back();
    expect(cards()).toContain('longest 2');
    expect(cards()).not.toMatch(/17 min|longest 9/);
  });

  it('keeps the cards of a student when they cannot be read again', async () => {
    await showCards();
    await back();
    days = streak = undefined;
    await back();
    island = { ...week, xp: 103, today: { ...week.today, xp: 25 } };
    await back();
    expect(cards()).toMatch(SHOWN);
  });

  it.each([
    ['the student was unknown', false, false],
    ['it is not known who came back', true, true],
  ])('shows no card of the student before when %s and the cards cannot be read, and brings them back', async (_, known, unanswered) => {
    await showCards();
    if (known) await back();
    const before = [days, streak] as const;
    days = streak = undefined;
    user = 'U2';
    noMe = unanswered;
    await back();
    expect(document.querySelector('.qm-analytics')).not.toBeNull();
    expect(cards()).toBe('');
    noMe = false;
    if (!unanswered) await back();
    [days, streak] = before;
    await back();
    expect(cards()).toMatch(SHOWN);
  });

  it('shows nothing of the student before on the progress page', async () => {
    pathname = '/en/island/progress';
    days = [{ date: '2027-01-05', xp: 61, focusMin: 17 }];
    await show(<ProgressPage locale="en" />);
    await back();
    const total = () => document.querySelector('dd')?.textContent;
    expect(total()).toBe('61');
    const reads = count('GET /api/gamification/v1/progress');
    await back();
    expect(count('GET /api/gamification/v1/progress')).toBe(reads);
    user = 'U2';
    days = undefined;
    await back();
    expect(total()).toBeUndefined();
    days = [{ date: '2027-01-05', xp: 7, focusMin: 0 }];
    await press(m.retry);
    expect(total()).toBe('7');
    user = undefined;
    await back();
    expect(total()).toBeUndefined();
    expect(document.querySelector('a[href^="/en/sign-in"]')).not.toBeNull();
  });

  it.each([
    ['the cards', () => <Insights />, '.qm-ins-two'],
    ['the progress page', () => <ProgressPage locale="en" />, '.qm-progress'],
  ])('reads %s again for a student who comes back after another one whom nobody could name', async (_, page, part) => {
    const [first, other] = part === '.qm-progress' ? ['61', '77'] : ['11 min of focus', '27 min of focus'];
    const shown = () => document.querySelector(part)?.textContent ?? '';
    const study = (xp: number) => [{ date: '2027-01-05', xp, focusMin: xp - 50 }];
    days = study(61);
    await show(page());
    if (part === '.qm-ins-two') await openMore();
    await back();
    expect(shown()).toContain(first);
    user = 'U2';
    noMe = true;
    days = study(77);
    await back();
    expect(shown()).toContain(other);
    user = 'U1';
    noMe = false;
    days = undefined;
    await back();
    expect(shown()).not.toContain(other);
    days = study(61);
    await back();
    if (button(m.retry)) await press(m.retry);
    expect(shown()).toContain(first);
  });

  it('takes the island away from another student, also after a return that did not say who it was', async () => {
    await show(<IslandPage locale="en" />);
    await back();
    noMe = true;
    await back();
    expect(text()).toContain(m.focusHeading);
    noMe = false;
    user = 'U2';
    down = true;
    await back();
    expect(text()).not.toContain(m.focusHeading);
  });

  it('drops the result of a student whom nobody could name when the known one comes back', async () => {
    pathname = '/en/planner';
    await show(null);
    await back();
    user = 'U2';
    noMe = true;
    island = { ...week, focus: running(1) };
    await back();
    island = week;
    await after(61_000);
    expect(dock()).toContain(m.focusResult(25, 8));
    user = 'U1';
    noMe = false;
    end = 404;
    await back();
    expect(dock()).toBe('');
  });

  it.each([
    ['removes the result of another student', 404, false],
    ['keeps the result of the student', 200, true],
  ])('asks again on the next return after a failed question, and then %s', async (_, status, kept) => {
    pathname = '/en/planner';
    await show(null);
    await back();
    user = 'U2';
    noMe = true;
    island = { ...week, focus: running(1) };
    await back();
    island = week;
    await after(61_000);
    expect(dock()).toContain(m.focusResult(25, 8));
    user = 'U1';
    noMe = false;
    end = 500;
    await back();
    expect(dock()).toContain(m.focusResult(25, 8));
    end = status === 200 ? { minutes: 25, xp: 8 } : status;
    const before = count('POST /api/gamification/v1/focus-sessions/' + asked.find((a) => a.endsWith('/end'))?.split('/').at(-2) + '/end');
    await back();
    expect(count('POST /api/gamification/v1/focus-sessions/' + asked.find((a) => a.endsWith('/end'))?.split('/').at(-2) + '/end')).toBe(before + 1);
    expect(dock() !== '').toBe(kept);
  });

  it('keeps the chosen numbers of the heatmap when the days are read again', async () => {
    const { focus } = progressMessages('en');
    days = [{ date: '2027-01-05', xp: 61, focusMin: 17 }];
    await show(<ProgressPage locale="en" />);
    await press(focus);
    await back();
    expect(count('GET /api/gamification/v1/progress')).toBe(2);
    expect(button(focus)?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps what a student has when it is not known who it is', async () => {
    noMe = true;
    down = true;
    await show(<IslandPage locale="en" />);
    down = false;
    island = { ...week, focus: running(25) };
    await press(m.retry);
    await back();
    expect(clocks()).toHaveLength(1);
    noMe = false;
    island = week;
    await back();
    expect(text()).toContain(m.focusResult(25, 8));
    await back();
    expect(text()).toContain(m.focusResult(25, 8));
  });

  it('knows whose result it shows, and does not ask who the student is on a page load', async () => {
    island = { ...week, focus: running(1) };
    pathname = '/en/planner';
    await show(null);
    expect(count(ME)).toBe(0);
    island = week;
    await after(61_000);
    expect(dock()).toContain(m.focusResult(25, 8));
    expect(count(ME)).toBe(1);
    user = 'U2';
    await back();
    expect(dock()).toBe('');
  });

  it('drops a result of an unknown student when the server refuses its session', async () => {
    noMe = true;
    island = { ...week, focus: running(1) };
    pathname = '/en/planner';
    await show(null);
    island = week;
    await after(61_000);
    await back();
    expect(dock()).toContain(m.focusResult(25, 8));
    end = 404;
    await back();
    expect(dock()).toBe('');
  });

  it('is right on a device whose clock is wrong', async () => {
    island = { ...week, focus: running(25) };
    date = NOW;
    vi.setSystemTime(NOW + 10 * 60_000);
    pathname = '/en/planner';
    await show(null);
    expect(clocks()).toEqual(['25:00']);
  });

  it('starts one session for two presses, and fills the bar as the time goes', async () => {
    date = NOW;
    let started: (response: Response) => void = () => undefined;
    await show(<IslandPage locale="en" />);
    start = () => new Promise<Response>((resolve) => (started = resolve)) as unknown as Response;
    await press(m.focusStart);
    expect(button(m.focusStart)?.getAttribute('aria-disabled')).toBe('true');
    await press(m.focusStart);
    expect(count('POST /api/gamification/v1/focus-sessions')).toBe(1);
    await act(async () => started(Response.json(running(25), { status: 201 })));
    await after(0);
    const bar = () => document.querySelector<HTMLProgressElement>('.qm-focus-running progress');
    expect(bar()?.max).toBe(25 * 60);
    expect(bar()?.value).toBe(0);
    await after(60_000);
    expect(bar()?.value).toBe(60);
  });

  it('says that the daily limit is reached before the student starts', async () => {
    island = { ...week, today: { ...week.today, selfReportedXp: 20 } };
    await show(<IslandPage locale="en" />);
    expect(text()).toContain(m.focusLimit);
  });
});

describe('the daily goal', () => {
  const pressed = () => document.querySelector('[aria-labelledby=qm-goal] [aria-pressed=true]')?.textContent;

  it('is saved, and counts from the next island', async () => {
    await show(<IslandPage locale="en" />);
    expect(pressed()).toBe('40 XP');
    expect(text()).toContain(m.goalNote);
    island = { ...week, dailyGoal: 70 };
    await press('70 XP');
    expect(vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'PUT')?.[1]?.body).toBe('{"dailyXp":70}');
    expect(pressed()).toBe('70 XP');
    expect(text()).toContain(m.goalSaved);
    expect(text()).toContain(`22 ${m.ofGoal(40)}`);
  });

  it('takes one goal at a time', async () => {
    await show(<IslandPage locale="en" />);
    let saved: (response: Response) => void = () => undefined;
    const send = vi.mocked(fetch).getMockImplementation() as typeof fetch;
    vi.mocked(fetch).mockImplementation((url, init) => {
      const answer = send(url, init);
      return init?.method === 'PUT' ? new Promise((resolve) => (saved = resolve)) : answer;
    });
    await press('70 XP');
    expect(button('20 XP')?.getAttribute('aria-disabled')).toBe('true');
    await press('20 XP');
    expect(count('PUT /api/gamification/v1/goal')).toBe(1);
    await act(async () => saved(Response.json({ dailyXp: 70 })));
    await after(0);
    expect(button('20 XP')?.getAttribute('aria-disabled')).toBe('false');
  });

  it('stays as it was when it could not be saved, and counts at once before the first XP', async () => {
    island = { ...week, xp: 0, level: 1, topics: [] };
    await show(<IslandPage locale="en" />);
    expect(text()).toContain(m.goalNoteNow);
    down = true;
    await press('20 XP');
    expect(pressed()).toBe('40 XP');
    expect(text()).toContain(m.goalFailed);
  });
});

describe('the XP after an answer', () => {
  const answer = async (n: number, value = '7') => {
    const form = document.querySelectorAll('form')[n] as HTMLFormElement;
    await act(async () => {
      const input = form.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => form.querySelector<HTMLButtonElement>('button[type=submit]')?.click());
    await after(0);
  };
  const practise = async (modules = {}) => {
    pathname = '/en/courses/C/lessons/L';
    await show(<LessonExercises locale="en" lessonId="L" />, modules);
    asked = [];
  };

  it('is on its way after a right answer only, then is what the island gained, and goes away', async () => {
    await practise();
    await answer(0, '9');
    expect(dock()).toBe('');
    asked = [];
    await answer(0);
    expect(dock()).toBe(m.xpComing);
    expect(document.querySelector('.qm-exercises .qm-dock')).toBeNull();
    await after(5_000);
    expect(dock()).toBe(m.xpComing);
    island = { ...week, xp: 103 };
    await after(10_000);
    expect(dock()).toBe(m.xpGained(3));
    await after(60_000);
    expect(dock()).toBe('');
    expect(count(ISLAND)).toBe(3);
  });

  it('counts from the answer, not from when the page was opened, and leaves focus time out', async () => {
    await practise();
    island = { ...week, xp: 110 };
    await answer(0);
    island = { ...week, xp: 121, today: { ...week.today, selfReportedXp: 18 } };
    await after(5_000);
    expect(dock()).toBe(m.xpGained(3));
  });

  it('shows the XP of a second right answer that comes later', async () => {
    await practise();
    await answer(0);
    await after(1_000);
    await answer(1);
    island = { ...week, xp: 103 };
    await after(5_000);
    expect(dock()).toBe(m.xpGained(3));
    island = { ...week, xp: 106 };
    await after(10_000);
    expect(dock()).toBe(m.xpGained(6));
  });

  it('still comes when the student was away for a moment', async () => {
    await practise();
    await answer(0);
    await back();
    expect(dock()).toBe(m.xpComing);
    island = { ...week, xp: 103 };
    await after(5_000);
    expect(dock()).toBe(m.xpGained(3));
  });

  it('starts at zero when a new week began', async () => {
    await practise();
    await answer(0);
    island = { ...week, weekStart: '2027-01-11', xp: 3 };
    await after(5_000);
    expect(dock()).toBe(m.xpGained(3));
  });

  it('asks four times at most when the events never arrive', async () => {
    await practise();
    await answer(0);
    await after(40_000);
    expect(dock()).toBe(m.xpNone);
    await after(600_000);
    expect(count(ISLAND)).toBe(4);
    expect(dock()).toBe('');
  });

  it('stops when the student leaves', async () => {
    await practise();
    await answer(0);
    await leave();
    await after(600_000);
    expect(count(ISLAND)).toBe(1);
    await show(null);
    expect(dock()).toBe('');
  });

  it('is not there while gamification is down, and practice works', async () => {
    down = true;
    await practise();
    await answer(0);
    expect(text()).toContain(exerciseMessages('en').correct);
    for (let i = 0; i < 8; i++) {
      expect(dock()).toBe('');
      await after(5_000);
    }
    expect(count(ISLAND)).toBe(4);
  });

  it('asks nothing while gamification is off', async () => {
    await practise({ gamification: { enabled: false } });
    await answer(0);
    await after(60_000);
    expect(text()).toContain(exerciseMessages('en').correct);
    expect(asked.filter((a) => a.includes('gamification'))).toEqual([]);
  });
});

describe('the island on the dashboard', () => {
  it('has the island, the level and a link, and asks for it once', async () => {
    pathname = '/en/dashboard';
    await show(<Dashboard />);
    const top = document.querySelector('.qm-dash-top');
    expect(top?.querySelector('[role=img]')?.getAttribute('aria-label')).toBe(m.picture(3));
    expect(top?.querySelector('.qm-level-panel strong')?.textContent).toBe(m.level(3));
    expect(top?.querySelector('a')?.getAttribute('href')).toBe('/en/island');
    // One request for the page, the numbers and the clock.
    expect(count(ISLAND)).toBe(1);
  });

  it.each([['down', {}], ['off', { gamification: { enabled: false } }]])('is not there while gamification is %s, and the rest is', async (_, modules) => {
    down = true;
    await show(<Dashboard />, modules);
    expect(document.querySelector('.qm-dash-top')).toBeNull();
    expect(document.querySelector('.qm-dash-courses')).not.toBeNull();
    expect(document.querySelector('.qm-analytics')).not.toBeNull();
  });

  it('asks once more for an island that fails, and does not push the page down when it comes after all', async () => {
    down = true;
    await show(<Dashboard />);
    // The page, the corner and the numbers asked together.
    expect(count(ISLAND)).toBe(1);
    down = false;
    await after(60_000);
    expect(count(ISLAND)).toBe(2);
    expect(document.querySelector('.qm-dash-top')).toBeNull();
  });

  it('shows an island that comes after all while the pointer still holds its place', async () => {
    const { matches } = Element.prototype;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      return selector === ':hover' ? this.className === 'qm-dash-courses' : matches.call(this, selector);
    });
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(hover: hover)', addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
    down = true;
    await show(<Dashboard />);
    expect(document.querySelector('.qm-dash-sky')).not.toBeNull();
    down = false;
    await after(60_000);
    expect(document.querySelector('.qm-dash-top .qm-level-panel')).not.toBeNull();
    vi.restoreAllMocks();
  });

  it('does not take the dashboard with it when it cannot be drawn', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    island = { ...week, topics: undefined } as unknown as Island;
    await show(<Dashboard />);
    expect(document.querySelector('.qm-dash-top')).toBeNull();
    expect(document.querySelector('.qm-dash-courses')).not.toBeNull();
    quiet.mockRestore();
  });

  it('draws every biome at every level inside the picture', () => {
    for (const biome of Object.keys(BIOMES) as Biome[]) {
      for (let level = 1; level <= 7; level++) {
        const pixels = drawIsland(layoutOf({ ...week, biome, topics: ['A', 'B', 'C', 'D', 'E', 'F'].map((topicId) => ({ topicId, xp: 90, strong: true })) }, level));
        const row = (y: number) => pixels.slice(y * WIDTH * 4, (y + 1) * WIDTH * 4).some(Boolean);
        expect([row(0), row(HEIGHT >> 1), row(HEIGHT - 1)]).toEqual([false, true, false]);
      }
    }
  }, 60_000);
});

it('has every text in both languages', () => {
  expect(Object.keys(islandMessages('sv'))).toEqual(Object.keys(m));
  for (const locale of LOCALES) expect(islandMessages(locale).focusResult(25, 8)).toMatch(/25 .*8/);
});
