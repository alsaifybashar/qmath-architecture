// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES, type Locale } from '../../i18n/config';
import { DashboardView } from './dashboard-view';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const m = dashboardMessages('en');
const rec = (id: string) => ({ recommendationId: id, type: 'exam', id: 'E', reason: { en: `Because ${id}`, sv: `För ${id}` } });
const lesson = (lessonId: string, topic: string, premium = false) => ({ lessonId, courseId: 'C', title: lessonId, premium, topics: [topic], headings: [] });
const topics = [
  { topicId: 'T1', title: 'Limits', hasExercises: false },
  { topicId: 'T2', title: 'Derivatives', hasExercises: true },
  { topicId: 'T3', title: 'Integrals', hasExercises: false },
];

let root: Root;
let answers: Record<string, () => Response | Promise<Response>>;
let calls: string[];
const count = (path: string) => calls.filter((c) => c.includes(path)).length;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const show = async (locale: Locale = 'en', modules: object = { billing: { enabled: false } }, settled = true) => {
  await act(async () =>
    root.render(
      <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled }}>
        <DashboardView locale={locale} owner="U" />
      </ModuleStatusContext>,
    ),
  );
  for (let i = 0; i < 5; i++) await settle();
};
const button = () => [...document.querySelectorAll('button')].find((b) => [m.later, m.findingNext].includes(b.textContent ?? '')) as HTMLButtonElement;
const click = (detail = 1) => act(async () => void button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  calls = [];
  answers = {
    '/dismiss': () => new Response(null, { status: 503 }),
    '/adaptive/v1/dashboard': () =>
      Response.json({
        progress: [],
        strengths: [],
        weaknesses: ['T1', 'T2', 'T3'].map((topicId) => ({ topicId, mastery: 0.1 })),
        studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 },
        streak: { current: 0, longest: 0 },
        topRecommendation: rec('R1'),
      }),
    '/adaptive/v1/recommendations': () => Response.json({ items: [] }),
    '/adaptive/v1/mastery': () => Response.json({ items: [{ topicId: 'T1', mastery: 0.1 }] }),
    '/planner/v1/items': () => Response.json({ items: [{ itemId: 'I', type: 'examDate', title: 'Final', dueAt: new Date(Date.now() + 864e5).toISOString(), courseId: 'C', reminders: [], completed: false }] }),
    'catalog.json': () => Response.json({ courses: [{ courseId: 'C', title: 'Calculus', topics }] }),
    'search.json': () => Response.json({ lessons: [lesson('L1', 'Limits'), lesson('L2', 'Limits'), lesson('P1', 'Integrals', true)] }),
  };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/gamification/')) return new Response(null, { status: 503 });
    calls.push(url);
    return (Object.entries(answers).find(([path]) => url.includes(path))?.[1] ?? (() => Response.json({ items: [] })))();
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('the exam results card', () => {
  const dashboard = (extra: object) => () =>
    Response.json({ progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 }, ...extra });

  it('shows the results with a keyboard link to practise the topic that cost most points', async () => {
    answers['/adaptive/v1/dashboard'] = dashboard({ examResults: [{ date: '2026-12-01', share: 0.4, passed: false }, { date: '2026-12-20', share: 0.8, passed: true }], examTopics: [{ topicId: 'T2', lostPoints: 4 }] });
    await show();
    const card = document.querySelector('section[aria-labelledby="qm-exams"]');
    expect(card?.querySelector('h2')?.textContent).toBe(m.examsHeading);
    expect(card?.querySelector('svg')?.getAttribute('role')).toBe('img');
    const link = card?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/en/practice/C/T2');
    expect(link?.tabIndex).not.toBe(-1);
  });

  it('is not there without a result, or when adaptive fails', async () => {
    answers['/adaptive/v1/dashboard'] = dashboard({});
    await show();
    expect(document.querySelector('#qm-exams')).toBeNull();
    answers['/adaptive/v1/dashboard'] = () => new Response(null, { status: 503 });
    await show();
    expect(document.querySelector('#qm-exams')).toBeNull();
  });
});

