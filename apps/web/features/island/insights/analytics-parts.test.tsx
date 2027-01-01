// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../../components/shell/client-config';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import type { Dashboard } from '../../dashboard/api';
import { dashboardMessages } from '../../dashboard/messages';
import { catalogPath, isCatalog } from '../../lessons/bundles';
import { useBundle } from '../../lessons/use-bundle';
import { loadIsland, reopenStudy } from '../focus/store';
import type { Island } from '../layout';
import { islandMessages } from '../messages';
import { Analytics } from './analytics';
import type { Insights } from './insights';
import { insightMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/island' }));

/** The catalogue comes as on a page that shows the block. */
function Page({ locale }: { locale: 'en' | 'sv' }) {
  return <Analytics locale={locale} owner="U" catalog={useBundle(catalogPath(locale), isCatalog)} />;
}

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
const groups = (...right: number[]) => right.map((r, i) => ({ until: `2026-12-0${i + 1}`, right: r }));
const topics: Insights['topics'] = [
  { topicId: 'T1', mastery: 0.93, reviewOn: '2027-02-01', lastPractisedOn: '2027-01-02', answers: 18, firstTries: 10, right: 9, rightWithHint: 1, mistakes: { open: 0, repaired: 1 }, lastFive: [true, true] },
  { topicId: 'T2', mastery: 0.129, reviewOn: '2027-01-06', lastPractisedOn: '2027-01-05', answers: 15, firstTries: 12, right: 5, rightWithHint: 2, mistakes: { open: 5, repaired: 2 }, lastFive: [false, true, true] },
  { topicId: 'T3', mastery: 0.3, answers: 0, firstTries: 0, right: 0, rightWithHint: 0, mistakes: { open: 0, repaired: 0 }, lastFive: [] },
  // Moved here by a retag: answers without a date.
  { topicId: 'T4', mastery: 0.5, answers: 1, firstTries: 1, right: 0, rightWithHint: 0, mistakes: { open: 1, repaired: 0 }, lastFive: [false] },
];
const steady: Insights = {
  answersAvailable: true,
  findings: [],
  firstTries: 105,
  levels: [
    { difficulty: 'easy', firstTries: 28, right: 26, groups: groups(18) },
    { difficulty: 'medium', firstTries: 62, right: 40, groups: groups(11, 14, 13) },
    { difficulty: 'hard', firstTries: 0, right: 0, groups: [] },
  ],
  mistakes: { open: 6, repaired: 3 },
  reviewToday: [],
  topics,
};
const dash: Dashboard = {
  progress: [{ date: '2026-12-30', mastery: 0.4 }, { date: '2027-01-02', mastery: 0.44 }, { date: '2027-01-05', mastery: 0.41 }],
  strengths: [],
  weaknesses: [],
  studyHabits: { activeDaysLast30: 16, avgSessionMin: 28 },
  streak: { current: 4, longest: 5 },
  examResults: [{ date: '2026-12-01', share: 0.38, passed: false }, { date: '2026-12-20', share: 0.74, passed: true }],
  examTopics: [{ topicId: 'T2', lostPoints: 4 }],
};
const days = [{ date: '2026-12-31', xp: 9, focusMin: 45 }, { date: '2027-01-05', xp: 9, focusMin: 90 }, { date: '2027-01-06', xp: 22, focusMin: 30 }];
// The streak of adaptive is one that ended.
const habits = { days: [], currentStreak: 0, longestStreak: 6 };
const catalog = (locale: string) => ({
  locale,
  courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Continuity' }, { topicId: 'T2', title: 'Integrals' }, { topicId: 'T3', title: 'Series' }] }],
});
const search = { lessons: [{ lessonId: 'L2', courseId: 'C', title: 'About integrals', premium: false, topics: ['Integrals'], headings: [] }] };

describe('the parts behind "Show more"', () => {
  let root: Root;
  let answers: Record<string, () => Response>;
  const m = insightMessages('en');
  const d = dashboardMessages('en');
  const rest = () => document.querySelector<HTMLDetailsElement>('.qm-ins-more') as HTMLDetailsElement;
  const part = (id: string) => rest().querySelector<HTMLElement>(`[aria-labelledby="${id}"]`);
  const parts = () => ['qm-topics', 'qm-first-tries', 'qm-weeks', 'qm-exams', 'qm-habits'].filter((id) => part(id));
  const rows = () => [...(part('qm-topics')?.querySelectorAll<HTMLButtonElement>('.qm-ins-topics button') ?? [])];
  const cells = (id: string) => [...(part(id)?.querySelectorAll('tbody tr') ?? [])].map((row) => [...row.children].map((cell) => cell.textContent));
  const press = (name: string) => act(async () => [...rest().querySelectorAll('button')].find((b) => b.textContent === name)?.click());
  const asked = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(path)).length;
  const toggle = (open: boolean) => act(async () => void (rest().open = open));
  const wide = (matches: boolean) => vi.spyOn(window, 'matchMedia').mockReturnValue({ matches, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
  const show = async (locale: 'en' | 'sv' = 'en', modules: object = {}) => {
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
          <Page locale={locale} />
        </ModuleStatusContext>,
      ),
    );
    await act(async () => void (await vi.dynamicImportSettled()));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    wide(true);
    answers = {
      '/api/gamification/v1/island': () => Response.json(island),
      '/api/adaptive/v1/insights': () => Response.json(steady),
      '/api/adaptive/v1/dashboard': () => Response.json(dash),
      '/api/gamification/v1/progress': () => Response.json({ days, topics: [] }),
      '/api/planner/v1/habits': () => Response.json(habits),
      'en/catalog.json': () => Response.json(catalog('en')),
      'sv/catalog.json': () => Response.json(catalog('sv')),
      'search.json': () => Response.json(search),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Object.entries(answers).find(([path]) => url.endsWith(path))?.[1]() ?? new Response(null, { status: 404 })));
    document.body.innerHTML = '<div></div>';
    root = createRoot(document.body.firstElementChild as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads nothing more before it is opened, and keeps what it read when it is closed', async () => {
    await show();
    expect(parts()).toEqual([]);
    expect([asked('/gamification/v1/progress'), asked('search.json')]).toEqual([0, 0]);
    await toggle(true);
    expect(parts()).toHaveLength(5);
    await act(async () => rows()[0]?.click());
    await toggle(false);
    await toggle(true);
    expect(rows()[0]?.getAttribute('aria-expanded')).toBe('true');
    // The first screen already asked for the dashboard.
    expect([asked('/gamification/v1/progress'), asked('/adaptive/v1/dashboard'), asked('/adaptive/v1/insights')]).toEqual([1, 1, 1]);
  });

  it.each(['en', 'sv'] as const)('lists the practised topics, weakest first, with words for every sign and no number for a strong one (%s)', async (locale) => {
    const l = insightMessages(locale);
    await show(locale);
    await toggle(true);
    const text = rows().map((r) => r.textContent ?? '');
    expect(text.map((t) => t.match(/^(Integrals|Topic 1|Ämne 1|Continuity)/)?.[0])).toEqual(['Integrals', locale === 'en' ? 'Topic 1' : 'Ämne 1', 'Continuity']);
    for (const said of [`${l.toDo}, 12 %`, `${l.lastAnswers}: ${l.markWrong}, ${l.markRight}, ${l.markRight}.`, l.answersCount(15), l.reviewNow]) expect(text[0]).toContain(said);
    expect(text[1]).toContain(`${l.onTheWay}, 50 %`);
    expect(text[2]).toContain(islandMessages(locale).strong);
    expect(text[2]).not.toContain('%');
    expect(part('qm-topics')?.querySelector('details')?.textContent).toBe(`${l.notPractised(1)}Series`);
  });

  it('shows the numbers of the chosen topic with one action: the lesson of a weak one, practice of another', async () => {
    await show();
    await toggle(true);
    await act(async () => rows()[0]?.click());
    const detail = () => rest().querySelector('.qm-ins-topic');
    for (const said of [`${m.readyNow}.`, `${m.rightFirstHeading}5 of 12`, `${m.rightWithHint}2 of 5`, `${m.repaired}2 of 7`]) expect(detail()?.textContent).toContain(said);
    const links = () => [...(detail()?.querySelectorAll('a') ?? [])].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links()).toEqual([[m.readLesson('Integrals'), '/en/courses/C/lessons/L2']]);
    await act(async () => rows()[2]?.click());
    expect(links()).toEqual([[m.practise('Continuity'), '/en/practice/C/T1']]);
    // Not in the catalogue and without a date: only its counts.
    await act(async () => rows()[1]?.click());
    expect([links(), detail()?.querySelectorAll('p')]).toEqual([[], expect.objectContaining({ length: 0 })]);
    await act(async () => rows()[1]?.click());
    expect(detail()).toBeNull();
  });

  it('ends each sentence with one full stop, also after a short month in Swedish', async () => {
    await show('sv');
    await toggle(true);
    await act(async () => rows()[2]?.click());
    expect(rest().querySelector('.qm-ins-topic p')?.textContent).toBe('Övades senast 2 jan. Repetera nästa gång 1 feb.');
  });

  it.each([[false, 5], [true, 10]])('starts with a few topics (wide: %s) and shows all on request', async (matches, first) => {
    wide(matches);
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, topics: Array.from({ length: 30 }, (_, i) => ({ ...topics[1], topicId: `N${i}`, mastery: i / 30 })) });
    await show();
    await toggle(true);
    expect(rows()).toHaveLength(first);
    await press(m.allTopics(30));
    expect(rows()).toHaveLength(30);
    await press(m.fewerTopics(first));
    expect(rows()).toHaveLength(first);
  });

  it('has the topics right after the numbers, then the results over time', async () => {
    await show();
    await toggle(true);
    expect([...rest().querySelectorAll('h2')].map((h) => h.id)).toEqual(['qm-next', 'qm-numbers', 'qm-topics', 'qm-first-tries', 'qm-weeks', 'qm-exams', 'qm-habits']);
    // The counts of the levels stand only with their chart.
    expect(part('qm-numbers')?.textContent).not.toContain(m.easy);
  });

  it('counts the first tries of each level also when there is no line for any', async () => {
    const level = (difficulty: 'easy' | 'medium' | 'hard', right: number, firstTries: number) => ({ difficulty, right, firstTries, groups: [] });
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, firstTries: 10, levels: [level('easy', 7, 9), level('medium', 0, 1), level('hard', 0, 0)] });
    await show();
    await toggle(true);
    expect([...(part('qm-first-tries')?.querySelectorAll('dl > div') ?? [])].map((div) => div.textContent)).toEqual([`${m.easy}7 of 9`, `${m.medium}0 of 1`, `${m.hard}${m.noneYet}`]);
    expect(part('qm-first-tries')?.querySelector('h2')?.textContent).toBe(m.rightFirstHeading);
    expect(part('qm-first-tries')?.querySelector('button, svg')).toBeNull();
  });

  it('draws the first tries of one level, with the same numbers in a table and without a verdict', async () => {
    await show();
    await toggle(true);
    // Medium has most dots.
    expect(part('qm-first-tries')?.querySelector('[aria-pressed=true]')?.textContent).toBe(m.medium);
    expect(part('qm-first-tries')?.querySelectorAll('circle')).toHaveLength(3);
    expect(part('qm-first-tries')?.querySelector('svg')?.getAttribute('aria-label')).toBe(m.firstTriesLabel('Medium', '55 %, 70 %, 65 %'));
    expect(cells('qm-first-tries')[1]).toEqual(['Dec 2, 2026', '14 of 20 (70 %)']);
    expect(part('qm-first-tries')?.textContent).toContain(m.laterHarder);
    await press(m.easy);
    expect(part('qm-first-tries')?.querySelector('svg')).toBeNull();
    expect(part('qm-first-tries')?.textContent).toContain(m.lineNeeds(28, 40));
  });

  it('draws focus time and mastery as two charts over the same weeks', async () => {
    await show();
    await toggle(true);
    const charts = [...(part('qm-weeks')?.querySelectorAll('.qm-dash-chart') ?? [])];
    expect(charts.map((c) => c.querySelector('.qm-dash-dates')?.textContent)).toEqual(Array(2).fill(`${m.week(47)}${m.week(1)}`));
    const [bars, dots] = [charts[0]?.querySelectorAll('.qm-chart-bar'), charts[1]?.querySelectorAll('circle')];
    expect([bars?.length, dots?.length]).toEqual([8, 2]);
    // The dot of a week stands under its bar.
    const bar = bars?.[7];
    expect(Number(dots?.[1]?.getAttribute('cx'))).toBe(Number(bar?.getAttribute('x')) + Number(bar?.getAttribute('width')) / 2);
    expect(cells('qm-weeks').slice(-3)).toEqual([[m.week(52), '0 min', '–'], [m.week(53), '45 min', '44 %'], [`${m.week(1)} ${m.weekOpen}`, '2 h', '41 %']]);
    expect(part('qm-weeks')?.textContent).toContain(m.masteryHint);
  });

  it('takes the streak from the planner, where it ends, and leaves out only the streak without it', async () => {
    const figures = () => [...(part('qm-habits')?.querySelectorAll('dl > div') ?? [])].map((div) => div.textContent);
    const others = [`${d.avgSession}28 min`, `${d.activeDays}16/30`];
    await show();
    await toggle(true);
    expect(figures()).toEqual([`${d.streak(6)}0 ${d.days(0)}`, ...others]);
    answers['/api/planner/v1/habits'] = () => new Response(null, { status: 503 });
    await show();
    await toggle(true);
    expect(figures()).toEqual(others);
    expect(parts()).toHaveLength(5);
    expect(rest().textContent).toContain(m.restFailed);
  });

  it.each([
    ['/api/gamification/v1/progress', ['qm-topics', 'qm-first-tries', 'qm-weeks', 'qm-exams', 'qm-habits']],
    ['/api/adaptive/v1/dashboard', ['qm-topics', 'qm-first-tries', 'qm-weeks', 'qm-habits']],
    ['/api/adaptive/v1/insights', ['qm-weeks', 'qm-exams', 'qm-habits']],
  ])('leaves out only what comes from %s when it fails, and says so', async (path, left) => {
    answers[path] = () => new Response(null, { status: 503 });
    await show();
    await toggle(true);
    expect(parts()).toEqual(left);
    expect(rest().querySelector('p.qm-ins-hint[role=status]')?.textContent).toBe(m.restFailed);
    if (path.endsWith('/progress')) expect(part('qm-weeks')?.querySelectorAll('.qm-dash-chart')).toHaveLength(1);
  });

  it('shows the days alone while adaptive is in maintenance', async () => {
    await show('en', { adaptive: { maintenance: true } });
    await toggle(true);
    expect(parts()).toEqual(['qm-weeks', 'qm-habits']);
    expect(asked('/adaptive/')).toBe(0);
  });

  it('says that it is loading, and nothing when all is there', async () => {
    const status = () => rest().querySelector('.qm-ins-page > p[role=status]')?.textContent;
    let answer: (response: Response) => void = () => undefined;
    answers['/api/gamification/v1/progress'] = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response;
    await show();
    expect(status()).toBe('');
    await toggle(true);
    expect(status()).toBe(m.restLoading);
    await act(async () => answer(Response.json({ days, topics: [] })));
    expect(status()).toBe('');
  });

  it('works without the answers: the topics have their share and dates, and no counts', async () => {
    answers['/api/adaptive/v1/insights'] = () =>
      Response.json({ answersAvailable: false, findings: [], reviewToday: [], topics: topics.map(({ topicId, mastery, reviewOn, lastPractisedOn }) => ({ topicId, mastery, reviewOn, lastPractisedOn })) });
    await show();
    await toggle(true);
    expect(parts()).toEqual(['qm-topics', 'qm-weeks', 'qm-exams', 'qm-habits']);
    expect(rows().map((r) => r.textContent)).toEqual([`Integrals${m.toDo}, 12 %${m.reviewNow}`, `Continuity${islandMessages('en').strong}${m.reviewOn('Feb 1')}`]);
    await act(async () => rows()[0]?.click());
    expect(rest().querySelector('.qm-ins-topic dl')?.childElementCount).toBe(0);
  });

  it('leaves out the streak without a word when the planner is switched off, and says so in maintenance', async () => {
    for (const [planner, said] of [[{ enabled: false }, ''], [{ maintenance: true }, m.restFailed]] as const) {
      await show('en', { planner });
      await toggle(true);
      expect(part('qm-habits')?.querySelectorAll('dl > div')).toHaveLength(2);
      expect(rest().querySelector('.qm-ins-page > p[role=status]')?.textContent).toBe(said);
    }
    expect(asked('/planner/')).toBe(0);
  });

  it('keeps the pressed row in view, and the list above the button that shortens it', async () => {
    wide(false);
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, topics: Array.from({ length: 7 }, (_, i) => ({ ...topics[1], topicId: `N${i}` })) });
    const seen: [string | null, unknown, number][] = [];
    // The size of the list says that it is already the new one.
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, to) {
      seen.push([this.textContent, to, rows().length + rest().querySelectorAll('.qm-ins-topic').length]);
    });
    await show();
    await toggle(true);
    await act(async () => rows()[2]?.click());
    expect(seen).toEqual([[rows()[2]?.textContent, { block: 'nearest' }, 6]]);
    await press(m.allTopics(7));
    expect(seen).toHaveLength(1);
    await press(m.fewerTopics(5));
    expect(seen[1]).toEqual([m.allTopics(7), { block: 'end' }, 6]);
  });

  it('rounds the average down, so that 70 % always means strong', async () => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, progress: [{ date: '2027-01-05', mastery: 0.697 }] });
    await show();
    await toggle(true);
    expect(part('qm-weeks')?.textContent).toContain(m.masteryNow(69));
    expect(part('qm-weeks')?.textContent).not.toContain('70 %');
  });

  it('leaves the average out when it is a strong one, and keeps the chart', async () => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, progress: [{ date: '2027-01-05', mastery: 0.7 }] });
    await show();
    await toggle(true);
    expect(part('qm-weeks')?.querySelector('p')?.textContent).toBe(m.focusTotal('2 h 45 min', 8));
    expect(part('qm-weeks')?.querySelectorAll('.qm-dash-chart')).toHaveLength(2);
  });

  it('reads the dashboard again with new study, and when the part is opened after a failure', async () => {
    const ok = answers['/api/adaptive/v1/dashboard'] as () => Response;
    answers['/api/adaptive/v1/dashboard'] = () => new Response(null, { status: 503 });
    await show();
    // Once more when the island arrives: the study days stand above the part.
    expect(asked('/adaptive/v1/dashboard')).toBe(2);
    answers['/api/adaptive/v1/dashboard'] = ok;
    await toggle(true);
    expect(part('qm-exams')).not.toBeNull();
    const before = asked('/adaptive/v1/dashboard');
    answers['/api/gamification/v1/island'] = () => Response.json({ ...island, xp: 140, today: { ...island.today, xp: 29 } });
    await act(async () => void (await loadIsland()));
    expect(asked('/adaptive/v1/dashboard')).toBe(before + 1);
  });

  it('gives a premium student the practice that the free catalogue does not know', async () => {
    const some = catalog('en');
    answers['en/catalog.json'] = () => Response.json({ ...some, courses: some.courses.map((c) => ({ ...c, topics: c.topics.map((t) => ({ ...t, hasExercises: false })) })) });
    answers['/api/adaptive/v1/recommendations'] = () => Response.json({ items: [{ recommendationId: 'R', type: 'exercise', id: 'E', courseId: 'C', topicId: 'T2', reasonCode: 'WEAK_TOPIC', reason: { en: 'x', sv: 'x' } }] });
    const exams = () => part('qm-exams')?.querySelector('.qm-dash-topics')?.innerHTML;
    await show();
    await toggle(true);
    expect(exams()).toContain(d.noExercisesYet);
    answers['/api/content/v1/exercises?ids=E'] = () => Response.json({ items: [{ exerciseId: 'E', type: 'numeric', stem: 'x' }] });
    await show();
    await toggle(true);
    expect(exams()).toContain('href="/en/practice/C/T2"');
  });

  it('looks for the open practice again when another student returns', async () => {
    const some = catalog('en');
    answers['en/catalog.json'] = () => Response.json({ ...some, courses: some.courses.map((c) => ({ ...c, topics: c.topics.map((t) => ({ ...t, hasExercises: false })) })) });
    await show();
    expect(asked('/adaptive/v1/recommendations')).toBe(0);
    await toggle(true);
    expect(asked('/adaptive/v1/recommendations')).toBe(1);
    answers['/api/profile/v1/me'] = () => Response.json({ userId: 'OTHER' });
    await act(async () => void (await reopenStudy()));
    expect(asked('/adaptive/v1/recommendations')).toBe(2);
  });

  it('names no topic before the catalogue is there', async () => {
    let answer: (response: Response) => void = () => undefined;
    answers['en/catalog.json'] = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response;
    await show();
    await toggle(true);
    expect(part('qm-topics')).toBeNull();
    await act(async () => answer(Response.json(catalog('en'))));
    expect(rows()[0]?.textContent).toContain('Integrals');
  });

  it('shows a new student the exams as soon as there is one, and asks for nothing more', async () => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, examResults: dash.examResults?.slice(1) });
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, firstTries: 9 });
    await show();
    await toggle(true);
    expect(parts()).toEqual(['qm-exams']);
    expect([asked('/gamification/v1/progress'), asked('/planner/')]).toEqual([0, 1]);
  });

  it('shows a new student without an exam none of it, and does not ask for it', async () => {
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, examResults: undefined, examTopics: undefined });
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, firstTries: 9 });
    await show();
    await toggle(true);
    expect(parts()).toEqual([]);
    expect(asked('/gamification/v1/progress')).toBe(0);
    expect(rest().textContent).toContain(m.unlock);
  });

  it('has no empty cards when there is no exam, habit or topic', async () => {
    answers['/api/planner/v1/habits'] = () => Response.json({ ...habits, longestStreak: 0 });
    answers['/api/adaptive/v1/dashboard'] = () => Response.json({ ...dash, progress: [], examResults: undefined, examTopics: undefined, studyHabits: { activeDaysLast30: 0, avgSessionMin: 0 }, streak: { current: 0, longest: 0 } });
    answers['/api/gamification/v1/progress'] = () => Response.json({ days: [], topics: [] });
    answers['/api/adaptive/v1/insights'] = () => Response.json({ ...steady, levels: undefined, topics: [] });
    await show();
    await toggle(true);
    expect(parts()).toEqual([]);
    expect(rest().querySelector('.qm-ins-page > p[role=status]')?.textContent).toBe('');
  });

  it('folds the charts on a phone, but not the numbers above them', async () => {
    wide(false);
    await show();
    await toggle(true);
    for (const id of ['qm-weeks', 'qm-exams', 'qm-habits']) expect(part(id)?.querySelector(':scope > details > summary')?.textContent).toBe(m.details);
    expect(part('qm-habits')?.querySelector(':scope > dl')?.textContent).toContain(d.streak(6));
  });
});
