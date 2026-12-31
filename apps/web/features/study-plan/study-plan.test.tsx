// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlannerItem } from '../planner/api';
import { plannerMessages } from '../planner/messages';
import { PlannerView } from '../planner/planner-view';
import { inTurn, isJustSaved, readPlanner, type Made } from './api';
import { studyPlanMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/planner' }));

const m = studyPlanMessages('en');
const pm = plannerMessages('en');
const exam: PlannerItem = { itemId: 'EXAM', type: 'examDate', title: 'Final', dueAt: new Date(2027, 0, 9, 9).toISOString(), courseId: 'C', reminders: [], completed: false };
const session = (itemId: string, over: Partial<PlannerItem> = {}): PlannerItem => ({ itemId, type: 'studySession', title: `Old ${itemId}`, dueAt: new Date(2027, 0, 4, 10).toISOString(), courseId: 'C', reminders: [], completed: false, ...over });
const lesson = (n: number, over = {}) => ({ lessonId: `l${n}`, title: `Lesson ${n}`, ...over });

/** The parts of LockManager that the plan uses, shared by all tabs of a test. */
function fakeLocks() {
  const held = new Set<string>();
  const queue: { name: string; start: () => void }[] = [];
  return {
    held,
    queue,
    request: (name: string, { ifAvailable, signal }: LockOptions, job: (lock: object | null) => unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const start = () => {
          held.add(name);
          void Promise.resolve()
            .then(() => job({ name }))
            .then(resolve, reject)
            .finally(() => {
              held.delete(name);
              const at = queue.findIndex((q) => q.name === name);
              if (at >= 0) queue.splice(at, 1)[0]?.start();
            });
        };
        if (!held.has(name)) return start();
        if (ifAvailable) return void Promise.resolve(job(null)).then(resolve, reject);
        const entry = { name, start };
        queue.push(entry);
        signal?.addEventListener('abort', () => {
          if (!queue.includes(entry)) return;
          queue.splice(queue.indexOf(entry), 1);
          reject(new DOMException('left', 'AbortError'));
        });
      }),
  };
}
const setLocks = (locks: unknown) => Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });

const json = (body: unknown, status = 200) => Response.json(body, { status });

