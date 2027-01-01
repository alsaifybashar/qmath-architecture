// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathMessages } from '../../../components/path/messages';
import { parseClientConfig } from '../../../components/shell/client-config';
import { ModuleStatusContext } from '../../../components/shell/module-status';
import { LOCALES, type Locale } from '../../../i18n/config';
import { reopenStudy } from '../../island/focus/store';
import type { Catalog, Loaded } from '../../lessons/bundles';
import { dashboardMessages } from '../messages';
import { ActiveCourses } from './active-courses';
import { activeMessages, dayText } from './messages';

/** A body, or a status that is not OK; `ms`: it comes later; `hangs`: it never comes. */
type Answer = { body?: unknown; status?: number; ms?: number; hangs?: true };

const IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const NOW = '2026-12-30T12:00:00Z';
const topics = (id: string) => [1, 2, 3].map((n) => ({ topicId: `${id}t${n}`, title: `Topic ${n}`, hasExercises: true }));
const catalogOf = (ids: readonly string[]): Loaded<Catalog> => ({ state: 'ok', data: { locale: 'en', courses: ids.map((courseId) => ({ courseId, title: `Course ${courseId}`, premium: false, topics: topics(courseId) })) } as never });
const lesson = (id: string, premium = false) => ({ lessonId: id, title: `Lesson ${id}`, ...(premium ? { premium, bundlePath: `/content/v1/premium/${id}.json` } : {}) });
const outline = (id: string, premium = false) => ({ courseId: id, title: `Course ${id}`, chapters: [{ chapterId: 'K', title: `Chapter ${id}`, lessons: [lesson(`${id}1`), lesson(`${id}2`, premium), lesson(`${id}3`)] }] });
const done = (...ids: string[]): Answer => ({ body: { lessons: ids.map((lessonId) => ({ lessonId, status: 'completed' })) } });
const started = (ids: readonly string[], completed = 1): Answer => ({ body: { items: ids.map((courseId) => ({ courseId, lessonsCompleted: completed, lessonsTotal: 3, lastActivityAt: NOW })) } });

