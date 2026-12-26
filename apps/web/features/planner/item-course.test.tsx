// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlannerItem } from './api';
import { plannerMessages } from './messages';
import { PlannerView } from './planner-view';

const m = plannerMessages('en');
const topics = [{ topicId: 'T1', title: 'Limits' }];
const courses = [
  { courseId: 'C', title: 'Calculus', premium: false, topics },
  { courseId: 'D', title: 'Algebra', premium: false, topics },
  { courseId: 'E', title: 'No topics yet', premium: false, topics: [] },
];
const exam: PlannerItem = { itemId: 'I', type: 'examDate', title: 'Final', dueAt: '2027-01-12T09:00:00.000Z', reminders: [], completed: false };

describe('the course of an exam date', () => {
  let root: Root;
  let items: PlannerItem[];
  let catalog: () => Response | Promise<Response>;
  let save: (method: string) => Response;
  let sent: unknown[];

  const form = (label: string) => [...document.querySelectorAll('form')].find((f) => f.querySelector('[type=submit]')?.textContent === label);
  const field = (label: string, name: string) => [...(form(label)?.querySelectorAll('label') ?? [])].find((l) => l.textContent?.startsWith(name))?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
  const options = (label: string) => [...(field(label, m.course)?.querySelectorAll('option') ?? [])].map((o) => o.textContent);
  const set = (label: string, name: string, value: string) =>
    act(async () => {
      const el = field(label, name);
      if (!el) throw new Error(`no field ${name}`);
      const select = el.tagName === 'SELECT';
      Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')?.set?.call(el, value);
      el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
    });
  const submit = (label: string) => act(async () => form(label)?.requestSubmit());
  const show = () => act(async () => root.render(<PlannerView locale="en" />));
  const edit = async (item: PlannerItem) => {
    items = [item];
    await show();
    await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${m.edit}: ${item.title}"]`)?.click());
  };
  const fillNew = async (type: string) => {
    await show();
    await set(m.add, m.type, type);
    await set(m.add, m.title, 'Final');
    await set(m.add, m.due, '2027-01-12T09:00');
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    items = [];
    sent = [];
    catalog = () => Response.json({ locale: 'en', courses });
    save = (method) => Response.json(method === 'POST' ? { ...exam, itemId: 'NEW' } : exam);
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/content/v1/en/catalog.json') return catalog();
      if (url === '/api/planner/v1/habits' || url === '/api/planner/v1/ical-feed') return new Response(null, { status: 503 });
      if (init?.method === undefined) return Response.json({ items });
      sent.push([init.method, init.body === undefined ? undefined : JSON.parse(String(init.body))]);
      return save(init.method);
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('is offered for an exam date only, with the courses that have topics, and is saved with a new item', async () => {
    await show();
    expect(field(m.add, m.course)).toBeUndefined();
    await fillNew('examDate');
    expect(options(m.add)).toEqual([m.noCourse, 'Calculus', 'Algebra']);
    await set(m.add, m.course, 'D');
    await submit(m.add);
    expect(sent).toEqual([['POST', expect.objectContaining({ type: 'examDate', title: 'Final', courseId: 'D' })]]);
    expect(field(m.add, m.course)?.value).toBe('');
  });

  it('is optional, and is not saved with another type', async () => {
    await fillNew('examDate');
    await submit(m.add);
    await fillNew('examDate');
    await set(m.add, m.course, 'D');
    await set(m.add, m.type, 'task');
    await submit(m.add);
    expect(sent).toHaveLength(2);
    for (const call of sent) expect(call).not.toHaveProperty('1.courseId');
  });

  it('keeps the choice when the save fails', async () => {
    save = () => new Response(null, { status: 503 });
    await fillNew('examDate');
    await set(m.add, m.course, 'D');
    await submit(m.add);
    expect(document.querySelector('[role=alert]')?.textContent).toBe(m.failed);
    expect(field(m.add, m.course)?.value).toBe('D');
  });

  it('can be added and changed on an edit, but not cleared', async () => {
    await edit(exam);
    expect(options(m.save)).toEqual([m.noCourse, 'Calculus', 'Algebra']);
    await set(m.save, m.course, 'C');
    save = () => Response.json({ ...exam, courseId: 'C' });
    await submit(m.save);
    await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${m.edit}: Final"]`)?.click());
    expect(options(m.save)).toEqual(['Calculus', 'Algebra']);
    expect(field(m.save, m.course)?.value).toBe('C');
    await set(m.save, m.course, 'D');
    await submit(m.save);
    expect(sent).toEqual([['PATCH', expect.objectContaining({ courseId: 'C' })], ['PATCH', expect.objectContaining({ courseId: 'D' })]]);
  });

  it('shows a saved course that has no topics by its name', async () => {
    await edit({ ...exam, courseId: 'E' });
    expect(options(m.save)).toEqual(['Calculus', 'Algebra', 'No topics yet']);
  });

  it('keeps a course that is not listed until the student changes it', async () => {
    await edit({ ...exam, courseId: 'GONE' });
    expect(options(m.save)).toEqual([m.unlistedCourse, 'Calculus', 'Algebra']);
    expect(field(m.save, m.course)?.value).toBe('GONE');
    save = () => new Response(null, { status: 503 });
    await submit(m.save);
    expect(sent[0]).not.toHaveProperty('1.courseId');
    await set(m.save, m.course, 'D');
    await submit(m.save);
    expect(sent[1]).toHaveProperty('1.courseId', 'D');
  });

  it.each([
    ['gets', undefined, 'C'],
    ['changes', 'C', 'D'],
  ])('is not overwritten when the item %s a course elsewhere while the form is open', async (_, before, after) => {
    const other: PlannerItem = { ...exam, itemId: 'O', type: 'task', title: 'Other' };
    const mine: PlannerItem = before === undefined ? exam : { ...exam, courseId: before };
    items = [mine, other];
    await show();
    await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${m.edit}: Final"]`)?.click());
    await set(m.save, m.title, 'Final exam');
    // The other item is gone, so the list loads again under the open form.
    items = [{ ...mine, courseId: after }];
    save = () => new Response(null, { status: 404 });
    await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${m.complete}: Other"]`)?.click());
    expect(field(m.save, m.course)?.value).toBe(after);
    sent = [];
    await submit(m.save);
    expect(sent).toEqual([['PATCH', { title: 'Final exam', dueAt: exam.dueAt, reminders: [] }]]);
  });

  it.each([
    ['is missing', () => new Response(null, { status: 404 })],
    ['cannot be reached', () => Promise.reject(new TypeError('offline'))],
    ['is malformed', () => Response.json({ courses: [null] })],
    ['never answers', () => new Promise<Response>(() => {})],
    ['has no courses', () => Response.json({ locale: 'en', courses: [] })],
  ])('is hidden when the catalogue %s, and both forms still save', async (_, answer) => {
    catalog = answer;
    await edit({ ...exam, courseId: 'C' });
    expect(field(m.save, m.course)).toBeUndefined();
    await submit(m.save);
    await fillNew('examDate');
    expect(field(m.add, m.course)).toBeUndefined();
    await submit(m.add);
    expect(sent).toEqual([['PATCH', expect.objectContaining({ title: 'Final' })], ['POST', expect.objectContaining({ type: 'examDate' })]]);
    for (const call of sent) expect(call).not.toHaveProperty('1.courseId');
  });

  it('appears when a slow catalogue arrives, and keeps what the student typed', async () => {
    let arrive: (r: Response) => void = () => {};
    catalog = () => new Promise((resolve) => (arrive = resolve));
    await fillNew('examDate');
    expect(field(m.add, m.course)).toBeUndefined();
    await act(async () => arrive(Response.json({ locale: 'en', courses })));
    expect(field(m.add, m.course)).toBeDefined();
    expect(field(m.add, m.title)?.value).toBe('Final');
  });
});
