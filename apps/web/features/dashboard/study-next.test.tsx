// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { DashboardView } from './dashboard-view';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));
vi.mock('../readiness/readiness', () => ({ Readiness: () => null }));

const m = dashboardMessages('en');
const lesson = (id: string) => ({ recommendationId: `R-${id}`, type: 'lesson', id, courseId: 'C', reasonCode: 'NEXT_LESSON', reason: { en: `Because ${id}`, sv: 'x' } });
const exercise = { recommendationId: 'R-E1', type: 'exercise', id: 'E1', courseId: 'C', topicId: 'T', reasonCode: 'WEAK_TOPIC', reason: { en: 'Practise', sv: 'x' } };
const empty = { progress: [], strengths: [], weaknesses: [], reviewToday: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 } };
const catalog = (hasExercises: boolean) => ({ locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false, topics: [{ topicId: 'T', title: 'Limits', hasExercises }] }] });
const outline = (...ids: string[]) => ({ courseId: 'C', title: 'C', chapters: [{ chapterId: 'K', title: 'K', lessons: ids.map((lessonId) => ({ lessonId, title: `Title ${lessonId}` })) }] });

/** An answer after `ms`, or one that never comes. A path without one is a 404. */
type Answer = { body?: unknown; ms?: number; hangs?: true };

describe('"Study next" on the loaded dashboard', () => {
  let root: Root;
  let answers: Record<string, Answer>;
  const card = () => document.querySelector('.qm-dash-next');
  const text = () => card()?.textContent ?? '';
  const href = () => card()?.querySelector('a')?.getAttribute('href');
  const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const show = async (given: Record<string, Answer>) => {
    answers = { 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } }, '/progress/courses/C': { body: { lessons: [] } }, ...given };
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({}), settled: true }}><DashboardView locale="en" /></ModuleStatusContext>));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // happy-dom and Node time a signal with their own clocks.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(), ms);
      return limit.signal;
    });
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const [, a] = Object.entries(answers).find(([path]) => url.split('?')[0]?.endsWith(path)) ?? [];
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        if (a?.hangs) return;
        const answer = () => resolve(a ? (a.body === undefined ? new Response(null, { status: 204 }) : Response.json(a.body)) : new Response(null, { status: 404 }));
        if (a?.ms) setTimeout(answer, a.ms);
        else answer();
      });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('passes a lesson that is only live in Swedish, also after "Remind me tomorrow", and says that it is working', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('SV') } }, '/recommendations': { body: { items: [lesson('SV'), lesson('EN')] } }, '/dismiss': { ms: 300 }, 'outline.json': { body: outline('EN') } });
    await after(0);
    expect(href()).toBe('/en/courses/C/lessons/EN');
    await act(async () => card()?.querySelector('button')?.click());
    expect(card()?.querySelector('[role=status]')?.textContent).toBe(m.findingNext);
    await after(300);
    expect(text()).toContain(m.noRecommendation);
    expect(href()).toBe('/en/courses');
  });

  it('keeps practice on a topic whose recommended exercise is not in this language, when another one is', async () => {
    const given = { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise] } }, 'outline.json': { body: outline('L1') } };
    await show({ ...given, 'catalog.json': { body: catalog(true), ms: 200 } });
    expect(text()).toContain(m.findingNext);
    await after(200);
    expect(href()).toBe('/en/practice/C/T');
  });

  it('shows the next step when practice on the topic would be empty', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise] } }, 'outline.json': { body: outline('L1') } });
    await after(0);
    expect(text()).toContain(m.nextLesson('Title L1'));
  });

  it('shows the recommendation after 1 s when content hangs, with the dashboard below it at once and nothing else before it', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') }, ms: 800 }, 'outline.json': { hangs: true } });
    await after(800);
    expect(document.body.textContent).toContain(m.habitsHeading);
    await after(900);
    expect([text().includes(m.findingNext), href()]).toEqual([true, undefined]);
    await after(100);
    expect(href()).toBe('/en/courses/C/lessons/L1');
  });

  it('keeps the next step that is shown when a slow dashboard answers', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L2') }, ms: 2_000 }, 'outline.json': { body: outline('L1', 'L2') } });
    await after(1_500);
    expect(href()).toBe('/en/courses/C/lessons/L1');
    const link = card()?.querySelector('a');
    await after(3_000);
    expect(document.body.textContent).toContain(m.habitsHeading);
    expect(card()?.querySelector('a')).toBe(link);
    expect(href()).toBe('/en/courses/C/lessons/L1');
  });

  it('gives way to a slow recommendation while nothing is shown yet', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: exercise }, ms: 1_700 }, '/v1/exercises': { body: { items: [{ exerciseId: 'E1' }] } }, 'outline.json': { hangs: true } });
    await after(1_700);
    expect(href()).toBe('/en/practice/C/T');
    await after(3_000);
    expect(href()).toBe('/en/practice/C/T');
  });

  it('settles on the course list after 1 s when the next step is not found, and stays there', async () => {
    await show({ '/dashboard': { body: empty }, 'outline.json': { body: outline('L1'), ms: 1_200 } });
    await after(900);
    expect(href()).toBeUndefined();
    await after(100);
    expect(href()).toBe('/en/courses');
    await after(2_000);
    expect(href()).toBe('/en/courses');
  });

  it('links a weak topic without a free exercise only when a recommendation names one that opens', async () => {
    const weak = { '/dashboard': { body: { ...empty, weaknesses: [{ topicId: 'T', mastery: 0.2 }] } }, '/recommendations': { body: { items: [exercise] } }, '/mastery': { body: { items: [] } } };
    const link = () => document.querySelector('.qm-dash-half a')?.getAttribute('href');
    await show({ ...weak, '/v1/exercises': { body: { items: [] } } });
    await after(2_000);
    expect(document.querySelector('.qm-dash-half')?.textContent).toContain('Limits');
    expect(link()).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await show({ ...weak, '/v1/exercises': { body: { items: [{ exerciseId: 'E1' }] } } });
    await after(2_000);
    expect(link()).toBe('/en/practice/C/T');
  });
});
