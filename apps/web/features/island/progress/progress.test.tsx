// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../../components/shell/client-config';
import { shellMessages } from '../../../components/shell/messages';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import Page from '../../../app/[locale]/(app)/island/progress/page';
import { islandMessages } from '../messages';
import { MonthCard } from './cards';
import { firstShown, minutes, stepOf } from './days';
import { progressMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/island/progress', notFound: () => undefined }));

const PROGRESS = '/api/gamification/v1/progress';
const MASTERY = '/api/adaptive/v1/mastery';
const ACHIEVEMENTS = '/api/gamification/v1/achievements';
const achievements = [
  { achievementId: 'A1', title: { en: 'First lesson', sv: 'Första lektionen' }, progress: { current: 3, target: 1 }, unlockedAt: '2028-02-28T23:30:00Z' },
  { achievementId: 'A2', title: { en: '50 exercises', sv: '50 övningar' }, progress: { current: 12, target: 50 }, unlockedAt: null },
];
const days = [
  { date: '2027-12-31', xp: 40, focusMin: 25 },
  { date: '2028-01-01', xp: 0, focusMin: 90 },
  { date: '2028-02-29', xp: 22, focusMin: 0 },
];
const topics = [
  { topicId: 'T1', xp: 48, focusMin: 75 },
  { topicId: 'T2', xp: 10, focusMin: 0 },
];
const items = [
  { topicId: 'T3', mastery: 0.35 },
  { topicId: 'T1', mastery: 0.7 },
  { topicId: 'T2', mastery: 0.699 },
];

let root: Root;
const text = () => document.body.textContent;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const cell = (date: string) => document.querySelector<HTMLElement>(`[data-date="${date}"]`);
const press = (name: string) => act(async () => all('button').find((b) => b.textContent === name)?.click());
const render = (node: ReactNode) => act(async () => root.render(node));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the progress page', () => {
  let answers: Record<string, () => Response>;
  const show = async (locale: 'en' | 'sv' = 'en', modules: object = {}) => {
    const page = await Page({ params: Promise.resolve({ locale }) });
    await render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>{page}</ModuleStatusContext>);
  };
  const rows = (heading: string) => all('section').find((s) => s.querySelector('h2')?.textContent === heading)?.querySelectorAll('li') ?? [];
  const key = (name: string) => act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
  const focused = () => (document.activeElement as HTMLElement).dataset['date'];

  beforeEach(() => {
    // A Wednesday, the day after a leap day. In Stockholm it is already 1 March.
    vi.useFakeTimers({ now: new Date('2028-02-29T23:30:00Z'), toFake: ['Date'] });
    answers = { [PROGRESS]: () => Response.json({ days, topics }), [MASTERY]: () => Response.json({ items }), [ACHIEVEMENTS]: () => Response.json({ items: achievements }) };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/catalog.json')) return Response.json({ locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Derivatives' }] }] });
      return answers[url]?.() ?? new Response(null, { status: 404 });
    }));
  });

  it.each(['en', 'sv'] as const)('has totals, every day of 53 weeks and the same numbers in a table (%s)', async (locale) => {
    const m = progressMessages(locale);
    await show(locale);
    expect(all('dd').map((d) => d.textContent)).toEqual(['62', '1 h 55 min', '3']);
    // 52 whole weeks, and Monday to Wednesday.
    expect(all('[role="gridcell"]')).toHaveLength(52 * 7 + 3);
    expect(all('[role="row"]').map((r) => r.querySelectorAll('[role="gridcell"]').length)).toEqual([53, 53, 53, 52, 52, 52, 52]);
    expect(cell('2028-02-29')?.getAttribute('aria-label')).toBe(m.dayValues(locale === 'en' ? 'Tuesday, February 29, 2028' : 'tisdag 29 februari 2028', 22, '0 min'));
    expect(cell('2028-02-28')?.getAttribute('aria-label')).toBe(m.dayEmpty(locale === 'en' ? 'Monday, February 28, 2028' : 'måndag 28 februari 2028'));
    expect(all('tbody tr').map((r) => [...r.querySelectorAll('td')].map((d) => d.textContent))).toEqual([['22', '0 min'], ['0', '1 h 30 min'], ['40', '25 min']]);
    expect(document.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe(`${m.heatmap} ${m.sameInTable}`);
    expect(text()).toContain('2028');
  });

  it.each(['en', 'sv'] as const)('has the link back to the island above the heading (%s)', async (locale) => {
    const m = progressMessages(locale);
    await show(locale);
    expect([...(document.body.firstElementChild?.children ?? [])].slice(0, 2).map((e) => [e.tagName, e.textContent])).toEqual([['P', m.back], ['H1', m.heading]]);
    expect(document.querySelector('.qm-back a')?.getAttribute('href')).toBe(`/${locale}/island`);
  });

  it('switches the heatmap between XP and focus time', async () => {
    const m = progressMessages('en');
    await show();
    const steps = () => days.map((d) => cell(d.date)?.dataset['step']);
    expect(steps()).toEqual(['3', '0', '2']);
    await press(m.focus);
    expect(steps()).toEqual(['2', '4', '0']);
    expect(document.querySelector('.qm-progress-legend')?.textContent).toContain('25–44 min');
    // Each step of the key is drawn as in the calendar, and more is larger.
    expect(all('.qm-progress-legend [data-step]').map((s) => s.dataset['step'])).toEqual(['1', '2', '3', '4']);
    const css = readFileSync(`${import.meta.dirname}/progress.css`, 'utf8');
    const sizes = [1, 2, 3, 4].map((step) => Number(new RegExp(`\\[data-step='${step}'\\] \\{\\s*--qm-step: (\\d+)%`).exec(css)?.[1]));
    expect(sizes).toEqual([40, 60, 80, 100]);
  });

  it('moves between days with the arrow keys and one tab stop, over the leap day and the change of year', async () => {
    const m = progressMessages('en');
    await show();
    const stops = () => all('[role="gridcell"][tabindex="0"]').map((c) => c.dataset['date']);
    expect(stops()).toEqual(['2028-03-01']);
    await act(async () => cell('2028-03-01')?.focus());
    await key('ArrowDown');
    expect(focused()).toBe('2028-03-01');
    await key('ArrowUp');
    expect(focused()).toBe('2028-02-29');
    expect(stops()).toEqual(['2028-02-29']);
    expect(document.querySelector('.qm-progress-chosen')?.textContent).toBe(m.dayValues('Tuesday, February 29, 2028', 22, '0 min'));
    await key('ArrowLeft');
    expect(focused()).toBe('2028-02-22');
    await act(async () => cell('2028-01-01')?.click());
    await key('ArrowUp');
    expect(focused()).toBe('2027-12-31');
    await key('Home');
    expect(focused()).toBe(firstShown('2028-03-01'));
    await key('ArrowLeft');
    expect(focused()).toBe('2027-03-01');
    await key('End');
    expect(focused()).toBe('2028-03-01');
  });

  it('gives a topic without a title the same number in both lists, and says which topics are strong', async () => {
    const [m, i] = [progressMessages('en'), islandMessages('en')];
    await show();
    expect([...rows(m.topicsHeading)].map((r) => r.textContent)).toEqual([`DerivativesXP48${m.focus}1 h 15 min`, `Topic 1XP10${m.focus}0 min`]);
    expect([...rows(m.strengthHeading)].map((r) => r.textContent)).toEqual([`Derivatives${i.strong}`, 'Topic 169 %', 'Topic 235 %']);
  });

  it('says what to do when there is no study at all', async () => {
    const m = progressMessages('en');
    answers = { [PROGRESS]: () => Response.json({ days: [], topics: [] }), [MASTERY]: () => Response.json({ items: [] }), [ACHIEVEMENTS]: () => Response.json({ items: [] }) };
    await show();
    for (const part of [m.noStudy, m.noTopics, m.noStrength]) expect(text()).toContain(part);
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe(m.heatmap);
    expect(all('[role="gridcell"][data-step="0"]')).toHaveLength(52 * 7 + 3);
  });

  it('shows one half when the other cannot be read, and tries that one again', async () => {
    const m = progressMessages('en');
    const good = answers;
    answers = { ...good, [MASTERY]: () => new Response(null, { status: 500 }) };
    await show();
    expect(text()).toContain(m.strengthFailed);
    expect(rows(m.topicsHeading)).toHaveLength(2);
    answers = good;
    await press(islandMessages('en').retry);
    expect(text()).not.toContain(m.strengthFailed);
    expect(rows(m.strengthHeading)).toHaveLength(3);
  });

  it.each(['en', 'sv'] as const)('has this month when the island can be read, and always how XP is earned (%s)', async (locale) => {
    const m = islandMessages(locale);
    await show(locale);
    expect([...rows(m.howHeading)].map((r) => r.textContent)).toEqual(m.how());
    expect(text()).not.toContain('undefined');
    expect(document.querySelector('.qm-progress-calendar')).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    answers['/api/gamification/v1/island'] = () => Response.json({ today: { date: '2028-02-29', selfReportedMax: 20 } });
    await show(locale);
    expect([...rows(m.howHeading)].map((r) => r.textContent)).toEqual(m.how(20));
    expect(document.querySelector('.qm-progress-calendar [aria-current=date]')?.textContent).toBe('29');
  });

  it.each(['en', 'sv'] as const)('has the achievements, unlocked and on the way, and says when they are missing (%s)', async (locale) => {
    const m = progressMessages(locale);
    await show(locale);
    expect([...rows(m.achievementsHeading)].map((r) => r.textContent)).toEqual([
      `${locale === 'en' ? 'First lesson' : 'Första lektionen'}${m.unlocked}${locale === 'en' ? 'Feb 29, 2028' : '29 feb. 2028'}`,
      `${locale === 'en' ? '50 exercises' : '50 övningar'}${m.countOf(12, 50)}`,
    ]);
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    answers[ACHIEVEMENTS] = () => new Response(null, { status: 500 });
    await show(locale);
    expect(text()).toContain(m.achievementsFailed);
    expect(rows(m.topicsHeading)).toHaveLength(2);
  });

  it('loads once for two presses, keeps the focus, and can fail and be tried again', async () => {
    const m = progressMessages('en');
    const good = answers[MASTERY];
    answers[MASTERY] = () => new Response(null, { status: 500 });
    await show();
    const waiting: ((response: Response) => void)[] = [];
    vi.mocked(fetch).mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
    const again = all('button').find((b) => b.textContent === islandMessages('en').retry);
    again?.focus();
    await act(async () => again?.click());
    await act(async () => again?.click());
    expect(text()).toContain(m.loading);
    expect(text()).not.toContain(m.strengthFailed);
    expect(document.activeElement).toBe(again);
    expect(again?.getAttribute('aria-disabled')).toBe('true');
    expect(waiting).toHaveLength(1);
    await act(async () => waiting[0]?.(new Response(null, { status: 500 })));
    expect(text()).toContain(m.strengthFailed);
    expect(document.activeElement).toBe(again);
    await act(async () => again?.click());
    expect(waiting).toHaveLength(2);
    await act(async () => waiting[1]?.(good?.() as Response));
    expect(rows(m.strengthHeading)).toHaveLength(3);
    expect(text()).not.toContain(m.strengthFailed);
    expect(document.activeElement?.textContent).toBe(m.strengthHeading);
  });

  it('shows the strength when the days cannot be read or gamification is in maintenance', async () => {
    const m = progressMessages('en');
    answers[PROGRESS] = () => new Response(null, { status: 500 });
    await show();
    expect(text()).toContain(m.daysFailed);
    expect(rows(m.strengthHeading)).toHaveLength(3);
    vi.mocked(fetch).mockClear();
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild as Element);
    await show('en', { gamification: { maintenance: true } });
    expect(text()).toContain(shellMessages('en').maintenanceHeading);
    expect(rows(m.strengthHeading)).toHaveLength(3);
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => url);
    for (const url of [PROGRESS, ACHIEVEMENTS]) expect(asked).not.toContain(url);
  });

  it.each(['days', 'strength'])('shows a card only when nothing that comes later can move it (%s first)', async (first) => {
    const m = progressMessages('en');
    const good = answers;
    const waiting = new Map<string, () => void>();
    const answer = (url: string) => act(async () => waiting.get(url)?.());
    const ISLAND = '/api/gamification/v1/island';
    vi.mocked(fetch).mockImplementation((url) => new Promise((resolve) => waiting.set(String(url), () => resolve(good[String(url)]?.() ?? new Response(null, { status: 404 })))));
    const shown = () => all('h2').map((h) => h.textContent);
    const loading = () => all('[role="status"]').filter((s) => s.textContent === m.loading);
    await show();
    if (first === 'strength') {
      await answer(MASTERY);
      await answer(ACHIEVEMENTS);
      expect(shown()).toEqual([]);
      expect(loading()).toHaveLength(1);
      await answer(PROGRESS);
    } else {
      await answer(PROGRESS);
    }
    expect(shown()).toEqual([m.yearHeading]);
    expect(loading()).toHaveLength(1);
    await answer(ISLAND);
    if (first === 'days') {
      expect(shown()).toEqual([m.yearHeading, islandMessages('en').howHeading, m.topicsHeading]);
      await answer(ACHIEVEMENTS);
      expect(shown()).not.toContain(m.achievementsHeading);
      await answer(MASTERY);
    }
    expect(shown()).toEqual([m.yearHeading, islandMessages('en').howHeading, m.topicsHeading, m.strengthHeading, m.achievementsHeading]);
  });

  it('keeps the cards below the days while the days are tried again', async () => {
    const m = progressMessages('en');
    const good = answers;
    answers = { ...good, [PROGRESS]: () => new Response(null, { status: 500 }) };
    await show();
    const later: (() => void)[] = [];
    vi.mocked(fetch).mockImplementation((url) =>
      String(url) === PROGRESS ? Promise.resolve(good[PROGRESS]?.() as Response) : new Promise((resolve) => later.push(() => resolve(new Response(null, { status: 404 })))),
    );
    await press(islandMessages('en').retry);
    expect(later).toHaveLength(1);
    expect(rows(m.strengthHeading)).toHaveLength(3);
    expect(rows(m.achievementsHeading)).toHaveLength(2);
    await act(async () => later[0]?.());
  });

  it('asks a signed-out visitor once to sign in', async () => {
    answers = { [PROGRESS]: () => new Response(null, { status: 401 }), [MASTERY]: () => new Response(null, { status: 401 }), [ACHIEVEMENTS]: () => new Response(null, { status: 401 }) };
    await show();
    expect(all('a[href^="/en/sign-in"]')).toHaveLength(1);
    expect(document.querySelector('[role="grid"]')).toBeNull();
  });
});

describe('the card of the month', () => {
  it('shows a leap month with the focus minutes of each day', async () => {
    await render(<MonthCard days={[...days, { date: '2028-02-01', xp: 5, focusMin: 45 }]} today="2028-02-29" locale="sv" />);
    expect(document.querySelector('h2')?.textContent).toBe('februari 2028');
    // Starts on a Tuesday.
    expect([...(document.querySelector('tbody tr')?.children ?? [])].map((d) => d.textContent)).toEqual(['', '145 min', '2', '3', '4', '5', '6']);
    expect(all('time').at(-1)?.textContent).toBe('29');
    expect(all('[aria-current="date"]').map((d) => d.textContent)).toEqual(['29']);
  });
});

it.each([
  [0, 0, 0],
  [19, 1, 1],
  [70, 4, 3],
])('%i is step %i for XP and %i for focus', (value, xp, focus) => {
  expect([stepOf(value, 'xp'), stepOf(value, 'focusMin')]).toEqual([xp, focus]);
});

it('writes minutes as hours from 60', () => {
  expect([0, 59, 60, 95].map(minutes)).toEqual(['0 min', '59 min', '1 h', '1 h 35 min']);
});