describe('ActiveCourses', () => {
  let root: Root;
  let answers: Record<string, Answer>;
  let asked: string[];
  let signedOut: ReturnType<typeof vi.fn<() => void>>;

  const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const show = async (given: Record<string, Answer>, { catalog = catalogOf(IDS), locale = 'en' as Locale, modules = {}, settled = true } = {}) => {
    answers = { ...answers, ...given };
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled }}>
          <ActiveCourses locale={locale} catalog={catalog} owner="U" onSignedOut={signedOut} />
        </ModuleStatusContext>,
      ),
    );
    await after(0);
  };
  const cards = () => [...document.querySelectorAll('.qm-active-list > li')];
  const card = (n: number) => cards()[n] as Element;
  const titles = () => cards().map((c) => c.querySelector('h2')?.textContent);
  const buttons = () => [...document.querySelectorAll('a.qm-button')];
  const filled = () => buttons().filter((b) => !b.classList.contains('qm-button-secondary')).map((b) => b.getAttribute('href'));
  const action = (n: number) => [card(n).querySelector('a.qm-button')?.textContent, card(n).querySelector('a.qm-button')?.getAttribute('href')];
  const strong = (n: number) => card(n).querySelector('[data-wait]');
  const status = () => document.querySelector('.qm-active > [role=status]')?.textContent;
  const toggle = (n: number, open: boolean) =>
    act(async () => {
      const details = card(n).querySelector('details') as HTMLDetailsElement;
      details.open = open;
      details.dispatchEvent(new Event('toggle'));
    });

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // happy-dom and Node time a signal with their own clocks.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(), ms);
      return limit.signal;
    });
    asked = [];
    signedOut = vi.fn<() => void>();
    answers = { '/content/v1/progress': started([]), '/adaptive/v1/mastery': { body: { items: [{ topicId: 'At1', mastery: 0.7 }, { topicId: 'At2', mastery: 0.69 }, { topicId: 'Bt1', mastery: 0.9 }, { topicId: 'gone', mastery: 1 }] } } };
    for (const id of IDS) Object.assign(answers, { [`/courses/${id}/outline.json`]: { body: outline(id) }, [`/progress/courses/${id}`]: done(`${id}1`) });
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push(url);
      const a = Object.entries(answers).find(([path]) => url.endsWith(path))?.[1] ?? { status: 404 };
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        if (a.hangs) return;
        const answer = () => resolve(a.status ? new Response(null, { status: a.status }) : Response.json(a.body));
        if (a.ms) setTimeout(answer, a.ms);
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

  it.each(LOCALES)('lets the student choose when no course is started (%s)', async (locale) => {
    await show({}, { locale });
    expect(document.querySelector('h2')?.textContent).toBe(pathMessages(locale).choose);
    expect(buttons().map((b) => b.getAttribute('href'))).toEqual(IDS.map((id) => `/${locale}/courses/${id}`));
    expect(filled()).toEqual([]);
  });

  it('shows one active course with its path open beside it', async () => {
    await show({ '/content/v1/progress': started(['B']) });
    expect(titles()).toEqual(['Course B']);
    expect(card(0).getAttribute('data-wide')).toBe('true');
    expect(document.querySelector('details')).toBeNull();
    expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/B/lessons/B2');
    expect(filled()).toEqual(['/en/courses/B/lessons/B2']);
    // The course and how much is done stand there once.
    for (const once of ['Course B', '1 of 3 lessons']) expect(card(0).textContent?.split(once)).toHaveLength(2);
    expect(card(0).querySelector('.qm-active-next')?.textContent).toBe('Next lesson · studied todayLesson B2');
  });

  it.each([['B'], ['B', 'A']])('says with the button which lesson of which course it opens (%j)', async (...ids) => {
    await show({ '/content/v1/progress': started(ids) });
    const described = document.querySelector('.qm-active-main .qm-button')?.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual(['Course B', 'Lesson B2']);
  });

  it('says in the card of the only course that its lessons load, and then that they failed', async () => {
    await show({ '/content/v1/progress': started(['A']), '/courses/A/outline.json': { hangs: true } });
    await after(2_500);
    const next = () => card(0).querySelector('.qm-active-next > span')?.textContent;
    expect(next()).toBe(pathMessages('en').loading);
    await after(10_000);
    expect(next()).toBe(pathMessages('en').failed);
    expect(action(0)).toEqual(['Open the course', '/en/courses/A']);
  });

  it.each([1, 3])('says in words how many topics are mastered (%i)', (total) => {
    const [topic, amne] = total === 1 ? ['topic', 'ämne'] : ['topics', 'ämnen'];
    expect(LOCALES.map((l) => activeMessages(l).strong(0, total))).toEqual([`0 of ${total} ${topic} mastered – yet`, `Du behärskar 0 av ${total} ${amne} – ännu`]);
    expect(LOCALES.map((l) => activeMessages(l).strong(1, total))).toEqual([`You’ve mastered 1 of ${total} ${topic}`, `Du behärskar 1 av ${total} ${amne}`]);
  });

  it.each(LOCALES)('shows two with the progress, the next lesson, the day and the strong topics (%s)', async (locale) => {
    const m = activeMessages(locale);
    await show({ '/content/v1/progress': started(['B', 'A']) }, { locale });
    expect(titles()).toEqual(['Course B', 'Course A']);
    const bar = card(0).querySelector('progress') as HTMLProgressElement;
    expect([bar.value, bar.max, bar.closest('label')?.textContent]).toEqual([1, 3, m.lessons(1, 3)]);
    expect(card(0).querySelector('.qm-active-next')?.textContent).toBe(`${m.next} · ${m.studied(m.today)}Lesson B2`);
    expect([strong(0)?.textContent, strong(0)?.getAttribute('data-wait')]).toEqual([m.strong(1, 3), 'false']);
    expect(strong(1)?.textContent).toBe(m.strong(1, 3));
    expect(action(0)).toEqual([m.continue, `/${locale}/courses/B/lessons/B2`]);
    expect(filled()).toEqual([`/${locale}/courses/B/lessons/B2`]);
    expect(asked.filter((url) => url.endsWith('/adaptive/v1/mastery'))).toHaveLength(1);
  });

  it('shows four without a link to others', async () => {
    await show({ '/content/v1/progress': started(['D', 'C', 'B', 'A']) });
    expect(titles()).toEqual(['Course D', 'Course C', 'Course B', 'Course A']);
    expect(filled()).toHaveLength(1);
    expect(document.querySelector('.qm-active-link')).toBeNull();
  });

  it('shows four of six, and a link with the number of the others', async () => {
    await show({ '/content/v1/progress': started(['F', 'E', 'D', 'C', 'B', 'A']) });
    expect(titles()).toEqual(['Course F', 'Course E', 'Course D', 'Course C']);
    const link = document.querySelector('.qm-active-link');
    expect([link?.textContent, link?.getAttribute('href')]).toEqual([activeMessages('en').more(2), '/en/courses']);
    expect(filled()).toHaveLength(1);
    expect(asked.some((url) => url.includes('/courses/B'))).toBe(false);
  });

  it('opens one path at a time', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']) });
    expect(document.querySelector('.qm-path')).toBeNull();
    await toggle(0, true);
    await toggle(1, true);
    expect(document.querySelectorAll('#qm-path')).toHaveLength(1);
    expect(card(1).querySelector('.qm-path h2')?.textContent).toBe('Chapter B');
    expect(card(0).querySelector('details')?.open).toBe(false);
    await toggle(0, false);
    expect(card(1).querySelector('.qm-path')).not.toBeNull();
    await toggle(1, false);
    expect(document.querySelector('.qm-path')).toBeNull();
  });

  it('leaves out a finished course, also one that only its lessons show as finished, and takes the next one', async () => {
    const list = started(['A', 'B', 'C', 'D', 'E', 'F']);
    Object.assign((list.body as { items: object[] }).items[0] ?? {}, { lessonsCompleted: 3 });
    await show({ '/content/v1/progress': list, '/progress/courses/B': done('B1', 'B2', 'B3') });
    expect(titles()).toEqual(['Course C', 'Course D', 'Course E', 'Course F']);
    expect(document.querySelector('.qm-active-link')).toBeNull();
  });

  it('leads to the exams when every course is finished, and to the courses when others are left', async () => {
    await show({ '/content/v1/progress': started(['B', 'A'], 3) }, { catalog: catalogOf(['A', 'B']) });
    expect(document.querySelector('h2')?.textContent).toBe('Course B');
    expect(document.body.textContent).toContain(dashboardMessages('en').allDone);
    expect(filled()).toEqual(['/en/exams']);
    await show({}, { catalog: catalogOf(['A', 'B', 'C']) });
    expect(filled()).toEqual(['/en/courses']);
    expect(document.body.textContent).toContain(activeMessages('en').finished);
  });

  it('starts the only course of the catalogue, also without the list of started ones', async () => {
    const catalog = catalogOf(['A']);
    await show({ '/progress/courses/A': done() }, { catalog });
    expect(action(0)).toEqual(['Start', '/en/courses/A/lessons/A1']);
    await act(async () => root.render(null));
    await show({ '/content/v1/progress': { status: 404 }, '/progress/courses/A': done('A1') }, { catalog });
    expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
  });

  it('says so without any course, and links to them when the catalogue fails', async () => {
    await show({}, { catalog: catalogOf([]) });
    expect(document.querySelector('h2')?.textContent).toBe(pathMessages('en').noCourses);
    expect(buttons()).toEqual([]);
    await show({}, { catalog: { state: 'error' } });
    expect(status()).toBe(pathMessages('en').failed);
    expect(buttons().map((b) => b.getAttribute('href'))).toEqual(['/en/courses']);
  });

  it.each([
    ['one that opens', { body: { lessonId: 'A2', title: 'x', body: '' } }, 'Continue', '/en/courses/A/lessons/A2'],
    ['one that is locked, by the next free one', { status: 403 }, 'Continue', '/en/courses/A/lessons/A3'],
    ['one that could not be checked, by the course', { status: 500 }, 'Open the course', '/en/courses/A'],
  ])('handles a premium next lesson: %s', async (_, premium, label, href) => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { body: outline('A', true) }, '/premium/A2.json': premium, '/content/v1/access': { body: {} } });
    expect(action(0)).toEqual([label, href]);
    expect(filled()).toEqual([href]);
  });

  it('keeps the card of a course that fails, with a link to it, and shows the others', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { status: 500 } });
    expect(titles()).toEqual(['Course A', 'Course B']);
    expect(card(0).textContent).toContain(pathMessages('en').failed);
    expect(card(0).textContent).toContain('1 of 3 lessons');
    expect(card(0).querySelector('details')).toBeNull();
    expect(action(0)).toEqual(['Open the course', '/en/courses/A']);
    expect(action(1)).toEqual(['Continue', '/en/courses/B/lessons/B2']);
  });

  it('does not wait for a course that hangs, and gives it up in the end', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { hangs: true } });
    await after(2_500);
    expect(card(0).textContent).toContain(pathMessages('en').loading);
    expect(action(1)).toEqual(['Continue', '/en/courses/B/lessons/B2']);
    await after(10_000);
    expect(card(0).textContent).toContain(pathMessages('en').failed);
  });

  it('shows a course whose done lessons fail, with the counts and the lessons unmarked', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/progress/courses/A': { status: 404 } });
    expect(card(0).textContent).toContain('1 of 3 lessons');
    expect(card(0).textContent).toContain(activeMessages('en').noProgress);
    expect(status()).toBe(pathMessages('en').progressDown);
    expect(action(0)).toEqual(['Open the course', '/en/courses/A']);
  });

  describe('does not hold back what is known', () => {
    const late = (answer: Answer, ms = 3_000) => ({ ...answer, ms });
    const two = { '/content/v1/progress': started(['A', 'B']) };

    it('when the done lessons of another course never come', async () => {
      await show({ ...two, '/progress/courses/A': { hangs: true }, '/progress/courses/B': late(done('B1')) });
      await after(2_500);
      expect(action(1)[0]).toBe('Open the course');
      await after(500);
      expect(action(1)).toEqual(['Continue', '/en/courses/B/lessons/B2']);
      expect(action(0)).toEqual(['Open the course', '/en/courses/A']);
    });

    it('when the list comes late and the done lessons of one course never', async () => {
      await show({ '/content/v1/progress': late(started(['A', 'B'])), '/progress/courses/A': { hangs: true } });
      await after(3_000);
      await after(2_500);
      expect(titles()).toEqual(['Course A', 'Course B']);
      expect(action(1)).toEqual(['Continue', '/en/courses/B/lessons/B2']);
    });

    it('when the list never comes for the only course', async () => {
      await show({ '/content/v1/progress': { hangs: true }, '/progress/courses/A': late(done('A1')) }, { catalog: catalogOf(['A']) });
      await after(3_000);
      expect(document.querySelector('[aria-current=step]')?.getAttribute('href')).toBe('/en/courses/A/lessons/A2');
    });

    it('when the student is signed out, and does not wait for the limit to say so', async () => {
      await show({ ...two, '/progress/courses/A': { status: 401 }, '/progress/courses/B': { hangs: true } });
      expect(signedOut).toHaveBeenCalled();
    });

    it.each([3_000, 4_000])('when the student is signed out after %i ms and another course hangs', async (ms) => {
      await show({ ...two, '/progress/courses/A': { status: 401, ms }, '/progress/courses/B': { hangs: true } });
      await after(ms - 1);
      expect(signedOut).not.toHaveBeenCalled();
      await after(1);
      expect(signedOut).toHaveBeenCalled();
      expect(cards()).toHaveLength(0);
    });
  });

  it('shows what comes after it counted as failed', async () => {
    await show({ '/content/v1/progress': { ...started(['A', 'B']), ms: 11_000 } });
    await after(10_500);
    expect(buttons()).toHaveLength(IDS.length);
    await after(500);
    expect(titles()).toEqual(['Course A', 'Course B']);
  });

  it('takes in an outline that had failed by then', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { body: outline('A'), ms: 11_000 } });
    await after(10_500);
    expect(card(0).textContent).toContain(pathMessages('en').failed);
    await after(500);
    expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
  });

  it('gives an outline its own time after a slow list', async () => {
    await show({ '/content/v1/progress': { ...started(['A', 'B']), ms: 2_400 }, '/courses/A/outline.json': { body: outline('A'), ms: 1_000 } });
    await after(2_400);
    await after(900);
    expect(status()).toBe(pathMessages('en').loading);
    expect(cards()).toHaveLength(0);
    await after(100);
    expect(action(0)[0]).toBe('Continue');
  });

  it('gives the done lessons their own time after a list that came too late', async () => {
    await show({ '/content/v1/progress': { ...started(['A', 'B']), ms: 3_000 }, '/progress/courses/A': { ...done('A1'), ms: 1_000 } });
    await after(3_000);
    await after(900);
    expect(cards()).toHaveLength(0);
    await after(100);
    expect(action(0)[0]).toBe('Continue');
  });

  it('keeps the place of the list of lessons while it loads', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { hangs: true } });
    await after(2_500);
    expect(cards().map((c) => c.querySelectorAll('.qm-active-fold, details').length)).toEqual([1, 1]);
  });

  describe('with a lesson that waits to be saved', () => {
    beforeEach(() => {
      localStorage.setItem('qm:progress', JSON.stringify([{ userId: 'U', lessonId: 'A2', timeSpentSec: 60, at: Date.now() }]));
      for (const id of ['A', 'B']) Object.assign(answers[`/progress/courses/${id}`] ?? {}, { ms: 100 });
    });
    afterEach(() => localStorage.clear());

    it('shows the courses while nobody says who the student is', async () => {
      await show({ '/content/v1/progress': { ...started(['A', 'B']), ms: 100 }, '/profile/v1/me': { hangs: true } });
      await after(1_000);
      await after(200);
      expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
    });

    it('reads the progress again after a slow save, and an older answer does not win', async () => {
      // The check of the premium lesson A2 holds back the first answer until after the one that follows the save.
      await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { body: outline('A', true) }, '/premium/A2.json': { hangs: true }, '/profile/v1/me': { body: { userId: 'U' } }, '/progress/lessons/A2': { body: {}, ms: 2_000 } });
      await after(1_500);
      expect(cards()).toHaveLength(0);
      answers['/progress/courses/A'] = done('A1', 'A2');
      await after(600);
      expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A3']);
      await after(2_000);
      expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A3']);
    });

    it('keeps the progress it has when the read after a slow save fails', async () => {
      await show({ '/content/v1/progress': started(['A', 'B']), '/profile/v1/me': { body: { userId: 'U' } }, '/progress/lessons/A2': { body: {}, ms: 2_000 } });
      await after(1_500);
      expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
      for (const path of ['/content/v1/progress', '/progress/courses/A', '/progress/courses/B']) answers[path] = { status: 404 };
      const before = asked.length;
      await after(3_000);
      expect(asked.slice(before).filter((url) => url.endsWith('/progress/courses/A'))).toHaveLength(1);
      expect(titles()).toEqual(['Course A', 'Course B']);
      expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
      expect(card(0).querySelector('progress')?.value).toBe(1);
    });
  });

  it('does not count a premium lesson as locked while it is not known, and offers it when it is', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/courses/A/outline.json': { body: outline('A', true) }, '/premium/A2.json': { body: { lessonId: 'A2', title: 'x', body: '' }, ms: 4_000 } });
    await after(2_500);
    expect(action(0)).toEqual(['Open the course', '/en/courses/A']);
    await after(1_500);
    expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
  });

  it('sends a lesson that waits to be saved once for all courses', async () => {
    localStorage.setItem('qm:progress', JSON.stringify([{ userId: 'U', lessonId: 'A1', timeSpentSec: 60, at: Date.now() }]));
    await show({ '/content/v1/progress': started(['A', 'B', 'C', 'D']), '/profile/v1/me': { body: { userId: 'U' } }, '/progress/lessons/A1': { status: 503 } });
    await after(2_500);
    localStorage.clear();
    expect(cards()).toHaveLength(4);
    for (const path of ['/progress/lessons/A1', '/profile/v1/me']) expect(asked.filter((url) => url.endsWith(path))).toHaveLength(1);
  });

  it('lets the student choose when the progress never comes', async () => {
    await show({ '/content/v1/progress': { hangs: true } });
    expect(status()).toBe(pathMessages('en').loading);
    await after(2_500);
    expect(buttons()).toHaveLength(IDS.length);
  });

  it('shows the cards when the progress comes late, but not under the focus, and asks once', async () => {
    await show({ '/content/v1/progress': { ...started(['A', 'B']), ms: 4_000 } });
    await after(2_500);
    const link = document.querySelector<HTMLElement>('a');
    link?.focus();
    await after(3_000);
    expect(document.activeElement).toBe(link);
    expect(cards()).toHaveLength(0);
    await act(async () => link?.blur());
    await after(0);
    expect(titles()).toEqual(['Course A', 'Course B']);
    for (const path of ['/content/v1/progress', '/courses/A/outline.json', '/progress/courses/A']) expect(asked.filter((url) => url.endsWith(path))).toHaveLength(1);
  });

  it.each(['/content/v1/progress', '/progress/courses/A'])('tells the caller that the student is signed out (%s)', async (path) => {
    await show({ '/content/v1/progress': started(['A', 'B']), [path]: { status: 401 } });
    expect(signedOut).toHaveBeenCalled();
    expect(document.querySelector('.qm-active')).toBeNull();
  });

  it('keeps the place of the strong topics until adaptive answers, and when it fails', async () => {
    await show({ '/content/v1/progress': started(['A', 'B']), '/adaptive/v1/mastery': { status: 503, ms: 1_000 } });
    expect(strong(0)?.getAttribute('data-wait')).toBe('true');
    await after(1_000);
    expect(strong(0)?.getAttribute('data-wait')).toBe('true');
    expect(action(0)).toEqual(['Continue', '/en/courses/A/lessons/A2']);
  });

  it('has no line for the strong topics when adaptive is switched off', async () => {
    await show({ '/content/v1/progress': started(['A']) }, { modules: { adaptive: { enabled: false } } });
    expect(titles()).toEqual(['Course A']);
    expect(strong(0)).toBeNull();
    expect(asked.some((url) => url.includes('/adaptive/'))).toBe(false);
  });

  it('waits for the config, but not long', async () => {
    await show({ '/content/v1/progress': started(['A']) }, { settled: false });
    expect(asked).toEqual([]);
    await after(1_000);
    expect(titles()).toEqual(['Course A']);
  });

  it('shows another student in the same tab only their own courses, also under the focus', async () => {
    await show({ '/content/v1/progress': started(['A']), '/profile/v1/me': { body: { userId: 'U' } } });
    document.querySelector<HTMLElement>('a')?.focus();
    await act(async () => void (await reopenStudy()));
    expect(titles()).toEqual(['Course A']);
    expect(asked.filter((url) => url.endsWith('/content/v1/progress'))).toHaveLength(1);
    Object.assign(answers, { '/profile/v1/me': { body: { userId: 'OTHER' } }, '/content/v1/progress': { ...started(['B']), ms: 500 } });
    await act(async () => void (await reopenStudy()));
    expect(titles()).toEqual([]);
    await after(500);
    expect(titles()).toEqual(['Course B']);
  });
});

describe('dayText', () => {
  it('has words for today and yesterday in Swedish time, and a date before them', () => {
    const now = Date.parse('2026-12-30T22:30:00Z');
    expect(dayText('2026-12-29T23:30:00Z', 'en', now)).toBe('today');
    expect(dayText('2026-12-29T22:30:00Z', 'sv', now)).toBe('i går');
    expect(dayText('2026-12-28T12:00:00Z', 'en', now)).toBe('Dec 28, 2026');
  });
});
