import { questionBlocks, renderMarkdown } from '@qmath/render';
import { Window } from 'happy-dom';
import { act, lazy, Suspense, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type Locale } from '../../i18n/config';
import type { Outline } from './bundles';
import { lessonMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L1' }));
vi.mock('next/dynamic', () => ({
  default: (load: () => Promise<ComponentType>) => {
    const Lazy = lazy(async () => ({ default: await load() }));
    return (props: object) => (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  },
}));
const { LessonView } = await import('./views');
// The page loads these later; reading them here keeps that time out of the tests.
await Promise.all([import('../exercises/views'), import('./lesson-done')]);
const realTimeout = setTimeout;

const path = (n: number, locale: Locale = 'en') => `/content/v1/${locale}/courses/C/h/L${n}.json`;
const ask = (n: number) => `Intro\n\n:::question Question ${n}?\nAnswer ${n}\n:::`;
const PLAIN = 'No question here.';
type Reply = string | (() => Promise<Response>);

let window: Window;
let root: Root;
let requests: string[];
/** Where the page is: the top of every element, in a window 800 px high. */
let top: number;
/** What the page watches the end of the lesson with; the browser calls it at first and when the end comes into view or leaves it. */
let watching: Set<() => void>;
const moveTo = (at: number) =>
  act(async () => {
    top = at;
    for (const callback of [...watching]) callback();
  });

const text = () => window.document.body.textContent;
const section = () => window.document.querySelector('.qm-earlier');
const asked = () => [...(section()?.querySelectorAll('.qm-question-text') ?? [])].map((q) => q.textContent);
/** The lesson files read, without the lesson itself. */
const read = (current: number) => requests.filter((r) => /\/L\d+\.json$/.test(r) && r !== path(current)).map((r) => Number(/L(\d+)/.exec(r)?.[1]));
const settle = () => act(async () => void (await new Promise((done) => realTimeout(done, 10))));
/** Waits as long as a busy computer needs. */
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await settle();
      check();
    },
    { timeout: 20_000 },
  );
const untilAsked = (...questions: string[]) => until(() => expect(asked()).toEqual(questions));

/** Opens lesson `current` of a course whose lessons have these texts, L1 first. Every API is down unless `progress` answers. */
async function open(bodies: Reply[], current: number, { locale = 'en' as Locale, change = {} as Record<number, object>, progress = (): Promise<Response> => Promise.reject(new TypeError('offline')) } = {}) {
  const lessons = bodies.map((_, i) => ({ lessonId: `L${i + 1}`, title: `Lesson ${i + 1}`, premium: false, bundlePath: path(i + 1, locale), ...change[i + 1] }));
  const outline: Outline = { courseId: 'C', title: 'Calculus', chapters: [{ chapterId: 'K1', title: 'One', lessons: lessons.slice(0, 2) }, { chapterId: 'K2', title: 'Two', lessons: lessons.slice(2) }] };
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    if (url.endsWith('outline.json')) return Response.json(outline);
    if (url.includes('/progress/courses/')) return progress();
    const n = Number(/^\/content\/.*\/L(\d+)\.json$/.exec(url)?.[1]);
    const body = bodies[n - 1];
    if (body === undefined) throw new TypeError('offline');
    return typeof body === 'string' ? Response.json({ lessonId: `L${n}`, version: 1, title: `Lesson ${n}`, body }) : body();
  });
  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => root.render(<LessonView locale={locale} courseId="C" lessonId={`L${current}`} />));
  await until(() => expect(window.document.querySelector('.qm-lesson-body')).not.toBeNull());
}

