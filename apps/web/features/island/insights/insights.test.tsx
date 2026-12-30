// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../../components/shell/client-config';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import { dashboardMessages } from '../../dashboard/messages';
import { IslandPage } from '../island-page';
import type { Island } from '../layout';
import { islandMessages } from '../messages';
import type { Insights } from './insights';
import { insightMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/island' }));
vi.mock('../scene', () => ({ createScene: () => ({ show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), dispose: vi.fn() }) }));

const island: Island = {
  weekStart: '2027-01-04',
  biome: 'tropical',
  xp: 133,
  xpPerLevel: 40,
  level: 4,
  topics: [{ topicId: 'T1', xp: 48, strong: false }],
  today: { date: '2027-01-06', xp: 22, focusMin: 0, selfReportedXp: 0, selfReportedMax: 20 },
  dailyGoal: 40,
};
const level = (difficulty: 'easy' | 'medium' | 'hard', right: number, firstTries: number) => ({ difficulty, right, firstTries, groups: [] });
const review = (topicId: string) => ({ topicId, courseId: 'C', exerciseIds: ['E'] });
const steady: Insights = {
  answersAvailable: true,
  findings: [
    { code: 'IMPROVING', kind: 'claim', now: 0.74, other: 0.52, answers: 64 },
    { code: 'HINTS', kind: 'claim', withHint: 26, right: 50, topicId: 'T1' },
    { code: 'REVIEW_DUE', kind: 'fact', topicId: 'T1', count: 2 },
  ],
  firstTries: 105,
  levels: [level('easy', 26, 28), level('medium', 26, 42), level('hard', 0, 0)],
  mistakes: { open: 24, repaired: 11 },
  reviewToday: [review('T1'), review('T2')],
  topics: [],
};
const catalog = { locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Derivatives' }] }] };
const search = { lessons: [{ lessonId: 'L1', courseId: 'C', title: 'About derivatives', premium: false, topics: ['Derivatives'], headings: [] }] };

describe('the insights on the island page', () => {
  let root: Root;
  let insights: () => Response | Promise<Response>;
  let dashboard: () => Response;
  const m = insightMessages('en');
  const card = () => document.querySelector<HTMLElement>('.qm-ins-finding');
  const next = () => document.querySelector<HTMLElement>('.qm-ins-next');
  const rest = () => document.querySelector<HTMLDetailsElement>('.qm-ins-more');
  const links = (part: Element | null) => [...(part?.querySelectorAll('a') ?? [])].map((a) => [a.textContent, a.getAttribute('href')]);
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => url);
  const show = async (locale: 'en' | 'sv' = 'en', modules: object = {}) => {
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
          <IslandPage locale={locale} />
        </ModuleStatusContext>,
      ),
    );
    await act(async () => void (await vi.dynamicImportSettled()));
  };
  const only = (finding: Insights['findings'][number], change: Partial<Insights> = {}) => (insights = () => Response.json({ ...steady, ...change, findings: [finding] }));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    insights = () => Response.json(steady);
    dashboard = () => new Response(null, { status: 503 });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/gamification/v1/island') return Response.json(island);
      if (url === '/api/adaptive/v1/insights') return insights();
      if (url === '/api/adaptive/v1/dashboard') return dashboard();
      if (url.endsWith('/catalog.json')) return Response.json(catalog);
      if (url.endsWith('/search.json')) return Response.json(search);
      return new Response(null, { status: 404 });
    }));
    document.body.innerHTML = '<div></div>';
    root = createRoot(document.body.firstElementChild as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the first finding, and the other patterns and the numbers in a closed part', async () => {
    await show();
    expect(card()?.querySelector('h2')?.textContent).toBe(m.IMPROVING.title);
    for (const part of [m.goingWell, '74 %', m.IMPROVING.versus(52), m.IMPROVING.from(64)]) expect(card()?.textContent).toContain(part);
    expect(rest()?.open).toBe(false);
    expect(rest()?.querySelector('summary')?.textContent).toBe(m.more);
    // The due reviews are not said twice: they stand among the numbers.
    expect([...(rest()?.querySelectorAll('h3') ?? [])].map((h) => h.textContent)).toEqual([m.hintsTitle, m.reviews, m.mistakes, m.rightFirstHeading]);
    const text = rest()?.textContent;
    for (const part of ['26 of 50', m.hintsVersus('Derivatives'), m.hintsFrom(50), '11 of 35', m.mistakesNow(24), '26 of 28', '26 of 42', m.noneYet]) expect(text).toContain(part);
    expect(links(rest()).slice(0, 3)).toEqual([[m.readLesson('Derivatives'), '/en/courses/C/lessons/L1'], [m.startReview, '/en/practice/review'], [m.toMistakes, '/en/mistakes']]);
  });

  it('has a next action for each finding, and none that leads nowhere', async () => {
    const cases: [Insights['findings'][number], Partial<Insights>, string, string | undefined][] = [
      [{ code: 'FORGETTING', kind: 'claim', now: 0.4, other: 0.7, answers: 90, topicId: 'T1' }, {}, m.FORGETTING.title, '/en/practice/review'],
      [{ code: 'FORGETTING', kind: 'claim', now: 0.4, other: 0.7, answers: 90 }, { reviewToday: [] }, m.FORGETTING.title, undefined],
      [{ code: 'TOO_FAST', kind: 'claim', now: 0.4, other: 0.7, answers: 90, exerciseIds: ['E'] }, {}, m.TOO_FAST.title, '/en/mistakes'],
      [{ code: 'TOO_FAST', kind: 'claim', now: 0.4, other: 0.7, answers: 90, exerciseIds: ['E'] }, { mistakes: { open: 0, repaired: 3 } }, m.TOO_FAST.title, undefined],
      // Not in the catalogue of this language, so it has no name.
      [{ code: 'HINTS', kind: 'claim', withHint: 9, right: 12, topicId: 'T9' }, {}, m.hintsTitle, undefined],
      [{ code: 'REVIEW_DUE', kind: 'fact', topicId: 'T1', count: 1 }, {}, m.reviewTitle('Derivatives'), '/en/practice/review'],
      [{ code: 'REVIEW_DUE', kind: 'fact', topicId: 'T9', count: 2 }, {}, m.reviewTitle(undefined), '/en/practice/review'],
      [{ code: 'OPEN_MISTAKES', kind: 'fact', open: 3, wrong: 8 }, {}, m.mistakesTitle, '/en/mistakes'],
    ];
    for (const [finding, change, title, href] of cases) {
      only(finding, change);
      await show();
      expect(card()?.querySelector('h2')?.textContent).toBe(title);
      expect(links(card()).map(([, to]) => to)).toEqual(href ? [href] : []);
      await act(async () => root.unmount());
      root = createRoot(document.body.firstElementChild as Element);
    }
  });

  it('says so when nothing waits', async () => {
    insights = () => Response.json({ ...steady, findings: [], reviewToday: [], mistakes: { open: 0, repaired: 11 } });
    await show();
    for (const part of [m.clearTitle, `52 ${m.of(105)}`, m.rightFirst]) expect(card()?.textContent).toContain(part);
    expect(links(rest()).map(([, to]) => to)).toEqual(['/en/island/map', '/en/island/progress']);
  });

  it.each(['en', 'sv'] as const)('shows a new student what the answers unlock, and no numbers (%s)', async (locale) => {
    const l = insightMessages(locale);
    insights = () => Response.json({ ...steady, findings: [], firstTries: 9, reviewToday: [] });
    await show(locale);
    expect(card()?.textContent).toContain(l.soFar);
    expect(card()?.textContent).toContain(`9 / 10 ${l.unlockAfter(1)}`);
    expect(card()?.querySelector('progress')?.value).toBe(9);
    expect(rest()?.textContent).toContain(l.unlock);
    expect(rest()?.textContent).not.toContain(l.numbersHint);
  });

  it('works without the answers: the reviews are still known', async () => {
    insights = () => Response.json({ answersAvailable: false, findings: [], reviewToday: [review('T1')], topics: [] });
    await show();
    expect(card()?.querySelector('[role=status]')?.textContent).toBe(m.unavailable);
    expect(links(card())).toEqual([[m.startReview, '/en/practice/review']]);
    expect([...(rest()?.querySelectorAll('h3') ?? [])].map((h) => h.textContent)).toEqual([m.reviews]);
  });

  it('says so when the insights fail, tries again and keeps the focus', async () => {
    insights = () => new Response(null, { status: 500 });
    await show();
    expect(card()?.textContent).toContain(m.failed);
    expect(links(card())).toEqual([[m.toMistakes, '/en/mistakes']]);
    expect(document.body.textContent).toContain(islandMessages('en').focusStart);
    insights = () => Response.json(steady);
    const again = card()?.querySelector('button');
    again?.focus();
    await act(async () => again?.click());
    expect(card()?.textContent).toContain(m.IMPROVING.title);
    expect(document.activeElement?.id).toBe('qm-finding');
  });

  it('never makes the island, the goal and the timer wait', async () => {
    insights = () => new Promise(() => undefined);
    await show();
    expect(card()?.querySelector('[role=status]')?.textContent).toBe(m.loading);
    for (const part of [islandMessages('en').weekIsland, islandMessages('en').goalHeading]) expect(document.body.innerHTML).toContain(part);
    expect(rest()?.textContent).toContain(m.history);
  });

  it('asks nothing of adaptive in maintenance, and still has a next step', async () => {
    await show('en', { adaptive: { maintenance: true } });
    expect(asked().filter((url) => String(url).includes('/adaptive/'))).toEqual([]);
    expect(card()?.textContent).toContain(m.failed);
    expect(card()?.querySelector('button')).toBeNull();
    await vi.waitFor(() => act(async () => expect(next()?.querySelector('a.qm-button')).not.toBeNull()), 5_000);
  }, 10_000);

  it('offers what adaptive recommends as the only filled button', async () => {
    const recommendation = { recommendationId: 'R', type: 'exercise', id: 'E', courseId: 'C', topicId: 'T1', reasonCode: 'WEAK_TOPIC', reason: { en: 'Practise a topic', sv: 'Öva' } };
    dashboard = () => Response.json({ topRecommendation: recommendation });
    await show();
    await vi.waitFor(() => act(async () => expect(next()?.textContent).toContain('Practise a topic: Derivatives')));
    expect(links(next())).toEqual([[dashboardMessages('en').start, '/en/practice/C/T1']]);
    expect(document.querySelectorAll('.qm-button:not(.qm-button-secondary), button[type=submit]')).toHaveLength(1);
  });

  it('opens the lesson when the recommendation says to read it, and no lesson when the student put it off', async () => {
    dashboard = () => Response.json({ topRecommendation: { recommendationId: 'R', type: 'exercise', id: 'E', courseId: 'C', topicId: 'T1', reasonCode: 'LESSON_FIRST', reason: { en: 'Read it again', sv: 'x' } } });
    await show();
    await vi.waitFor(() => act(async () => expect(links(next())[0]?.[1]).toBe('/en/courses/C/lessons/L1')));
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    dashboard = () => Response.json({ recommendationSnoozed: true });
    await show();
    expect(links(next())).toEqual([[dashboardMessages('en').toCourses, '/en/courses']]);
  });
});

it('has the same texts in both languages, and never names a cause', () => {
  const [en, sv] = [insightMessages('en'), insightMessages('sv')];
  expect(Object.keys(sv)).toEqual(Object.keys(en));
  for (const code of ['FORGETTING', 'TOO_FAST'] as const) {
    expect(en[code].title).toContain('goes together with'.replace('goes', code === 'TOO_FAST' ? 'go' : 'goes'));
    expect(sv[code].title).toContain('hänger ihop med');
  }
});