describe('the study plan of an exam date', () => {
  let root: Root;
  let items: PlannerItem[];
  let lessons: object[];
  let done: string[] | undefined;
  /** Runs before the planner reads its list. */
  let before: () => void | Promise<void>;
  let outline: () => Response;
  /** Answers instead of the planner; `lost` saves the item, but the answer never arrives. */
  let fault: (method: string, nth: number) => Response | 'lost' | undefined;
  let posts: { key: string | undefined; body: Record<string, unknown> }[];
  /** Of every POST, also a refused one. */
  let keys: (string | null)[];
  let deleted: string[];
  let premium: number;
  let byKey: Map<string, PlannerItem>;
  let made: number;

  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name);
  const click = (name: string) => act(async () => (button(name) ?? expect.fail(`no button ${name}`)).click());
  const tick = (label: string) => act(async () => [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)?.querySelector('input')?.click());
  const status = () => document.querySelector('.qm-study-plan > [role=status]')?.textContent;
  const text = () => document.querySelector('.qm-study-plan')?.textContent ?? '';
  const shown = () => [...document.querySelectorAll('.qm-planner-items strong')].map((t) => t.textContent);
  const open = async () => {
    await act(async () => root.render(<PlannerView locale="en" />));
    await click(`${m.open}: Final`);
  };
  const saved = () => items.filter((i) => i.itemId.startsWith('NEW'));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    items = [exam];
    lessons = [1, 2, 3, 4].map((n) => lesson(n));
    done = ['l1'];
    outline = () => json({ courseId: 'C', title: 'Calculus', chapters: [{ chapterId: 'c', title: 'One', lessons }] });
    fault = () => undefined;
    before = () => undefined;
    posts = [];
    keys = [];
    deleted = [];
    premium = 403;
    byKey = new Map();
    made = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url === '/content/v1/en/catalog.json') return json({ courses: [{ courseId: 'C', title: 'Calculus' }] });
      if (url.endsWith('/outline.json')) return outline();
      if (url.startsWith('/content/v1/premium/')) return new Response(null, { status: premium });
      // The real route gives the cookie to the free tier too.
      if (url === '/api/content/v1/access') return new Response(null, { status: 204 });
      if (url.startsWith('/api/content/v1/progress/')) return done ? json({ lessons: done.map((lessonId) => ({ lessonId, status: 'completed' })) }) : new Response(null, { status: 403 });
      if (!url.startsWith('/api/planner/v1/items')) return new Response(null, { status: 503 });
      if (method === 'GET') {
        await before();
        const from = new URL(url, 'http://x').searchParams.get('from');
        return json({ items: items.filter((i) => from === null || i.dueAt >= from) });
      }
      if (method === 'POST') keys.push(new Headers(init?.headers).get('idempotency-key'));
      const failed = fault(method, method === 'POST' ? posts.length : deleted.length);
      if (failed instanceof Response) return failed;
      if (method === 'DELETE') {
        const id = url.split('/').at(-1) ?? '';
        deleted.push(id);
        if (!items.some((i) => i.itemId === id)) return json({}, 404);
        items = items.filter((i) => i.itemId !== id);
        if (failed === 'lost') throw new TypeError('offline');
        return new Response(null, { status: 204 });
      }
      const key = new Headers(init?.headers).get('idempotency-key') ?? undefined;
      const body = JSON.parse(String(init?.body)) as PlannerItem;
      posts.push({ key, body: { ...body } });
      const item = byKey.get(key ?? '') ?? { ...body, itemId: `NEW${made++}`, completed: false };
      if (!byKey.has(key ?? '')) items = [...items, item];
      byKey.set(key ?? '', item);
      if (failed === 'lost') throw new TypeError('offline');
      return json(item, 201);
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is offered for an open exam date ahead with a course, which links to its course', async () => {
    const no = (itemId: string, over: Partial<PlannerItem>) => ({ ...exam, itemId, title: itemId, ...over });
    const { courseId: _, ...bare } = exam;
    items = [exam, no('past', { dueAt: '2026-12-01T09:00:00Z' }), no('finished', { completed: true }), { ...bare, itemId: 'bare', title: 'bare' }, no('task', { type: 'task' }), no('unlisted', { courseId: 'GONE' })];
    await act(async () => root.render(<PlannerView locale="en" />));
    expect([...document.querySelectorAll(`[aria-label^="${m.open}"]`)].map((b) => b.getAttribute('aria-label'))).toEqual([`${m.open}: Final`, `${m.open}: unlisted`]);
    expect([...document.querySelectorAll('.qm-planner-course')].map((d) => d.querySelector('a')?.getAttribute('href'))).toEqual(expect.arrayContaining(['/en/courses/C', undefined]));
  });

  it('shows the plan of the lessons left, stores nothing until Save plan, and then shows the sessions', async () => {
    await open();
    expect(document.activeElement?.textContent).toBe(m.heading('Final'));
    expect(status()).toBe(m.summary(3, 3));
    expect(text()).not.toContain('Lesson 1');
    expect(text()).toContain(m.practiceDay('Friday, January 8'));
    expect(posts).toEqual([]);
    await click(m.save);
    expect(posts.map((p) => p.body)).toEqual(
      [[4, 2], [5, 3], [6, 4]].map(([day, n]) => ({ type: 'studySession', title: `Lesson ${n}`, dueAt: new Date(2027, 0, day, 17).toISOString(), courseId: 'C', reminders: [] })),
    );
    expect(new Set(posts.map((p) => p.key)).size).toBe(3);
    expect(status()).toBe(m.done(3));
    expect(document.activeElement?.textContent).toBe(m.done(3));
    expect(button(m.save)).toBeUndefined();
    await click(m.close);
    expect(document.activeElement?.textContent).toBe(pm.itemsHeading);
    expect(document.querySelectorAll('.qm-planner-items > li')).toHaveLength(4);
  });

  it('asks for a weekday, a day before the exam and a time', async () => {
    await open();
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await tick(day);
    expect(status()).toBe(m.chooseWeekday);
    await click(m.save);
    expect(posts).toEqual([]);
    await tick('Saturday');
    expect(status()).toBe(m.summary(1, 3));
    items = [{ ...exam, dueAt: new Date(2027, 0, 3, 9).toISOString() }];
    await act(async () => root.render(null));
    await open();
    expect(status()).toBe(m.noChosenDay);
  });

  it('adds only the missing sessions on a retry, also when an answer was lost, and gives the focus to the result', async () => {
    fault = (method, nth) => (method === 'POST' && nth === 1 ? 'lost' : undefined);
    await open();
    await click(m.save);
    expect(status()).toBe(`${m.savedSoFar(1, 3)} ${m.addRest}`);
    expect(document.querySelector('fieldset')?.disabled).toBe(true);
    await click(m.retry);
    expect(status()).toBe(m.done(3));
    expect(posts.map((p) => p.body['title'])).toEqual(['Lesson 2', 'Lesson 3', 'Lesson 4']);
    expect(saved()).toHaveLength(3);
  });

  it('shows what was saved when the student closes a plan that failed half way, and then finds it again', async () => {
    fault = (method, nth) => (method === 'POST' && nth === 1 ? 'lost' : undefined);
    await open();
    await click(m.save);
    await click(m.close);
    expect(document.querySelectorAll('.qm-planner-items > li')).toHaveLength(3);
    const used = posts.map((p) => p.key);
    await click(`${m.open}: Final`);
    expect(text()).toContain(m.oldHeading(2));
    await click(m.save);
    expect(posts.slice(2).some((p) => used.includes(p.key))).toBe(false);
  });

  it('saves once for a double click', async () => {
    await open();
    await act(async () => {
      button(m.save)?.click();
      button(m.save)?.click();
    });
    expect(posts).toHaveLength(3);
  });

  it('ignores the second click of a double click in the list', async () => {
    await act(async () => root.render(<PlannerView locale="en" />));
    await act(async () => button(`${pm.remove}: Final`)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })));
    expect(deleted).toEqual([]);
  });

  const others = [session('done', { completed: true }), session('past', { dueAt: new Date(2027, 0, 1, 11).toISOString() }), session('other', { courseId: 'D' }), session('task', { type: 'task' })];

  it('deletes the listed old sessions only when asked, and only after every new one is saved', async () => {
    items = [exam, session('A'), session('B'), ...others];
    fault = (method, nth) => (method === 'POST' && nth === 2 ? json({}, 503) : undefined);
    await open();
    for (const id of ['A', 'B']) expect(text()).toContain(`Old ${id}`);
    for (const { title } of others) expect(text()).not.toContain(title);
    await tick(m.replace(2));
    await click(m.save);
    expect(status()).toBe(`${m.savedSoFar(2, 3)} ${m.addRest}`);
    expect(deleted).toEqual([]);
    const refused = keys.at(-1);
    fault = (method, nth) => (method === 'DELETE' && nth === 1 ? json({}, 500) : undefined);
    await click(m.retry);
    expect(keys.slice(3)).toEqual([refused]);
    expect(status()).toBe(`${m.removedSoFar(1, 2)} ${m.deleteRest}`);
    fault = () => undefined;
    await click(m.retry);
    expect(deleted).toEqual(['A', 'B']);
    expect(status()).toBe(`${m.done(3)} ${m.removed(2)}`);
    expect(saved()).toHaveLength(3);
    await click(m.close);
    expect(document.querySelectorAll('.qm-planner-items > li')).toHaveLength(8);
  });

  it('keeps the old sessions without the tick, and one that was finished or changed after the plan was shown', async () => {
    items = [exam, session('A'), session('B'), session('E')];
    await open();
    await tick(m.replace(3));
    // Changed while the new sessions are being saved.
    fault = (method, nth) => {
      if (method === 'POST' && nth === 2) items = items.flatMap((i) => (i.itemId === 'A' ? [{ ...i, completed: true }] : i.itemId === 'B' ? [{ ...i, title: 'Renamed' }] : [i]));
      return undefined;
    };
    await click(m.save);
    expect(deleted).toEqual(['E']);
    await click(m.close);
    await click(`${m.open}: Final`);
    await click(m.save);
    expect(deleted).toEqual(['E']);
  });

  it('explains an exam tomorrow, a finished course and a course without lessons, instead of planning', async () => {
    const shows = async (message: string) => {
      await act(async () => root.render(null));
      await open();
      expect(status()).toBe(message);
      expect(button(m.save)).toBeUndefined();
    };
    items = [{ ...exam, dueAt: new Date(2027, 0, 2, 23).toISOString() }];
    await shows(m.noDay);
    items = [exam];
    done = ['l1', 'l2', 'l3', 'l4'];
    await shows(m.allDone('Calculus'));
    lessons = [];
    await shows(m.noLessons);
    outline = () => new Response(null, { status: 404 });
    await shows(m.noLessons);
    outline = () => new Response(null, { status: 500 });
    await shows(m.failed);
  });

  it('never calls a course finished when progress cannot be read, and offers all lessons', async () => {
    done = undefined;
    await open();
    expect(status()).toBe(m.noProgress);
    expect(button(m.save)).toBeUndefined();
    await click(m.planAll);
    expect(text()).toContain(m.introAll(4, 'Calculus'));
    expect(status()).toBe(m.summary(4, 4));
    await click(m.cancel);
    expect(document.activeElement).toBe(button(`${m.open}: Final`));
    await click(`${m.open}: Final`);
    done = ['l1'];
    await click(m.retry);
    expect(status()).toBe(m.summary(3, 3));
  });

  it('leaves out premium lessons that the student cannot open, and says so', async () => {
    lessons = [lesson(1), lesson(2), lesson(3, { premium: true, bundlePath: '/content/v1/premium/en/x.json' })];
    await open();
    expect(text()).toContain(m.closed(1));
    expect(status()).toBe(m.summary(1, 1));
  });

  it('makes the plan again when its first session is past at the moment of saving', async () => {
    await open();
    vi.setSystemTime(new Date(2027, 0, 5, 12));
    await click(m.save);
    expect(posts).toEqual([]);
    expect(status()).toBe(`${m.changed} ${m.summary(2, 3)}`);
    await click(m.save);
    expect(posts).toHaveLength(2);
  });

  it('asks to sign in when the session has ended', async () => {
    fault = () => json({}, 401);
    await open();
    await click(m.save);
    expect(document.querySelector('.qm-study-plan a[href^="/en/sign-in"]')).not.toBeNull();
    expect(status()).toBe(`${m.savedSoFar(0, 3)} ${m.signIn}`);
    expect([...document.querySelectorAll('.qm-study-plan button')].map((b) => b.textContent)).toEqual([m.close]);
  });

  it.each([401, 503])('keeps the premium lessons and says so when it cannot check whether the student can open them (%i)', async (answer) => {
    lessons = [lesson(2), lesson(3, { premium: true, bundlePath: '/content/v1/premium/en/x.json' })];
    premium = answer;
    await open();
    expect(text()).toContain(m.unchecked(1));
    expect(status()).toBe(m.summary(2, 2));
  });

  it('plans up to the date that the planner has now, not the one in the list on the page', async () => {
    await act(async () => root.render(<PlannerView locale="en" />));
    items = [{ ...exam, dueAt: new Date(2027, 0, 6, 9).toISOString() }];
    await click(`${m.open}: Final`);
    expect(text()).toContain('Jan 5, 2027');
    expect(text()).not.toContain('Jan 6, 2027');
    expect(status()).toBe(m.summary(2, 3));
  });

  it.each([
    ['moved', { dueAt: new Date(2027, 0, 6, 9).toISOString() }, `${m.changed} ${m.summary(2, 3)}`],
    ['moved to tomorrow', { dueAt: new Date(2027, 0, 2, 9).toISOString() }, m.noDay],
    ['finished', { completed: true }, m.gone],
    ['deleted', undefined, m.gone],
  ])('saves nothing when the exam was %s after the plan was shown', async (_, change, message) => {
    await open();
    items = change ? [{ ...exam, ...change }] : [];
    await click(m.save);
    expect(posts).toEqual([]);
    expect(status()).toBe(message);
    await click(button(m.cancel) ? m.cancel : m.close);
    expect(shown()).toEqual(change ? ['Final'] : []);
    expect(document.activeElement?.textContent).toBe(message === m.gone ? pm.itemsHeading : m.open);
  });

  it.each([
    ['moved', { dueAt: new Date(2027, 0, 6, 9).toISOString() }, `${m.changed} ${m.summary(2, 3)}`],
    ['moved to tomorrow', { dueAt: new Date(2027, 0, 2, 9).toISOString() }, `${m.noDay} ${m.done(3)}`],
    ['deleted', undefined, `${m.gone} ${m.done(3)}`],
  ])('deletes nothing and reports no success when the exam was %s during the saves', async (_, change, message) => {
    items = [exam, session('A')];
    fault = (method, nth) => {
      if (method === 'POST' && nth === 2) items = items.flatMap((i) => (i.itemId !== 'EXAM' ? [i] : change ? [{ ...i, ...change }] : []));
      return undefined;
    };
    await open();
    await tick(m.replace(1));
    await click(m.save);
    expect(posts).toHaveLength(3);
    expect(deleted).toEqual([]);
    expect(status()).toBe(message);
    if (message.startsWith(m.changed)) expect(text()).toContain(m.oldHeading(4));
  });

  it('notices an exam that moved during the saves also without old sessions, and is done when only that last look fails', async () => {
    let reads = 0;
    await open();
    before = () => {
      if (++reads === 2) items = items.map((i) => (i.itemId === 'EXAM' ? { ...i, dueAt: new Date(2027, 0, 6, 9).toISOString() } : i));
    };
    await click(m.save);
    expect(status()).toBe(`${m.changed} ${m.summary(2, 3)}`);
    reads = 0;
    before = () => (++reads === 2 ? Promise.reject(new TypeError('offline')) : undefined);
    await click(m.save);
    expect(status()).toBe(m.done(2));
  });

  it('stops a retry when the exam was deleted, and says what is saved', async () => {
    fault = (method, nth) => (method === 'POST' && nth === 1 ? json({}, 503) : undefined);
    await open();
    await click(m.save);
    items = saved();
    await click(m.retry);
    expect(posts).toHaveLength(1);
    expect(status()).toBe(`${m.gone} ${m.done(1)}`);
  });

  it('shows sessions that another tab saved, and saves only after the student has seen them', async () => {
    await open();
    items = [exam, session('T1'), session('T2')];
    await click(m.save);
    expect(posts).toEqual([]);
    expect(status()).toBe(`${m.changed} ${m.summary(3, 3)}`);
    expect(text()).toContain('Old T1');
    await tick(m.replace(2));
    await click(m.save);
    expect(deleted).toEqual(['T1', 'T2']);
    expect(saved()).toHaveLength(3);
  });

  it('saves none in the past and none twice on a retry eight days later', async () => {
    items = [{ ...exam, dueAt: new Date(2027, 0, 20, 9).toISOString() }];
    fault = (method, nth) => (method === 'POST' && nth === 1 ? 'lost' : undefined);
    await open();
    await click(m.save);
    vi.setSystemTime(new Date(2027, 0, 9, 12));
    byKey.clear();
    await click(m.retry);
    expect(posts).toHaveLength(2);
    expect(status()).toContain(m.changed);
    await click(m.save);
    for (const p of posts.slice(2)) expect(Date.parse(String(p.body['dueAt']))).toBeGreaterThan(Date.now());
  });

  it('knows a session whose answer was lost by its title and time, when the server has forgotten the key', async () => {
    fault = (method, nth) => (method === 'POST' && nth === 1 ? 'lost' : undefined);
    await open();
    await click(m.save);
    byKey.clear();
    await click(m.retry);
    expect(status()).toBe(m.done(3));
    expect(saved().map((i) => i.title)).toEqual(['Lesson 2', 'Lesson 3', 'Lesson 4']);
  });

  it('counts an old session whose DELETE lost its answer, and takes it out of the list', async () => {
    items = [exam, session('A'), session('B')];
    fault = (method, nth) => (method === 'DELETE' && nth === 0 ? 'lost' : undefined);
    await open();
    await tick(m.replace(2));
    await click(m.save);
    expect(status()).toBe(`${m.removedSoFar(0, 2)} ${m.deleteRest}`);
    await click(m.retry);
    expect(status()).toBe(`${m.done(3)} ${m.removed(2)}`);
    before = () => Promise.reject(new TypeError('offline'));
    await click(m.close);
    expect(shown()).toEqual(['Lesson 2', 'Lesson 3', 'Lesson 4', 'Final']);
  });

  describe('with more than 500 items', () => {
    // An answer of 500 rows that name 10 items: the page reads on after 500, but drawing 500 items is slow. readPlanner below reads 500 different ones.
    const names = Array.from({ length: 10 }, (_, i) => `Old X${i}`);
    const old = Array.from({ length: 500 }, (_, i) => session(`X${Math.floor(i / 50)}`, { type: 'task', dueAt: new Date(Date.UTC(2026, 0, 1 + Math.floor(i / 50))).toISOString() }));
    let fails: boolean;
    let asked: string[];
    const partial = () => [...document.querySelectorAll('[aria-labelledby=qm-items] > [role=status]')].some((p) => p.textContent === pm.partial);
    beforeEach(() => {
      fails = false;
      asked = [];
      const real = globalThis.fetch;
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const answer = await real(url, init);
        if (!url.startsWith('/api/planner/v1/items') || init?.method !== undefined) return answer;
        asked.push(url);
        if (fails && url.includes('from=')) return json({}, 503);
        const { items: all } = (await answer.json()) as { items: PlannerItem[] };
        return json({ items: all.sort((a, b) => a.dueAt.localeCompare(b.dueAt)).slice(0, 500) });
      });
    });

    it('lists an item ahead after 500 older ones, and asks once for a short list', async () => {
      items = [exam, ...old];
      await act(async () => root.render(<PlannerView locale="en" />));
      expect(shown()).toEqual([...names, 'Final']);
      expect(asked).toHaveLength(2);
      expect(partial()).toBe(false);
      items = [exam];
      asked = [];
      await act(async () => root.render(null));
      await act(async () => root.render(<PlannerView locale="en" />));
      expect(asked).toEqual(['/api/planner/v1/items']);
    });

    it('shows what was read and says that the list is not complete when a later page fails', async () => {
      items = [exam, ...old];
      fails = true;
      await act(async () => root.render(<PlannerView locale="en" />));
      expect(shown()).toEqual(names);
      expect(partial()).toBe(true);
    });

    it('keeps the whole list on the page, without the message, when it can be read only in part after a plan', async () => {
      items = [exam, ...old];
      await open();
      fails = true;
      await click(m.cancel);
      expect(shown()).toEqual([...names, 'Final']);
      expect(partial()).toBe(false);
    });
  });

  it('keeps the plan on the page when the exam goes out of the list, and frees the other plan buttons on close', async () => {
    const task = session('T', { type: 'task', title: 'Laundry' });
    items = [exam, { ...exam, itemId: 'EXAM2', title: 'Other' }, task];
    await open();
    expect(button(`${m.open}: Other`)?.disabled).toBe(true);
    items = items.slice(1, 2);
    fault = (method) => (method === 'POST' ? json({}, 404) : undefined);
    await click(`${pm.complete}: Laundry`);
    expect(shown()).toEqual(['Other']);
    expect(text()).toContain(m.heading('Final'));
    await click(m.cancel);
    expect(document.activeElement?.textContent).toBe(pm.itemsHeading);
    expect(button(`${m.open}: Other`)?.disabled).toBe(false);
    expect(text()).toBe('');
  });

  it('does not lose an item that was added while an older list was on its way', async () => {
    await open();
    let arrive = () => {};
    const old = items;
    const real = globalThis.fetch;
    let slow = true;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url !== '/api/planner/v1/items' || init?.method !== undefined || !slow) return real(url, init);
      slow = false;
      await new Promise<void>((resolve) => (arrive = resolve));
      return json({ items: old });
    });
    await click(m.cancel);
    const [, title, due] = [...document.querySelectorAll<HTMLInputElement>('.qm-planner-side form :is(select, input)')];
    for (const [el, value] of [[title, 'My task'], [due, '2027-01-05T10:00']] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
        el?.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await act(async () => document.querySelector<HTMLFormElement>('.qm-planner-side form')?.requestSubmit());
    expect(shown()).toEqual(['My task', 'Final']);
    await act(async () => arrive());
    expect(shown()).toEqual(['My task', 'Final']);
  });

  const notes = () => [...document.querySelectorAll('.qm-study-plan-list b')].map((b) => [b.previousSibling?.textContent, b.textContent?.trim()]);

  it('names the sessions that it just saved and those after the exam, when the exam moved during the saves', async () => {
    items = [exam, session('own', { dueAt: new Date(2027, 0, 5, 8).toISOString() }), session('late', { dueAt: new Date(2027, 0, 20, 8).toISOString() })];
    fault = (method, nth) => {
      if (method === 'POST' && nth === 2) items = items.map((i) => (i.itemId === 'EXAM' ? { ...i, dueAt: new Date(2027, 0, 5, 16).toISOString() } : i));
      return undefined;
    };
    await open();
    expect(notes()).toEqual([['Old late', `(${m.afterExam})`]]);
    await tick(m.replace(2));
    await click(m.save);
    expect(deleted).toEqual([]);
    expect(notes()).toEqual([
      ['Old late', `(${m.afterExam})`],
      ['Lesson 2', `(${m.justSaved})`],
      ['Lesson 3', `(${m.justSaved}, ${m.afterExam})`],
      ['Lesson 4', `(${m.justSaved}, ${m.afterExam})`],
    ]);
    expect(document.querySelector<HTMLInputElement>('.qm-study-plan fieldset:last-of-type input')?.checked).toBe(false);
  });

  it('still knows what was just saved when an interrupted plan is opened again, also without an answer, but not after half an hour or a reload', async () => {
    items = [exam, session('own')];
    fault = (method, nth) => (method === 'POST' && nth === 1 ? 'lost' : undefined);
    await open();
    await click(m.save);
    await click(m.close);
    // Added by hand with the title of a session that was never sent.
    items = [...items, session('hand', { title: 'Lesson 4', dueAt: new Date(2027, 0, 6, 17).toISOString() })];
    const expected = [['Lesson 2', `(${m.justSaved})`], ['Lesson 3', `(${m.justSaved})`]];
    await click(`${m.open}: Final`);
    expect(notes()).toEqual(expected);
    await click(m.cancel);
    vi.setSystemTime(new Date(2027, 0, 1, 12, 31));
    await click(`${m.open}: Final`);
    expect(notes()).toEqual([]);
    vi.setSystemTime(new Date(2027, 0, 1, 12, 5));
    await act(async () => root.render(null));
    await open();
    expect(notes()).toEqual([]);
  });

  it('does not take a session made by hand for one that the server refused', async () => {
    fault = (method, nth) => (method === 'POST' && nth === 1 ? json({}, 503) : undefined);
    await open();
    await click(m.save);
    await click(m.close);
    items = [...items, session('hand', { title: 'Lesson 3', dueAt: new Date(2027, 0, 5, 17).toISOString() })];
    await click(`${m.open}: Final`);
    expect(text()).toContain(m.oldHeading(2));
    expect(notes()).toEqual([['Lesson 2', `(${m.justSaved})`]]);
  });

  describe('in two tabs', () => {
    let locks: ReturnType<typeof fakeLocks>;
    const NAME = 'qm-study-plan:C';
    /** The other tab holds the lock until `finish`. */
    let finish: () => void;
    const otherTab = () => void locks.request(NAME, {}, () => new Promise<void>((resolve) => (finish = resolve)));
    beforeEach(() => setLocks((locks = fakeLocks())));
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'locks');
      vi.useRealTimers();
    });

    it('waits for the other tab, says so, and then shows its sessions instead of saving twice', async () => {
      await open();
      otherTab();
      await click(m.save);
      expect(status()).toBe(m.waiting);
      expect(button(m.save)?.getAttribute('aria-disabled')).toBe('true');
      await click(m.save);
      expect(locks.queue).toHaveLength(1);
      items = [exam, session('T1')];
      await act(async () => finish());
      expect(posts).toEqual([]);
      expect(status()).toBe(`${m.changed} ${m.summary(3, 3)}`);
      expect(text()).toContain('Old T1');
      expect(notes()).toEqual([]);
      expect(locks.held.size).toBe(0);
      await click(m.save);
      expect(status()).toBe(m.done(3));
    });

    it.each(['Close', 'the page'])('saves nothing later when the student leaves while it waits (%s)', async (how) => {
      await open();
      otherTab();
      await click(m.save);
      if (how === 'Close') {
        await click(m.close);
        expect(document.activeElement).toBe(button(`${m.open}: Final`));
      } else await act(async () => root.render(null));
      expect(locks.queue).toHaveLength(0);
      await act(async () => finish());
      expect(posts).toEqual([]);
    });

    it('frees the lock after a failure and after an answer that it cannot read', async () => {
      fault = (method, nth) => (method === 'POST' && nth === 1 ? json({}, 503) : undefined);
      await open();
      await click(m.save);
      expect(status()).toBe(`${m.savedSoFar(1, 3)} ${m.addRest}`);
      expect(locks.held.size).toBe(0);
      const real = globalThis.fetch;
      vi.stubGlobal('fetch', async () => json({ items: [null] }));
      await click(m.retry);
      expect(status()).toBe(`${m.savedSoFar(1, 3)} ${m.addRest}`);
      expect(locks.held.size).toBe(0);
      vi.stubGlobal('fetch', real);
      fault = () => undefined;
      await click(m.retry);
      expect(status()).toBe(m.done(3));
    });

    it('does not wait for a tab that saves a plan of another course', async () => {
      void locks.request('qm-study-plan:D', {}, () => new Promise(() => {}));
      await open();
      await click(m.save);
      expect(status()).toBe(m.done(3));
    });

    const MINUTE = 60_000;
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    /** Date runs too, so that the plan stays as it is. */
    const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date(2027, 0, 1, 12) });

    it('stops waiting after a minute, saves nothing, keeps the choices and can save when the other tab is closed', async () => {
      items = [exam, session('A')];
      await open();
      await tick('Monday');
      await tick(m.replace(1));
      const plan = status();
      fakeClock();
      otherTab();
      await click(m.save);
      await pass(MINUTE - 1_000);
      expect(status()).toBe(m.waiting);
      await pass(2_000);
      expect(status()).toBe(`${m.late} ${plan}`);
      expect(locks.queue).toHaveLength(0);
      const boxes = [...document.querySelectorAll<HTMLInputElement>('.qm-study-plan input[type=checkbox]')];
      expect(boxes.map((b) => b.checked)).toEqual([false, true, true, true, true, false, false, true]);
      expect(document.querySelectorAll('.qm-study-plan fieldset:disabled')).toHaveLength(0);
      expect(button(m.save)?.getAttribute('aria-disabled')).toBe('false');
      await click(m.save);
      expect(status()).toBe(m.waiting);
      await pass(MINUTE);
      expect(status()).toBe(`${m.late} ${plan}`);
      await act(async () => finish());
      expect(posts).toEqual([]);
      await click(m.save);
      expect(status()).toBe(`${m.done(3)} ${m.removed(1)}`);
      expect(deleted).toEqual(['A']);
      expect(locks.held.size).toBe(0);
    });

    it('still says how much is saved when a retry stops waiting', async () => {
      fault = (method, nth) => (method === 'POST' && nth === 1 ? json({}, 503) : undefined);
      await open();
      await click(m.save);
      fakeClock();
      otherTab();
      await click(m.retry);
      await pass(MINUTE);
      expect(status()).toBe(`${m.late} ${m.savedSoFar(1, 3)} ${m.addRest}`);
      await act(async () => finish());
      fault = () => undefined;
      await click(m.retry);
      expect(status()).toBe(m.done(3));
      expect(saved()).toHaveLength(3);
    });

    it('lets two tabs wait for one that sleeps, and none of them saves', async () => {
      otherTab();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const job = vi.fn(async () => 'ok' as const);
      const both = [1, 2].map(() => inTurn('C', job, () => undefined, new AbortController().signal));
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(await Promise.all(both)).toEqual(['late', 'late']);
      expect(job).not.toHaveBeenCalled();
      expect([...locks.held]).toEqual([NAME]);
    });

    it.each(['left', 'late'])('neither saves nor keeps a lock that is granted in the moment in which the waiting ends (%s)', async (how) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const leave = new AbortController();
      const given: unknown[] = [];
      const grant = async (job: (lock: object) => unknown) => {
        if (how === 'left') leave.abort();
        else vi.advanceTimersByTime(MINUTE);
        given.push(await job({}));
        return given[0];
      };
      setLocks({ request: async (_: string, { ifAvailable }: LockOptions, job: (lock: object | null) => unknown) => (ifAvailable ? job(null) : grant(job)) });
      const job = vi.fn(async () => 'ok' as const);
      expect(await inTurn('C', job, () => undefined, leave.signal)).toBe(how);
      expect(job).not.toHaveBeenCalled();
      expect(given).toEqual([how]);
    });

    it.each(['late', 'left'])('saves nothing when the browser refuses the waiting after it said that the lock is taken (%s)', async (how) => {
      const leave = new AbortController();
      const refuse = () => {
        if (how === 'left') leave.abort();
        return Promise.reject(new DOMException('no', 'InvalidStateError'));
      };
      setLocks({ request: async (_: string, { ifAvailable }: LockOptions, job: (lock: object | null) => unknown) => (ifAvailable ? job(null) : refuse()) });
      const job = vi.fn(async () => 'ok' as const);
      expect(await inTurn('C', job, () => undefined, leave.signal)).toBe(how);
      expect(job).not.toHaveBeenCalled();
    });

    it('runs the job once when the lock is lost while it runs', async () => {
      setLocks({ request: (_: string, __: LockOptions, job: (lock: object) => unknown) => (void job({}), Promise.reject(new DOMException('broken', 'AbortError'))) });
      const job = vi.fn(async () => 'ok' as const);
      expect(await inTurn('C', job, () => undefined, new AbortController().signal)).toBe('ok');
      expect(job).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, { request: () => Promise.reject(new DOMException('no', 'SecurityError')) }])('saves as before when the browser has no locks or refuses them', async (none) => {
      setLocks(none);
      await open();
      await click(m.save);
      expect(posts).toHaveLength(3);
      expect(status()).toBe(m.done(3));
    });
  });

  it('plans and saves in Swedish', async () => {
    const sv = studyPlanMessages('sv');
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => real(url.replace('/v1/sv/', '/v1/en/'), init));
    await act(async () => root.render(<PlannerView locale="sv" />));
    await click(`${sv.open}: Final`);
    expect(text()).toContain('3 lektioner kvar i Calculus.');
    expect(text()).toContain('måndag');
    expect(text()).toContain('Fri dag för övning: fredag 8 januari.');
    expect(status()).toBe('Planen: 3 studiepass för 3 lektioner.');
    await click('Spara planen');
    expect(status()).toBe('3 studiepass är sparade i din planering.');
  });
});

