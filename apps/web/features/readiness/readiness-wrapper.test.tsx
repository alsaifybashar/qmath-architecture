// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import type { PlannerItem } from '../planner/api';
import { readinessMessages } from './messages';
import { Readiness } from './readiness';

const m = readinessMessages('en');
const course = { courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Limits' }] };
const search = { lessons: [{ lessonId: 'L1', courseId: 'C', title: 'About limits', premium: false, topics: ['Limits'], headings: [] }] };
const exam: PlannerItem = { itemId: 'I', type: 'examDate', title: 'Final', dueAt: new Date(2027, 0, 12, 9).toISOString(), reminders: [], completed: false };

describe('Readiness', () => {
  let root: Root;
  let items: PlannerItem[];
  let patch: () => Response;
  let topic: object;
  const calls: string[] = [];
  const text = () => document.body.textContent;
  const show = async (modules: object = {}) => {
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}><Readiness locale="en" /></ModuleStatusContext>));
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  };
  const submit = () => act(async () => document.querySelector('form')?.requestSubmit());

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 10, 23, 0) });
    items = [exam];
    topic = course;
    calls.length = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]}`);
      if (url.endsWith('/catalog.json')) return Response.json({ locale: 'en', courses: [topic] });
      if (url.endsWith('/search.json')) return Response.json(search);
      if (init?.method === 'PATCH') return patch();
      return Response.json({ items: url.includes('/planner/') ? items : [] });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('saves the chosen course, shows its topics and moves the focus to the heading', async () => {
    patch = () => Response.json({ ...exam, courseId: 'C', dueAt: new Date(2027, 0, 15, 9).toISOString() });
    await show();
    await submit();
    expect(calls).toContain('PATCH /api/planner/v1/items/I');
    expect(text()).toContain('5 days left');
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/en/practice/C/T1');
    expect(document.activeElement?.id).toBe('qm-readiness');
  });

  it('keeps the form and says so when the save fails', async () => {
    patch = () => new Response(null, { status: 503 });
    await show();
    await submit();
    expect(document.querySelector('[role=alert]')?.textContent).toBe(m.saveFailed);
    expect(document.querySelector('form button')?.hasAttribute('disabled')).toBe(false);
  });

  it('loads again when the exam was deleted elsewhere', async () => {
    patch = () => new Response(null, { status: 404 });
    await show();
    items = [];
    await submit();
    expect(text()).toContain(m.addExam);
  });

  it('says so when the planner does not find an exam that it still lists', async () => {
    patch = () => new Response(null, { status: 404 });
    await show();
    await submit();
    expect(document.querySelector('[role=alert]')?.textContent).toBe(m.saveFailed);
  });

  it('does not call adaptive in maintenance, and keeps the days left', async () => {
    items = [{ ...exam, courseId: 'C' }];
    await show({ adaptive: { maintenance: true } });
    expect(calls.filter((c) => c.includes('/api/'))).toEqual(['GET /api/planner/v1/items']);
    expect(text()).toContain('2 days left');
    expect(text()).toContain(m.topicsUnavailable);
  });

  it('calls nothing with the planner in maintenance and says so, and is not there when it is switched off', async () => {
    await show({ planner: { maintenance: true } });
    expect(calls).toEqual([]);
    expect(text()).toContain(m.examUnavailable);
    await show({ planner: { enabled: false } });
    expect(calls).toEqual([]);
    expect(text()).toBe('');
  });

  it('counts again when the tab comes back, and drops an exam that has passed', async () => {
    await show();
    vi.setSystemTime(new Date(2027, 0, 11, 8));
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(text()).toContain(`1 ${m.daysLeft(1)}`);
    items = [];
    vi.setSystemTime(new Date(2027, 0, 13, 8));
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(text()).toContain(m.addExam);
  });

  it('links a topic without an exercise to its first lesson, and asks for the lessons only then', async () => {
    items = [{ ...exam, courseId: 'C' }];
    await show();
    expect(calls).not.toContain('GET /content/v1/en/search.json');
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    topic = { ...course, topics: [{ topicId: 'T1', title: 'Limits', hasExercises: false }] };
    await show();
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/en/courses/C/lessons/L1');
  });
});
