// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlannerItem } from './api';
import { plannerMessages } from './messages';
import { PlannerView } from './planner-view';

const m = plannerMessages('en');
const task = (n: number): PlannerItem => ({ itemId: `I${n}`, type: 'task', title: `Task ${n}`, dueAt: `2027-01-0${n}T09:00:00.000Z`, reminders: [], completed: false });

describe('the list of the planner', () => {
  let root: Root;
  let items: PlannerItem[];
  let sent: string[];
  let status: number;

  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
  const click = (name: string) =>
    act(async () => {
      const b = button(name);
      if (!b) throw new Error(`no button ${name}`);
      b.focus();
      b.click();
    });
  const said = () => document.querySelector('.qm-planner-panel > [role=status]')?.textContent;
  const titles = () => [...document.querySelectorAll('.qm-planner-items strong')].map((t) => t.textContent);
  const show = () => act(async () => root.render(<PlannerView locale="en" />));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    items = [task(1), task(2)];
    sent = [];
    status = 200;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!url.startsWith('/api/planner/v1/items')) return new Response(null, { status: 503 });
      if (init?.method === undefined) return Response.json({ items });
      sent.push(`${init.method} ${url.replace('/api/planner/v1/items/', '')}`);
      if (status !== 200) return new Response(null, { status });
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      return Response.json({ ...task(1), completed: url.endsWith('/complete') });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('marks an item as done, says so, and moves the focus to the next row', async () => {
    await show();
    await click(`${m.complete}: Task 1`);
    expect(sent).toEqual(['POST I1/complete']);
    expect(document.getElementById('qm-item-I1')?.dataset.completed).toBe('true');
    expect(button(`${m.complete}: Task 1`)).toBeUndefined();
    expect(said()).toBe(m.did.done('Task 1'));
    expect(document.activeElement?.id).toBe('qm-item-I2');
  });

  it('takes a deleted row away, says so, and moves the focus to a neighbour, then to the heading', async () => {
    await show();
    await click(`${m.remove}: Task 1`);
    expect(sent).toEqual(['DELETE I1']);
    expect(titles()).toEqual(['Task 2']);
    expect(said()).toBe(m.did.deleted('Task 1'));
    expect(document.activeElement?.id).toBe('qm-item-I2');
    await click(`${m.remove}: Task 2`);
    expect(titles()).toEqual([]);
    expect(document.activeElement?.id).toBe('qm-items');
  });

  it('keeps the row and the focus when a delete fails', async () => {
    status = 503;
    await show();
    await click(`${m.remove}: Task 1`);
    expect(titles()).toEqual(['Task 1', 'Task 2']);
    expect(said()).toBe(m.failed);
    expect(document.activeElement).toBe(button(`${m.remove}: Task 1`));
  });

  it('moves the focus into the edit form, and back to Edit after Cancel and after Save', async () => {
    await show();
    for (const close of [m.cancel, m.save]) {
      await click(`${m.edit}: Task 1`);
      expect(document.activeElement).toBe(document.querySelector('.qm-planner-items form input'));
      await click(close);
      expect(document.activeElement).toBe(button(`${m.edit}: Task 1`));
    }
    expect(sent).toEqual(['PATCH I1']);
    expect(said()).toBe(m.did.saved('Task 1'));
  });

  it('has a form heading that the links to it can move the focus to', async () => {
    await show();
    expect(document.querySelector('a[href="#qm-new-item"]')).not.toBeNull();
    expect(document.getElementById('qm-new-item')?.tabIndex).toBe(-1);
  });
});