describe('readPlanner', () => {
  it('reads on when the list is full, and reports a failure on a later page', async () => {
    const full = Array.from({ length: 500 }, (_, i) => session(`X${i}`));
    const pages = [full, [full[499] as PlannerItem, session('A')]];
    const read = vi.fn(async (_from?: string) => ({ ok: true as const, body: { items: pages.shift() ?? [] } }));
    expect(await readPlanner(new Date(2027, 0, 1, 12), read)).toHaveLength(501);
    expect(read.mock.calls).toEqual([[new Date(2027, 0, 1).toISOString()], [full[499]?.dueAt]]);
    let calls = 0;
    expect(await readPlanner(new Date(2027, 0, 1), async () => (calls++ === 0 ? { ok: true, body: { items: full } } : { ok: false, status: 503 }))).toBe(503);
    // More items at one time than one answer holds: a part cannot be read.
    expect(await readPlanner(new Date(2027, 0, 1), async (from) => ({ ok: true, body: { items: from !== undefined && from > String(full[0]?.dueAt) ? [] : full } }))).toBe(0);
  });
});

describe('isJustSaved', () => {
  it('needs the ID, or for a lost answer a new session with the title and the time', () => {
    const now = new Date(2027, 0, 1, 12);
    const sent = { title: 'Old A', dueAt: session('A').dueAt, at: now.getTime(), before: new Set(['A']) };
    const known = (made: object, id: string, over = {}) => isJustSaved(session(id, over), new Map([['key', made]]) as Made, now);
    expect(known(sent, 'B', { title: 'Old A' })).toBe(true);
    expect(known(sent, 'A')).toBe(false);
    expect(known(sent, 'B')).toBe(false);
    expect(known({ ...sent, itemId: 'B' }, 'B', { title: 'Renamed' })).toBe(true);
    expect(known({ ...sent, itemId: 'B' }, 'C', { title: 'Old A' })).toBe(false);
  });
});

describe('messages', () => {
  it('has every string in both locales', () => {
    expect(Object.keys(studyPlanMessages('sv'))).toEqual(Object.keys(m));
  });
});