beforeEach(() => {
  // A request that failed is sent again after 2 and 4 s: on a slow computer that would be in a later test. `vi.waitFor` moves this clock.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  window = new Window({ url: 'https://app.example/en/courses/C/lessons/L1', width: 320, height: 800 });
  requests = [];
  top = 2000;
  watching = new Set();
  class Observer {
    constructor(private readonly callback: () => void) {}
    observe() {
      watching.add(this.callback);
      queueMicrotask(this.callback);
    }
    disconnect() {
      watching.delete(this.callback);
    }
  }
  Object.assign(window, { IntersectionObserver: Observer });
  window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, top, 100, 0);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await window.happyDOM.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('questions from the lessons before this one', { timeout: 30_000 }, () => {
  it.each(LOCALES)('asks one from each of the three nearest, closed, with a link to its lesson and every API down (%s)', async (locale) => {
    await open([1, 2, 3, 4, 5].map(ask), 5, { locale });
    const m = lessonMessages(locale);
    await untilAsked('Question 4?', 'Question 3?', 'Question 2?');
    expect(section()?.querySelector('h2')?.textContent).toBe(m.earlier);
    expect(section()?.textContent).toContain(m.earlierNote);
    expect([...(section()?.querySelectorAll('details') ?? [])].map((d) => d.open)).toEqual([false, false, false]);
    expect([...(section()?.querySelectorAll('a') ?? [])].map((a) => [a.getAttribute('href'), a.textContent])).toEqual([4, 3, 2].map((n) => [`/${locale}/courses/C/lessons/L${n}`, m.fromLesson(`Lesson ${n}`)]));
    // Below the exercises and above "Mark as done" and "Next".
    expect(section()?.nextElementSibling?.className).toBe('qm-lesson-end');
    expect(section()?.previousElementSibling?.className).not.toBe('qm-lesson-body');
    expect(section()?.closest('[role=status], [aria-live]')).toBeNull();
    expect(window.document.activeElement).toBe(window.document.body);
  });

  it('reads no more files than needed, one after the other and after the lesson itself is shown', async () => {
    let running = 0;
    const slow = (n: number) => async () => {
      expect(running).toBe(0);
      expect(window.document.querySelector('.qm-lesson-body')?.textContent).toContain('Intro');
      running += 1;
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;
      return Response.json({ lessonId: `L${n}`, title: 'x', body: ask(n) });
    };
    await open([slow(1), slow(2), slow(3), slow(4), ask(5)], 5);
    await until(() => expect(asked()).toHaveLength(3));
    expect(read(5)).toEqual([4, 3, 2]);
  });

  it('shows nothing in the first lesson, and one question in the second', async () => {
    await open([ask(1), ask(2)], 1);
    await settle();
    expect([section(), read(1)]).toEqual([null, []]);
    await act(async () => root.unmount());
    await open([ask(1), ask(2)], 2);
    await untilAsked('Question 1?');
  });

  it('goes past a lesson without questions, and stops after five lessons', async () => {
    await open([ask(1), PLAIN, ask(3), PLAIN, ask(5), PLAIN, ask(7)], 7);
    await untilAsked('Question 5?', 'Question 3?');
    expect(read(7)).toEqual([6, 5, 4, 3, 2]);
  });

  it('leaves the section out when six lessons have none', async () => {
    await open([...Array<string>(6).fill(PLAIN), ask(7)], 7);
    await until(() => expect(read(7)).toEqual([6, 5, 4, 3, 2]));
    await settle();
    expect([section(), read(7)]).toEqual([null, [6, 5, 4, 3, 2]]);
  });

  it('never asks for a premium lesson, or for one without a file', async () => {
    await open([ask(1), ask(2), ask(3), ask(4)], 4, { change: { 3: { premium: true, bundlePath: '/content/v1/premium/en/courses/C/h/L3.json' }, 2: { bundlePath: undefined } } });
    await untilAsked('Question 1?');
    expect(read(4)).toEqual([1]);
    expect(requests.filter((r) => r.includes('premium') || r.includes('access'))).toEqual([]);
  });

  it.each<[string, () => Promise<Response>]>([
    ['is missing', async () => new Response('{}', { status: 404 })],
    ['is broken', async () => new Response('<html>')],
    ['has an old shape', async () => Response.json({ lessonId: 'L2', title: 'x', html: '' })],
    ['cannot be reached', async () => Promise.reject(new TypeError('offline'))],
  ])('goes past a file that %s, without a message', async (_name, reply) => {
    await open([ask(1), reply, ask(3)], 3);
    await untilAsked('Question 1?');
    expect(text()).not.toContain(lessonMessages('en').loadFailed);
  });

  it('waits for nothing when a file never answers, and goes past it after a while', async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    const never = () => new Promise<Response>((_done, fail) => timeout.signal.addEventListener('abort', () => fail(timeout.signal.reason)));
    await open([ask(1), never, ask(3), PLAIN], 3, { progress: async () => Response.json({ courseId: 'C', lessons: [] }) });
    await until(() => expect(read(3)).toEqual([2]));
    await until(() => expect(text()).toContain('Mark as done'));
    expect(text()).toContain('Next: Lesson 4');
    expect(section()).toBeNull();
    timeout.abort();
    await untilAsked('Question 1?');
  });

  it.each([
    ['in view', 700],
    ['above the window', -50],
  ])('waits while the end of the lesson is %s, and comes once it is below the window', async (_name, at) => {
    let answer: (r: Response) => void = () => undefined;
    await open([() => new Promise<Response>((done) => (answer = done)), ask(2)], 2);
    await until(() => expect(read(2)).toEqual([1]));
    top = at;
    answer(Response.json({ lessonId: 'L1', title: 'x', body: ask(1) }));
    await until(() => expect(watching.size).toBe(1));
    await moveTo(at);
    expect(section()).toBeNull();
    // The exercises arrive and push the end down.
    await moveTo(1500);
    expect(asked()).toEqual(['Question 1?']);
    expect(watching.size).toBe(0);
    await moveTo(at);
    expect(asked()).toEqual(['Question 1?']);
  });

  it('is never added when the end of the lesson stays in view, and stops watching when the student leaves', async () => {
    top = 700;
    await open([ask(1), ask(2)], 2);
    await until(() => expect(watching.size).toBe(1));
    await moveTo(600);
    expect(section()).toBeNull();
    await act(async () => root.render(null));
    expect(watching.size).toBe(0);
  });

  it('sends a link to a heading to the lesson of the question', async () => {
    await open([':::question Why `<a href="#x">`?\n[proof](#h-Proof) [all](/en/courses)\n:::', PLAIN], 2);
    await until(() => expect(section()).not.toBeNull());
    expect([...(section()?.querySelectorAll('details a') ?? [])].map((a) => a.getAttribute('href'))).toEqual(['/en/courses/C/lessons/L1#h-Proof', '/en/courses']);
    expect(asked()).toEqual(['Why <a href="#x">?']);
  });

  it('keeps the question, its open answer and the focus when progress arrives', async () => {
    let answer: (r: Response) => void = () => undefined;
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    await open([`${ask(1)}\n\n${ask(2)}`, ask(3)], 2, { progress: () => new Promise((done) => (answer = done)) });
    await untilAsked('Question 2?');
    await until(() => expect(requests.filter((r) => r.includes('/progress/courses/'))).toHaveLength(1));
    const details = section()?.querySelector('details');
    details?.setAttribute('open', '');
    details?.querySelector('summary')?.focus();
    const focus = window.document.activeElement;
    random.mockReturnValue(0);
    answer(Response.json({ courseId: 'C', lessons: [{ lessonId: 'L1', status: 'completed' }] }));
    await until(() => expect(text()).toContain('1 of 2 lessons done'));
    expect(asked()).toEqual(['Question 2?']);
    expect(section()?.querySelector('details')).toBe(details);
    expect(details?.hasAttribute('open')).toBe(true);
    expect(window.document.activeElement).toBe(focus);
    expect(read(2)).toEqual([1]);
  });

  it('shows a question in a list with tabs and spaces mixed as its lesson does', async () => {
    const markdown = '- a\n\n  :::question Why?\n  - x\n    1. y\n    \t- z\n  :::';
    await open([markdown, PLAIN], 2);
    await untilAsked('Why?');
    const shown = window.document.createElement('div');
    shown.innerHTML = questionBlocks(markdown)[0]?.html ?? '';
    expect(renderMarkdown(markdown, 'en')).toContain(questionBlocks(markdown)[0]?.html);
    expect(section()?.querySelector('.qm-lesson-body')?.innerHTML).toBe(shown.innerHTML);
    expect(section()?.querySelectorAll('details ul ol ul')).toHaveLength(1);
  });

  it('is not in the contents of the lesson, and repeats no ID of the page', async () => {
    const headings = '# One\n\n# Two\n\n# Three\n\n';
    await open([1, 2, 3, 4].map((n) => headings + ask(n)), 4);
    await until(() => expect(asked()).toHaveLength(3));
    expect([...window.document.querySelectorAll('.qm-contents a')].map((a) => a.textContent)).toEqual(['One', 'Two', 'Three']);
    const ids = [...window.document.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('leaves the lesson as it is when drawing the section fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const [en] = LOCALES.map(lessonMessages);
    if (en) vi.spyOn(en, 'fromLesson').mockImplementation(() => {
      throw new Error('broken');
    });
    await open([ask(1), ask(2), PLAIN], 2);
    await until(() => expect(en?.fromLesson).toHaveBeenCalled());
    expect(section()).toBeNull();
    expect(text()).toContain('Question 2?');
    expect(text()).toContain('Next: Lesson 3');
  });
});
