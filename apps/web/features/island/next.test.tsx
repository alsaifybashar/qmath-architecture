// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { dashboardMessages } from '../dashboard/messages';
import { reopenStudy } from './focus/store';
import { islandMessages } from './messages';
import { NextCard } from './next';
import { Analytics } from './insights/analytics';
import { catalogPath, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/island' }));

/** The card stands in "Show more" of the insights, which is open here. */
function Insights() {
  const catalog = useBundle(catalogPath('en'), isCatalog);
  return <Analytics locale="en" owner="U" catalog={catalog} />;
}

const m = dashboardMessages('en');
const lesson = (id: string) => ({ recommendationId: `R-${id}`, type: 'lesson', id, courseId: 'C', reasonCode: 'NEXT_LESSON', reason: { en: `Because ${id}`, sv: 'x' } });
const exercise = { recommendationId: 'R-E1', type: 'exercise', id: 'E1', courseId: 'C', topicId: 'T', reasonCode: 'WEAK_TOPIC', reason: { en: 'Practise', sv: 'x' } };
const island = { weekStart: '2026-12-28', biome: 'autumn', xp: 45, xpPerLevel: 40, level: 2, topics: [], today: { date: '2026-12-30', xp: 12, focusMin: 0, selfReportedXp: 0 }, dailyGoal: 40 };
const empty = { progress: [], strengths: [], weaknesses: [], reviewToday: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 } };
const catalog = (hasExercises: boolean) => ({ locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false, topics: [{ topicId: 'T', title: 'Limits', hasExercises }] }] });
const outline = (...ids: string[]) => ({ courseId: 'C', title: 'C', chapters: [{ chapterId: 'K', title: 'K', lessons: ids.map((lessonId) => ({ lessonId, title: `Title ${lessonId}` })) }] });

/** An answer after `ms`, or one that never comes. A path without one is a 404. */
type Answer = { body?: unknown; status?: number; ms?: number; hangs?: true };