describe('the progress fold', () => {
  const fold = () => document.querySelector('details.qm-dash-fold') as HTMLDetailsElement | null;
  const toggle = (open: boolean) =>
    act(async () => {
      const details = fold();
      if (!details) throw new Error('no fold');
      details.open = open;
      details.dispatchEvent(new Event('toggle'));
    });
  beforeEach(() => localStorage.clear());

  it('holds the insights and the link to the mistakes, closed on a first visit', async () => {
    await show();
    expect(fold()?.open).toBe(false);
    expect(fold()?.querySelector('summary')?.textContent).toContain(m.progressFold);
    expect(fold()?.querySelector('summary')?.textContent).toContain(m.foldTeaser(0));
    for (const id of ['#qm-progress', '#qm-habits']) expect(fold()?.querySelector(id)).not.toBeNull();
    expect(fold()?.querySelector('a[href$="/mistakes"]')).not.toBeNull();
    expect(document.querySelectorAll('a[href$="/mistakes"]')).toHaveLength(1);
  });

  it('is open the next time when it was left open, and closed again when it was closed', async () => {
    await show();
    await toggle(true);
    expect(localStorage.getItem('qm-dash-fold')).toBe('open');
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await show();
    expect(fold()?.open).toBe(true);
    await toggle(false);
    expect(localStorage.getItem('qm-dash-fold')).toBe('closed');
  });

  it('is not there when adaptive fails, and the mistakes link stays outside it', async () => {
    answers['/adaptive/v1/dashboard'] = () => new Response(null, { status: 503 });
    await show();
    expect(fold()).toBeNull();
    expect(document.querySelectorAll('a[href$="/mistakes"]')).toHaveLength(1);
  });

  it('leaves "Remind me tomorrow" as a quiet link-like button beside the one action', async () => {
    await show();
    expect(button().className).toBe('qm-dash-later');
    expect(button().closest('section')?.querySelectorAll('.qm-button:not(.qm-button-secondary)').length).toBeLessThanOrEqual(1);
  });
});

