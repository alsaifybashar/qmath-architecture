// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../../components/shell/client-config';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import { shellMessages } from '../../../components/shell/messages';
import type { Dashboard } from '../../dashboard/api';
import type { Catalog, Loaded } from '../../lessons/bundles';
import { dashboardMessages } from '../../dashboard/messages';
import { loadIsland, reopenStudy } from '../focus/store';
import type { Island } from '../layout';
import { Analytics } from './analytics';
import type { Insights } from './insights';
import { addDays } from '../progress/days';
import { insightMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const island: Island = {
  weekStart: '2027-01-04',
  biome: 'tropical',
  xp: 133,
  xpPerLevel: 40,
  level: 4,
  topics: [],
  today: { date: '2027-01-06', xp: 22, focusMin: 30, selfReportedXp: 0, selfReportedMax: 20 },
  dailyGoal: 40,
};
const steady: Insights = {
  answersAvailable: true,
  findings: [{ code: 'IMPROVING', kind: 'claim', now: 0.74, other: 0.52, answers: 64 }],
  firstTries: 56,
  levels: [
    { difficulty: 'easy', firstTries: 28, right: 26, groups: [] },
    { difficulty: 'medium', firstTries: 28, right: 15, groups: [] },
  ],
  mistakes: { open: 6, repaired: 3 },
  reviewToday: [],
  topics: [{ topicId: 'T1', mastery: 0.93, answers: 18, firstTries: 10, right: 9, rightWithHint: 1, mistakes: { open: 0, repaired: 1 }, lastFive: [true] }],
};
const dash: Dashboard = {
  progress: [{ date: '2027-01-05', mastery: 0.41 }],
  strengths: [],
  weaknesses: [],
  studyHabits: { activeDaysLast30: 17, avgSessionMin: 28 },
  streak: { current: 4, longest: 5 },
  examResults: [{ date: '2026-12-20', share: 0.74, passed: true }],
  examTopics: [],
};
/** 91 days until today, of which the last 12 have study: another number than adaptive's 17, and than the 6 of the streak. */
const planned = { days: Array.from({ length: 91 }, (_, i) => ({ date: addDays('2027-01-06', i - 90), active: i > 78 })), currentStreak: 6, longestStreak: 8 };
const catalog: Loaded<Catalog> = { state: 'ok', data: { locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Continuity' }] }] } };
const down = () => new Response(null, { status: 503 });
const PARTS = ['qm-next', 'qm-numbers', 'qm-topics', 'qm-first-tries', 'qm-weeks', 'qm-exams', 'qm-habits'];

describe('the learning insights as one block', () => {
  let root: Root;
  let answers: Record<string, () => Response | Promise<Response>>;
  const m = insightMessages('en');
  const d = dashboardMessages('en');
  const fold = () => document.querySelector<HTMLDetailsElement>('.qm-ins-more') as HTMLDetailsElement;
  const parts = () => [...fold().querySelectorAll('h2')].map((h) => h.id);
  const figures = () => [...document.querySelectorAll('.qm-analytics-numbers > li')].map((li) => li.textContent);
  const row = () => document.querySelector('.qm-analytics-numbers');
  const finding = () => document.querySelector('[aria-labelledby=qm-finding]')?.textContent;
  const asked = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(path)).length;
  const toggle = (open: boolean) => act(async () => void (fold().open = open));
  const newXp = () => {
    answers['/api/gamification/v1/island'] = () => Response.json({ ...island, xp: 140, today: { ...island.today, xp: 29 } });
    return act(async () => void (await loadIsland()));
  };
  const status = () => fold().querySelector('.qm-ins-page > p[role=status]')?.textContent;
  const show = async (modules: object = {}, locale: 'en' | 'sv' = 'en', settled = true) => {
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled }}>
          <Analytics locale={locale} owner="U" catalog={catalog} />
        </ModuleStatusContext>,
      ),
    );
    await act(async () => void (await vi.dynamicImportSettled()));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // Without the island the weeks are counted from the day of the device.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T12:00:00Z') });
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
    answers = {
      '/api/gamification/v1/island': () => Response.json(island),
      '/api/adaptive/v1/insights': () => Response.json(steady),
      '/api/adaptive/v1/dashboard': () => Response.json(dash),
      '/api/gamification/v1/progress': () => Response.json({ days: [{ date: '2027-01-06', xp: 22, focusMin: 30 }], topics: [] }),
      '/api/planner/v1/habits': () => Response.json(planned),
      'search.json': () => Response.json({ lessons: [] }),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Object.entries(answers).find(([path]) => url.endsWith(path))?.[1]() ?? new Response(null, { status: 404 })));
    document.body.innerHTML = '<div></div>';
    root = createRoot(document.body.firstElementChild as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const days = (n: number) => `${n} ${m.studyDays(n)}`;
  const streakOf = (n: number) => `${n} ${d.dayStreak(n)}${m.streakDone}${days(12)}`;
  const goal = (xp: number) => `${xp} ${m.xpToday(40)}${m.goalToday}${m.change}`;
  const all = () => [streakOf(6), goal(22), `41 ${m.of(56)} ${m.rightFirst}`];

  it('shows the key numbers, one finding and a closed part, and reads the rest when it is opened', async () => {
    await show();
    expect(figures()).toEqual(all());
    expect(finding()).toContain(m.IMPROVING.title);
    expect(fold().open).toBe(false);
    expect(fold().querySelector('summary')?.textContent).toBe(m.more);
    // The plain counts are there already, as on the island page.
    expect(parts()).toEqual(['qm-numbers']);
    expect([asked('/gamification/v1/progress'), asked('search.json')]).toEqual([0, 0]);
    await toggle(true);
    expect(parts()).toEqual(PARTS);
    for (const id of ['qm-exams', 'qm-habits']) expect(fold().querySelector(`[aria-labelledby=${id}]`)?.textContent).toContain(m.allCourses);
    expect([...fold().querySelectorAll('.qm-ins-links a')].map((a) => a.getAttribute('href'))).toEqual(['/en/island/progress']);
    await toggle(false);
    await toggle(true);
    // Read once each: the first report of the island is no reason to read again.
    for (const path of ['/insights', '/adaptive/v1/dashboard', '/habits', '/gamification/v1/progress', '/gamification/v1/island']) expect([path, asked(path)]).toEqual([path, 1]);
  });

  it('has the texts in Swedish', async () => {
    await show({}, 'sv');
    const l = insightMessages('sv');
    expect(figures()[2]).toBe(`41 ${l.of(56)} ${l.rightFirst}`);
    expect(fold().querySelector('summary')?.textContent).toBe(l.more);
  });

  const filled = () => document.querySelectorAll('.qm-button:not(.qm-button-secondary), button[type=submit]');

  it.each([
    ['recommendation', { recommendationId: 'R', type: 'exercise', id: 'E', courseId: 'C', topicId: 'T1', reasonCode: 'WEAK_TOPIC', reason: { en: 'Practise a topic', sv: 'x' } }],
    ['next step without one', undefined],
  ])('has no filled button, also with a %s', async (_, topRecommendation) => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, topRecommendation });
    await show();
    await toggle(true);
    await vi.waitFor(() => act(async () => expect(fold().querySelector('.qm-ins-next a')).not.toBeNull()), 10_000);
    expect(filled()).toHaveLength(0);
  }, 20_000);

  it('has no row when no number is there', async () => {
    for (const path of ['/api/adaptive/v1/insights', '/api/adaptive/v1/dashboard', '/api/planner/v1/habits', '/api/gamification/v1/island']) answers[path] = down;
    await show({}, 'sv');
    expect(row()).toBeNull();
  });

  it('leaves out the right first tries of a new student, and shows what is to come and no more requests', async () => {
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, findings: [], firstTries: 9 });
    await show();
    expect(figures()).toEqual(all().slice(0, 2));
    expect(finding()).toContain(m.unlockAfter(1));
    await toggle(true);
    expect(parts()).toEqual(['qm-next', 'qm-unlock', 'qm-exams']);
    expect(asked('/gamification/v1/progress')).toBe(0);
  });

  it('says what the first answers give, without an empty bar', async () => {
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, findings: [], firstTries: 0 });
    await show();
    expect(finding()).toBe(`${m.heading}${m.unlockFirst(10)}`);
    expect(document.querySelector('.qm-ins-finding progress')).toBeNull();
  });

  it.each(['/api/adaptive/v1/insights', '/api/planner/v1/habits', '/api/gamification/v1/island'])('shows the numbers together, once %s is there too', async (path) => {
    const ok = (answers[path] as () => Response)();
    let answer: (response: Response) => void = () => undefined;
    answers[path] = () => new Promise<Response>((resolve) => (answer = resolve));
    await show();
    expect(row()?.textContent).toBe(m.numbersLoading);
    await act(async () => answer(ok));
    expect(figures()).toEqual(all());
  });

  it.each(['/api/planner/v1/habits', '/api/gamification/v1/island'])('does not change the row when %s comes after it has failed', async (path) => {
    const ok = answers[path] as () => Response;
    answers[path] = down;
    await show();
    const before = figures();
    expect(before).not.toEqual(all());
    answers[path] = ok;
    await act(async () => void (await loadIsland()));
    await act(async () => void (await loadIsland()));
    expect(figures()).toEqual(before);
  });

  it('counts the study days by the calendar of planner, in the row and in the habits', async () => {
    await show();
    expect(row()?.querySelectorAll('circle')).toHaveLength(30);
    expect(row()?.querySelectorAll('circle[data-active=true]')).toHaveLength(12);
    await toggle(true);
    expect(fold().querySelector('[aria-labelledby=qm-habits]')?.textContent).toContain(`${d.activeDays}12/30`);
  });

  it('takes an answer of planner without the days for none', async () => {
    answers['/api/planner/v1/habits'] = () => Response.json({ currentStreak: 6, longestStreak: 8 });
    await show();
    expect(figures()).toEqual([days(17), ...all().slice(1)]);
    await toggle(true);
    expect(status()).toBe(m.restFailed);
  });

  it('leaves out the goal once the island is of yesterday', async () => {
    vi.setSystemTime(new Date('2027-01-07T12:00:00Z'));
    answers['/api/planner/v1/habits'] = () => Response.json({ ...planned, days: planned.days.map((day) => ({ ...day, date: addDays(day.date, 1) })) });
    await show();
    expect(figures()).toEqual([all()[0], all()[2]]);
  });

  /** The island of the one who comes back, which is on its way. */
  const comesBack = async (me: () => Response) => {
    await show();
    let answer: (response: Response) => void = () => undefined;
    answers['/api/profile/v1/me'] = me;
    answers['/api/planner/v1/habits'] = () => Response.json({ ...planned, currentStreak: 3 });
    answers['/api/gamification/v1/island'] = () => new Promise<Response>((resolve) => (answer = resolve));
    await act(async () => void reopenStudy());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
    return (response: Response) => act(async () => void (answer(response), await new Promise((resolve) => setTimeout(resolve))));
  };

  it.each([
    ['another student', () => Response.json({ userId: 'OTHER' })],
    ['somebody unknown', down],
  ])('waits again when %s comes back, and then shows only their numbers', async (_, me) => {
    const arrive = await comesBack(me);
    expect(row()?.textContent).toBe(m.numbersLoading);
    await arrive(Response.json({ ...island, today: { ...island.today, xp: 7 } }));
    expect(figures()).toEqual([streakOf(3), goal(7), all()[2]]);
  });

  it('does not put the goal from before beside the streak of somebody unknown, when their island fails', async () => {
    const arrive = await comesBack(down);
    await arrive(down());
    expect(figures()).toEqual([streakOf(3), all()[2]]);
  });

  it.each(['down', 'off'] as const)('needs no adaptive (%s)', async (state) => {
    if (state === 'down') for (const path of ['/api/adaptive/v1/insights', '/api/adaptive/v1/dashboard']) answers[path] = down;
    await show(state === 'off' ? { adaptive: { enabled: false } } : {});
    expect(figures()).toEqual(all().slice(0, 2));
    expect(finding()).toContain(m.failed);
    await toggle(true);
    expect(parts()).toEqual(['qm-next', 'qm-weeks', 'qm-habits']);
    expect(fold().textContent).toContain(m.restFailed);
    if (state === 'off') expect(asked('/adaptive/')).toBe(0);
  });

  it.each(['down', 'off'] as const)('needs no island: without gamification the goal is left out (%s)', async (state) => {
    answers['/api/gamification/v1/island'] = down;
    answers['/api/gamification/v1/progress'] = down;
    await show(state === 'off' ? { gamification: { enabled: false } } : {});
    expect(figures()).toEqual([all()[0], all()[2]]);
    expect(finding()).toContain(m.IMPROVING.title);
    await toggle(true);
    expect(parts()).toEqual(PARTS);
  });

  it.each([
    ['down', {}, true],
    ['switched off', { planner: { enabled: false } }, false],
    ['in maintenance', { planner: { maintenance: true } }, true],
  ])('needs no planner (%s)', async (_, modules, says) => {
    answers['/api/planner/v1/habits'] = down;
    await show(modules);
    expect(figures()).toEqual([days(17), ...all().slice(1)]);
    await toggle(true);
    expect(parts()).toEqual(PARTS);
    expect(fold().textContent?.includes(m.restFailed)).toBe(says);
  });

  it('reads again with new XP, and tries a failed part again when it is opened', async () => {
    const ok = answers['/api/gamification/v1/progress'] as () => Response;
    answers['/api/gamification/v1/progress'] = down;
    await show();
    await toggle(true);
    await toggle(false);
    answers['/api/gamification/v1/progress'] = ok;
    await toggle(true);
    expect(parts()).toEqual(PARTS);
    expect(status()).toBe('');
    const paths = ['/insights', '/adaptive/v1/dashboard', '/habits', '/gamification/v1/progress'];
    const before = paths.map(asked);
    await newXp();
    expect(figures()[1]).toBe(goal(29));
    expect(paths.map(asked)).toEqual(before.map((n) => n + 1));
  });

  // The same XP, so only the failure is a reason to read.
  it.each([
    ['/api/planner/v1/habits', false],
    ['/api/adaptive/v1/dashboard', false],
    ['/api/gamification/v1/progress', true],
  ])('tries %s again with a new report of the island (open: %s)', async (path, open) => {
    const ok = answers[path] as () => Response;
    answers[path] = down;
    await show();
    await toggle(open);
    const before = asked(path);
    answers[path] = ok;
    await act(async () => void (await loadIsland()));
    expect(asked(path)).toBe(before + 1);
  });

  it('reads the insights again with new XP, also after they failed', async () => {
    answers['/api/adaptive/v1/insights'] = down;
    await show();
    answers['/api/adaptive/v1/insights'] = () => Response.json(steady);
    await newXp();
    expect(figures()).toContain(all()[2]);
  });

  it('reads the insights again when the island comes only after a failure, with what may be newer XP', async () => {
    const ok = answers['/api/gamification/v1/island'] as () => Response;
    answers['/api/gamification/v1/island'] = down;
    await show();
    expect(asked('/insights')).toBe(1);
    answers['/api/gamification/v1/island'] = ok;
    await act(async () => void (await loadIsland()));
    expect(asked('/insights')).toBe(2);
  });

  it('does not wait for a switched-off planner, and asks nothing of a switched-off gamification', async () => {
    for (const modules of [{ planner: { enabled: false } }, { gamification: { enabled: false } }]) {
      await show(modules);
      await toggle(true);
      expect(status()).toBe('');
    }
    // Only the first of the two asked.
    expect(asked('/gamification/v1/progress')).toBe(1);
    await show({ gamification: { maintenance: true } });
    await toggle(true);
    expect(status()).toBe(m.restFailed);
    expect(asked('/gamification/v1/progress')).toBe(1);
  });

  it('reads nothing of adaptive and planner before the config says that they are on', async () => {
    await show({}, 'en', false);
    expect([asked('/adaptive/'), asked('/planner/')]).toEqual([0, 0]);
  });

  it('loads the page again when the browser restores it', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    await show();
    await act(async () => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(reload).toHaveBeenCalled();
  });

  it('asks the island who is signed in when a later answer says that the session has ended', async () => {
    await show();
    // The island answered with 200 before: only a new question can tell.
    answers['/api/gamification/v1/island'] = () => new Response(null, { status: 401 });
    answers['/api/gamification/v1/progress'] = () => new Response(null, { status: 401 });
    await toggle(true);
    await vi.waitFor(() => act(async () => expect(document.body.textContent).toContain(shellMessages('en').signedOut)), 10_000);
  });

  it('asks to sign in when the session ends after gamification has failed', async () => {
    await show();
    answers['/api/gamification/v1/island'] = down;
    answers['/api/gamification/v1/progress'] = () => new Response(null, { status: 401 });
    await toggle(true);
    await vi.waitFor(() => act(async () => expect(document.body.textContent).toContain(shellMessages('en').signedOut)), 10_000);
    expect(document.querySelector('.qm-analytics')).toBeNull();
  });

  it('asks to sign in at once, not when the island answers', async () => {
    answers['/api/gamification/v1/island'] = () => new Promise<Response>(() => undefined);
    answers['/api/adaptive/v1/insights'] = () => new Response(null, { status: 401 });
    await show();
    expect(document.body.textContent).toContain(shellMessages('en').signedOut);
  });

  it('starts over with the next step when another student returns in the tab', async () => {
    const recommendation = { recommendationId: 'R', type: 'exam', id: 'X', reasonCode: 'NEXT_LESSON', reason: { en: 'Because', sv: 'x' } };
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, topRecommendation: recommendation });
    answers['/api/adaptive/v1/recommendations/R/dismiss'] = down;
    await show();
    await toggle(true);
    const card = () => fold().querySelector('.qm-ins-next');
    await vi.waitFor(() => act(async () => expect(card()?.querySelector('button')).not.toBeNull()), 10_000);
    await act(async () => card()?.querySelector('button')?.click());
    expect(card()?.textContent).toContain(d.laterFailed);
    answers['/api/profile/v1/me'] = () => Response.json({ userId: 'OTHER' });
    await act(async () => void (await reopenStudy()));
    expect(card()?.textContent).not.toContain(d.laterFailed);
  }, 20_000);

  it('asks a student who signs out to sign in, and shows nothing of theirs', async () => {
    await show();
    answers['/api/gamification/v1/island'] = () => new Response(null, { status: 401 });
    await act(async () => void (await loadIsland()));
    expect(document.body.textContent).toContain(shellMessages('en').signedOut);
    expect(document.querySelector('.qm-analytics')).toBeNull();
  });

  it.each([200, 503])('believes the answers that the session has ended (island %s)', async (status) => {
    answers['/api/adaptive/v1/insights'] = () => {
      answers['/api/gamification/v1/island'] = () => new Response(null, { status: status === 200 ? 401 : status });
      return new Response(null, { status: 401 });
    };
    if (status === 503) answers['/api/gamification/v1/island'] = down;
    await show();
    await vi.waitFor(() => act(async () => expect(document.body.textContent).toContain(shellMessages('en').signedOut)), 10_000);
    expect(document.querySelector('.qm-analytics')).toBeNull();
  });

  it('offers the next step of adaptive inside the part', async () => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, topRecommendation: { recommendationId: 'R', type: 'exercise', id: 'E', courseId: 'C', topicId: 'T1', reasonCode: 'WEAK_TOPIC', reason: { en: 'Practise a topic', sv: 'x' } } });
    await show();
    await toggle(true);
    await vi.waitFor(() => act(async () => expect(fold().querySelector('.qm-ins-next')?.textContent).toContain('Practise a topic: Continuity')), 10_000);
    expect(document.querySelector('.qm-focus')).toBeNull();
  });
});
