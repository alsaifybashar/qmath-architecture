// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlannerItem } from '../planner/api';
import { plannerMessages } from '../planner/messages';
import { PlannerView } from '../planner/planner-view';
import { openSessions } from './api';
import { studyPlanMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/planner' }));

const m = studyPlanMessages('en');
const pm = plannerMessages('en');
const exam: PlannerItem = { itemId: 'EXAM', type: 'examDate', title: 'Final', dueAt: new Date(2027, 0, 9, 9).toISOString(), courseId: 'C', reminders: [], completed: false };
const session = (itemId: string, over: Partial<PlannerItem> = {}): PlannerItem => ({ itemId, type: 'studySession', title: `Old ${itemId}`, dueAt: new Date(2027, 0, 4, 10).toISOString(), courseId: 'C', reminders: [], completed: false, ...over });
const lesson = (n: number, over = {}) => ({ lessonId: `l${n}`, title: `Lesson ${n}`, ...over });
const json = (body: unknown, status = 200) => Response.json(body, { status });

describe('the study plan of an exam date', () => {
  let root: Root;
  let items: PlannerItem[];
  let lessons: object[];
  let done: string[] | undefined;
  let outline: () => Response;
  /** Answers instead of the planner; `lost` saves the item, but the answer never arrives. */
  let fault: (method: string, nth: number) => Response | 'lost' | undefined;
  let posts: { key: string | undefined; body: Record<string, unknown> }[];
  let deleted: string[];

  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name);
  const click = (name: string) => act(async () => (button(name) ?? expect.fail(`no button ${name}`)).click());
  const tick = (label: string) => act(async () => [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)?.querySelector('input')?.click());
  const status = () => document.querySelector('.qm-study-plan > [role=status]')?.textContent;
  const text = () => document.querySelector('.qm-study-plan')?.textContent ?? '';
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
    posts = [];
    deleted = [];
    const byKey = new Map<string, PlannerItem>();
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url === '/content/v1/en/catalog.json') return json({ courses: [{ courseId: 'C', title: 'Calculus' }] });
      if (url.endsWith('/outline.json')) return outline();
      if (url.startsWith('/content/v1/premium/')) return new Response(null, { status: 403 });
      if (url === '/api/content/v1/access') return new Response(null, { status: 403 });
      if (url.startsWith('/api/content/v1/progress/')) return done ? json({ lessons: done.map((lessonId) => ({ lessonId, status: 'completed' })) }) : new Response(null, { status: 403 });
      if (!url.startsWith('/api/planner/v1/items')) return new Response(null, { status: 503 });
      if (method === 'GET') return json({ items: url.includes('type=') ? items.filter((i) => i.type === 'studySession') : items });
      const failed = fault(method, method === 'POST' ? posts.length : deleted.length);
      if (failed instanceof Response) return failed;
      if (method === 'DELETE') {
        const id = url.split('/').at(-1) ?? '';
        deleted.push(id);
        items = items.filter((i) => i.itemId !== id);
        return new Response(null, { status: 204 });
      }
      const key = new Headers(init?.headers).get('idempotency-key') ?? undefined;
      const body = JSON.parse(String(init?.body)) as PlannerItem;
      posts.push({ key, body: { ...body } });
      const item = byKey.get(key ?? '') ?? { ...body, itemId: `NEW${byKey.size}`, completed: false };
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
    expect(status()).toBe(m.saveFailed(1, 3));
    expect(document.querySelector('fieldset')?.disabled).toBe(true);
    await click(m.retry);
    expect(status()).toBe(m.done(3));
    expect(posts.map((p) => p.body['title'])).toEqual(['Lesson 2', 'Lesson 3', 'Lesson 3', 'Lesson 4']);
    expect(posts[1]?.key).toBe(posts[2]?.key);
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
    expect(status()).toBe(m.saveFailed(2, 3));
    expect(deleted).toEqual([]);
    fault = (method, nth) => (method === 'DELETE' && nth === 1 ? json({}, 500) : undefined);
    await click(m.retry);
    expect(status()).toBe(m.removeFailed(1, 2));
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
    items = [exam, session('A', { completed: true }), session('B', { title: 'Renamed' }), session('E')];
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
    expect(status()).toBe(`${m.stale} ${m.summary(2, 3)}`);
    await click(m.save);
    expect(posts).toHaveLength(2);
  });

  it('asks to sign in when the session has ended', async () => {
    fault = () => json({}, 401);
    await open();
    await click(m.save);
    expect(document.querySelector('.qm-study-plan a[href^="/en/sign-in"]')).not.toBeNull();
  });
});

describe('openSessions', () => {
  it('reads on when the list is full, and reports a failure on a later page', async () => {
    const full = Array.from({ length: 500 }, (_, i) => session(`X${i}`, { courseId: 'D' }));
    const pages = [full, [full[499] as PlannerItem, session('A')]];
    const read = vi.fn(async (_from: string) => ({ ok: true as const, body: { items: pages.shift() ?? [] } }));
    expect(await openSessions('C', new Date(2027, 0, 1), read)).toMatchObject([{ itemId: 'A' }]);
    expect(read.mock.calls[1]).toEqual([full[499]?.dueAt]);
    let calls = 0;
    expect(await openSessions('C', new Date(2027, 0, 1), async () => (calls++ === 0 ? { ok: true, body: { items: full } } : { ok: false, status: 503 }))).toBe(503);
  });
});

describe('messages', () => {
  it('has every string in both locales', () => {
    expect(Object.keys(studyPlanMessages('sv'))).toEqual(Object.keys(m));
  });
});