describe('"Study next" in the insights', () => {
  let root: Root;
  let answers: Record<string, Answer>;
  let asked: string[];
  let sent: unknown[];
  const card = () => document.querySelector('.qm-ins-next');
  const text = () => card()?.textContent ?? '';
  const href = () => card()?.querySelector('a')?.getAttribute('href');
  const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const page = (settled: boolean) => <ModuleStatusContext value={{ statuses: parseClientConfig({}), settled }}><Insights /></ModuleStatusContext>;
  /** `config`: when client.json answers. */
  const show = async (given: Record<string, Answer>, config = 0) => {
    answers = { '/gamification/v1/island': { body: island }, 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } }, '/progress/courses/C': { body: { lessons: [] } }, ...given };
    await act(async () => root.render(page(config === 0)));
    await act(async () => void ((document.querySelector('.qm-ins-more') as HTMLDetailsElement).open = true));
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
    asked = [];
    sent = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push(url);
      if (typeof init?.body === 'string') sent.push(JSON.parse(init.body));
      const [, a] = Object.entries(answers).find(([path]) => url.split('?')[0]?.endsWith(path)) ?? [];
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        if (a?.hangs) return;
        const answer = () => resolve(a ? (a.body === undefined ? new Response(null, { status: a.status ?? 204 }) : Response.json(a.body)) : new Response(null, { status: 404 }));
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

  it.each([
    ['a recommendation', lesson('L1')],
    ['the next step without one', null],
  ] as const)('has a secondary button only when asked for one, for %s', async (_, next) => {
    answers = { 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } } };
    const draw = (secondary?: boolean) =>
      act(async () => root.render(<NextCard next={next} putOffNext={async () => false} topic={undefined} lesson={undefined} fresh={false} catalog={{ state: 'ok', data: { ...catalog(false), locale: 'en' } }} locale="en" m={islandMessages('en')} {...(secondary ? { secondary } : {})} />));
    await draw();
    await after(8_000);
    const button = () => card()?.querySelector('a')?.className;
    expect(button()).toBe('qm-button');
    await draw(true);
    expect(button()).toBe('qm-button qm-button-secondary');
  });

  it('passes a lesson that is only live in Swedish', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('SV') } }, '/recommendations': { body: { items: [lesson('SV'), lesson('EN')] } }, 'outline.json': { body: outline('EN') } });
    await after(0);
    expect(href()).toBe('/en/courses/C/lessons/EN');
  });

  const later = () => card()?.querySelector('button');
  const press = () => act(async () => later()?.click());

  it('puts the recommendation off until tomorrow, says that it is working, and shows the next one that opens', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, '/recommendations': { body: { items: [lesson('L1'), lesson('SV'), lesson('L2')] } }, '/dismiss': { ms: 300 }, 'outline.json': { body: outline('L1', 'L2') } });
    await after(0);
    expect(later()?.textContent).toBe(m.later);
    await press();
    await press();
    expect(later()?.getAttribute('aria-disabled')).toBe('true');
    expect(card()?.querySelector('[role=status]')?.textContent).toBe(m.findingNext);
    await after(300);
    expect(asked.filter((url) => url.includes('/dismiss'))).toEqual(['/api/adaptive/v1/recommendations/R-L1/dismiss']);
    expect(sent).toEqual([{ snoozeDays: 1 }]);
    expect(href()).toBe('/en/courses/C/lessons/L2');
    expect(document.activeElement?.id).toBe('qm-next');
  });

  it('shows the next lesson when there is no other recommendation, also when the first was already replaced', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, '/recommendations': { body: { items: [lesson('L1')] } }, 'outline.json': { body: outline('L3', 'L1') } });
    await after(0);
    expect(href()).toBe('/en/courses/C/lessons/L1');
    await press();
    expect(href()).toBe('/en/courses/C/lessons/L3');
    expect(later()).toBeNull();
  });

  it.each([
    [503, m.laterFailed, '/en/courses/C/lessons/L1'],
    [401, m.laterSignedOut, '/en/sign-in?next=%2Fen%2Fisland'],
  ])('says so when the reminder is not saved (%d)', async (status, words, target) => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, '/dismiss': { status }, 'outline.json': { body: outline('L1') } });
    await after(0);
    await press();
    expect(text()).toContain(words);
    expect(href()).toBe(target);
  });

  it('starts fresh when another student returns in the tab', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, '/dismiss': { status: 503 }, 'outline.json': { body: outline('L1') } });
    await after(0);
    await press();
    expect(text()).toContain(m.laterFailed);
    answers['/profile/v1/me'] = { body: { userId: 'OTHER' } };
    await act(async () => void reopenStudy());
    await after(100);
    expect(href()).toBe('/en/courses/C/lessons/L1');
    expect(text()).not.toContain(m.laterFailed);
  });

  it('suggests the next lesson to a student who put the recommendation off before', async () => {
    await show({ '/dashboard': { body: { ...empty, recommendationSnoozed: true } }, 'outline.json': { body: outline('L1') } });
    await after(0);
    expect(text()).toContain(m.nextLesson('Title L1'));
    expect(href()).toBe('/en/courses/C/lessons/L1');
  });

  it('keeps practice on a topic whose recommended exercise is not in this language, when another one is', async () => {
    const given = { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, '/v1/exercises': { body: { items: [] } }, '/recommendations': { body: { items: [exercise] } }, 'outline.json': { body: outline('L1') } };
    await show({ ...given, 'catalog.json': { body: catalog(true), ms: 200 } });
    expect(text()).toContain(m.findingNext);
    await after(200);
    expect(href()).toBe('/en/practice/C/T');
  });

  it.each([
    ['the lesson', { body: { lessons: [{ lessonId: 'L1', courseId: 'C', title: 'L1', premium: false, topics: ['Limits'], headings: [] }] } }, '/en/courses/C/lessons/L1'],
    ['practice when no lesson is found', undefined, '/en/practice/C/T'],
  ])('opens %s when the student should read the lesson again first', async (_, search, target) => {
    const again = { ...exercise, reasonCode: 'LESSON_FIRST' };
    await show({
      '/dashboard': { body: { ...empty, topRecommendation: again } },
      '/recommendations': { body: { items: [again] } },
      '/v1/exercises': { body: { items: [{ exerciseId: 'E1' }] } },
      'catalog.json': { body: catalog(true) },
      ...(search && { 'search.json': search }),
    });
    await after(0);
    expect(href()).toBe(target);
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
      const at = href();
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
    ['the catalogue', { '/dashboard': { body: { ...empty, topRecommendation: exercise } }, 'catalog.json': { hangs: true } }, '/en/courses'],
    ['the outline', { '/dashboard': { body: { ...empty, topRecommendation: lesson('L1') } }, 'outline.json': { hangs: true } }, '/en/courses/C/lessons/L1'],
    ['the progress', { '/dashboard': { body: empty }, 'outline.json': { body: outline('L1') }, '/progress/courses/C': { hangs: true } }, '/en/courses'],
  ])('has one thing to press within 6 s when %s never answers', async (_, given, expected) => {
    await show(given);
    await after(0);
    expect(await offers(6_000)).toEqual([expected]);
    expect(await offers(6_000)).toEqual([expected]);
  });

  it('keeps the next step that is shown when a very slow dashboard answers', async () => {
    await show({ '/dashboard': { body: { ...empty, topRecommendation: lesson('L2') }, ms: 4_500 }, 'outline.json': { body: outline('L1', 'L2') } });
    await after(3_400);
    expect(href()).toBeUndefined();
    await after(200);
    const link = card()?.querySelector('a');
    expect(href()).toBe('/en/courses/C/lessons/L1');
    await after(4_000);
    expect(card()?.querySelector('a')).toBe(link);
  });
});