describe('a topic without exercises', () => {
  const links = () => [...document.querySelectorAll('.qm-dash-topics a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`);

  it.each(LOCALES)('leads to its first lesson from "To work on" and from the exam card, with one search file (%s)', async (locale) => {
    await show(locale);
    const word = dashboardMessages(locale).lesson;
    const [practice, read] = [`Derivatives /${locale}/practice/C/T2`, `Limits ${word} /${locale}/courses/C/lessons/L1`];
    // The exam card, which puts topics without exercises last; then the weak topics.
    expect(links()).toEqual([practice, read, read, practice]);
    expect(calls.filter((c) => c.includes('search.json'))).toEqual([`/content/v1/${locale}/search.json`]);
  });

  it('leads to a premium lesson only when billing is known to be on', async () => {
    await show('en', {}, true);
    expect(links().filter((l) => l.includes('P1'))).toHaveLength(2);
    await show('en', {}, false);
    expect(links().filter((l) => l.includes('P1'))).toEqual([]);
  });

  it.each([
    ['fails', () => new Response(null, { status: 500 })],
    ['hangs', () => new Promise<Response>(() => {})],
  ])('is plain text when the search file %s', async (_, answer) => {
    answers['search.json'] = answer;
    await show();
    expect(links()).toEqual(['Derivatives /en/practice/C/T2', 'Derivatives /en/practice/C/T2']);
  });

  it('is not linked to a lesson before it is known that it has no exercise for this student', async () => {
    let arrive = (_: Response) => {};
    answers['/adaptive/v1/recommendations'] = () => new Promise((resolve) => (arrive = resolve));
    answers['/planner/v1/items'] = () => Response.json({ items: [] });
    await show();
    expect(count('search.json')).toBe(0);
    expect(links()).toHaveLength(1);
    await act(async () => arrive(Response.json({ items: [] })));
    for (let i = 0; i < 3; i++) await settle();
    expect(links()).toHaveLength(2);
  });

  it('is the only reason to load the search file', async () => {
    answers['catalog.json'] = () => Response.json({ courses: [{ courseId: 'C', title: 'Calculus', topics: topics.map((t) => ({ ...t, hasExercises: true })) }] });
    await show();
    expect(links()).toHaveLength(6);
    expect(count('search.json')).toBe(0);
  });
});

describe('"Remind me tomorrow"', () => {
  const message = () => button()?.parentElement?.querySelector('[role=status]')?.textContent;

  it('says once that it failed, with the recommendation and the focus still there, and then succeeds', async () => {
    await show();
    button().focus();
    const focused = document.activeElement;
    await click();
    await settle();
    expect(message()).toBe(m.laterFailed);
    expect(document.body.textContent?.split(m.laterFailed)).toHaveLength(2);
    expect(document.body.textContent).toContain('Because R1');
    expect(document.activeElement).toBe(focused);
    expect(button().getAttribute('aria-disabled')).toBe('false');

    answers['/dismiss'] = () => new Response(null, { status: 204 });
    answers['/adaptive/v1/recommendations'] = () => Response.json({ items: [rec('R2')] });
    await click();
    for (let i = 0; i < 3; i++) await settle();
    expect(document.body.textContent).toContain('Because R2');
    expect(document.body.textContent).not.toContain(m.laterFailed);
    expect(document.activeElement?.id).toBe('qm-next');
  });

  it.each([
    ['en', 'Your session has ended, so the reminder was not saved. Sign in and try again.'],
    ['sv', 'Din session har gått ut, så påminnelsen sparades inte. Logga in och försök igen.'],
  ] as const)('says that nothing was saved and asks to sign in again when the session has ended (%s)', async (locale, message) => {
    answers['/dismiss'] = () => new Response(null, { status: 401 });
    await show(locale);
    const later = [...document.querySelectorAll('button')].find((b) => b.textContent === dashboardMessages(locale).later);
    await act(async () => later?.click());
    await settle();
    expect(document.querySelector('.qm-dash-next [role=status] p')?.textContent).toBe(message);
    expect(document.querySelector('.qm-dash-next a')?.getAttribute('href')).toBe(`/${locale}/sign-in?next=%2Fen%2Fdashboard`);
    expect(document.body.textContent).not.toContain(m.laterFailed);
    expect(document.activeElement?.id).toBe('qm-next');
  });

  it.each([404, 409])('shows the next recommendation when this one is gone (%i), after one request', async (status) => {
    answers['/dismiss'] = () => new Response(null, { status });
    await show();
    const before = count('/recommendations') - count('/dismiss');
    answers['/adaptive/v1/recommendations'] = () => Response.json({ items: [rec('R1'), rec('R2')] });
    await click();
    for (let i = 0; i < 3; i++) await settle();
    expect(document.body.textContent).toContain('Because R2');
    expect(document.body.textContent).not.toContain(m.laterFailed);
    expect(document.activeElement?.id).toBe('qm-next');
    expect(count('/dismiss')).toBe(1);
    expect(count('/recommendations') - count('/dismiss')).toBe(before + 1);
  });

  it('sends one request for a second press while it works, a double click and a held Enter', async () => {
    let fail = () => {};
    answers['/dismiss'] = () => new Promise((resolve) => (fail = () => resolve(new Response(null, { status: 503 }))));
    await show();
    await click();
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().disabled).toBe(false);
    await click();
    expect(count('/dismiss')).toBe(1);
    await act(async () => fail());
    await settle();
    // Failed at once: still the same double click, or the same held key.
    await click(2);
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    await act(async () => void button().dispatchEvent(held));
    expect(held.defaultPrevented).toBe(true);
    expect(count('/dismiss')).toBe(1);
  });
});
