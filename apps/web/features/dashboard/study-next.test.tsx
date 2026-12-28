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
  const page = (settled: boolean) => <ModuleStatusContext value={{ statuses: parseClientConfig({}), settled }}><DashboardView locale="en" owner="U" /></ModuleStatusContext>;
  /** `config`: when client.json answers. */
  const show = async (given: Record<string, Answer>, config = 0) => {
    answers = { 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } }, '/progress/courses/C': { body: { lessons: [] } }, ...given };
    await act(async () => root.render(page(config === 0)));
    if (config === 0) return;
    await after(config);
    await act(async () => root.render(page(true)));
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
    expect([...(card()?.querySelectorAll('[role=status], button') ?? [])].map((e) => e.textContent)).toEqual([m.findingNext, m.findingNext]);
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

  it('passes an earlier topic with only repeats left, and shows the topic that builds on it', async () => {
    const earlier = { ...exercise, recommendationId: 'R-A', id: 'A', topicId: 'A', reasonCode: 'EARLIER_TOPIC' };
    const topics = ['A', 'T'].map((topicId) => ({ topicId, title: topicId, hasExercises: true }));
    const given = { '/dashboard': { body: { ...empty, topRecommendation: earlier } }, '/recommendations': { body: { items: [earlier, exercise] } }, 'catalog.json': { body: { locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false, topics }] } } };
    await show({ ...given, '/v1/exercises': { body: { items: [] }, ms: 300 } });
    expect(await offers(6_000)).toEqual(['/en/practice/C/T']);
  });

  it('shows the next step when practice on the topic would be empty', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise] } }, 'outline.json': { body: outline('L1') } });
    await after(0);
    expect(text()).toContain(m.nextLesson('Title L1'));
  });

  /** Every call takes `ms`, client.json too. */
  const slowly = (ms: number, given: Record<string, Answer>) =>
    show(Object.fromEntries(Object.entries({ 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } }, '/progress/courses/C': { body: { lessons: [] } }, ...given }).map(([path, a]) => [path, { ...a, ms }])), ms);
  /** What the card offered from now on, in order. */
  const offers = async (ms: number) => {
    const seen: string[] = [];
    for (let t = 0; t < ms; t += 50) {
      await after(50);
      const at = card()?.hasAttribute('hidden') ? undefined : href();
      if (at && at !== seen.at(-1)) seen.push(at);
    }
    return seen;
  };

  describe.each([200, 500, 700, 1_000])('with every call at %d ms', (ms) => {
    it('gives a new student the first lesson of the only course', async () => {
      await slowly(ms, { '/dashboard': { body: empty }, '/recommendations': { body: { items: [] } }, 'outline.json': { body: outline('L1') } });
      expect(await offers(8_000)).toEqual(['/en/courses/C/lessons/L1']);
    });

    it('finds the lesson that opens behind an offline exercise and an offline lesson', async () => {
      const given = { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise, lesson('SV'), lesson('EN')] } } };
      await slowly(ms, { ...given, 'outline.json': { body: outline('L1', 'EN') } });
      expect(await offers(8_000)).toEqual(['/en/courses/C/lessons/EN']);
    });

    it('gives the next step when every recommendation is offline', async () => {
      const given = { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise, lesson('SV')] } } };
      await slowly(ms, { ...given, 'outline.json': { body: outline('L1') } });
      expect(await offers(8_000)).toEqual(['/en/courses/C/lessons/L1']);
    });
  });

  it.each([1_600, 2_000, 3_000])('keeps the recommendation of a dashboard that answers after %d ms', async (ms) => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L2') }, ms }, 'outline.json': { body: outline('L1', 'L2') } }, 200);
    expect(await offers(6_000)).toEqual(['/en/courses/C/lessons/L2']);
  });

  it.each<[string, Record<string, Answer>, string]>([
    ['the dashboard', { '/dashboard': { hangs: true }, 'outline.json': { body: outline('L1') } }, '/en/courses/C/lessons/L1'],
    ['the dashboard and content', { '/dashboard': { hangs: true }, 'outline.json': { hangs: true } }, '/en/courses'],
    ['the catalogue', { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, 'catalog.json': { hangs: true } }, '/en/practice/C/T'],
    ['the outline', { '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, 'outline.json': { hangs: true } }, '/en/courses/C/lessons/L1'],
    ['the progress', { '/dashboard': { body: empty }, 'outline.json': { body: outline('L1') }, '/progress/courses/C': { hangs: true } }, '/en/courses'],
  ])('has one thing to press within 6 s when %s never answers', async (_, given, expected) => {
    await show(given);
    await after(0);
    if (!given['/dashboard']?.hangs) expect(document.body.textContent).toContain(m.habitsHeading);
    expect(await offers(6_000)).toEqual([expected]);
    expect(await offers(6_000)).toEqual([expected]);
  });

  describe('the path when the progress', () => {
    const lessons = () => [...document.querySelectorAll('.qm-path ol a')].map((a) => a.textContent?.trim());
    const base = { '/dashboard': { body: empty }, 'outline.json': { body: outline('L1', 'L2') } };

    it('never answers: shows the lessons unmarked within 3 s', async () => {
      await show({ ...base, '/progress/courses/C': { hangs: true } });
      await after(3_000);
      expect(lessons()).toEqual(['Title L1', 'Title L2']);
    });

    it('never answers, with several courses: links to them within 3 s', async () => {
      const courses = ['C', 'D'].map((courseId) => ({ courseId, title: courseId }));
      await show({ ...base, 'catalog.json': { body: { locale: 'en', courses } }, '/content/v1/progress': { hangs: true } });
      await after(3_000);
      expect([...document.querySelectorAll('.qm-path-choose a')].map((a) => a.getAttribute('href'))).toEqual(['/en/courses/C', '/en/courses/D']);
    });

    it('comes late: marks the lessons then', async () => {
      await show({ ...base, '/progress/courses/C': { body: { lessons: [{ lessonId: 'L1', status: 'completed' }] }, ms: 4_000 } });
      await after(3_000);
      expect(document.querySelector('[aria-current=step]')).toBeNull();
      await after(1_500);
      expect(lessons()).toEqual(['Title L1, done', 'Start Title L2']);
    });

    it('waits for the config, so that maintenance does not load it twice', async () => {
      answers = { 'catalog.json': { body: catalog(false) }, ...base, '/progress/courses/C': { body: { lessons: [] } } };
      await act(async () => root.render(page(false)));
      await after(1_000);
      expect(lessons()).toEqual([]);
      await act(async () => root.render(page(true)));
      await after(0);
      expect(lessons()).toHaveLength(2);
    });
  });

  it('keeps the next step that is shown when a very slow dashboard answers', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L2') }, ms: 4_500 }, 'outline.json': { body: outline('L1', 'L2') } });
    await after(3_400);
    expect(card()).toBeNull();
    await after(200);
    const link = card()?.querySelector('a');
    expect(href()).toBe('/en/courses/C/lessons/L1');
    await after(4_000);
    expect(document.body.textContent).toContain(m.habitsHeading);
    expect(card()?.querySelector('a')).toBe(link);
  });

  it('links a weak topic without a free exercise only when a recommendation names one that opens', async () => {
    const weak = { '/dashboard': { body: { ...empty, weaknesses: [{ topicId: 'T', mastery: 0.2 }] } }, '/recommendations': { body: { items: [exercise] } } };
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
