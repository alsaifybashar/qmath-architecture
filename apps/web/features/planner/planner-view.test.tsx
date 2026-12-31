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
  let gate: Promise<void> | undefined;

  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name);
  const click = (name: string) =>
    act(async () => {
      const b = button(name);
      if (!b) throw new Error(`no button ${name}`);
      b.focus();
      b.click();
    });
  const said = () => document.querySelector('[aria-labelledby=qm-items] > [role=status]')?.textContent;
  const titles = () => [...document.querySelectorAll('.qm-planner-items strong')].map((t) => t.textContent);
  const show = () => act(async () => root.render(<PlannerView locale="en" />));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    items = [task(1), task(2)];
    sent = [];
    status = 200;
    gate = undefined;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/planner/v1/ical-feed') return Response.json({ exists: false });
      if (!url.startsWith('/api/planner/v1/items')) return new Response(null, { status: 503 });
      if (init?.method === undefined) return Response.json({ items });
      sent.push(`${init.method} ${url.replace('/api/planner/v1/items/', '')}`);
      await gate;
      if (status !== 200) return new Response(null, { status });
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (init.method === 'POST' && url.endsWith('/items')) return Response.json({ ...task(3), title: 'New' }, { status: 201 });
      return Response.json({ ...task(Number(/I(\d)/.exec(url)?.[1])), completed: url.endsWith('/complete') });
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

  const input = () => document.querySelector<HTMLInputElement>('.qm-planner-items form input');
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(), value);
      input()?.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it.each([
    ['another item', 2],
    ['the same item', 1],
  ])('keeps the form of %s, with its text and focus, when a late Save is answered', async (_name, next) => {
    let answer: () => void = () => undefined;
    gate = new Promise((resolve) => (answer = resolve));
    await show();
    await click(`${m.edit}: Task 1`);
    await click(m.save);
    await click(m.cancel);
    await click(`${m.edit}: Task ${next}`);
    await type('Typed');
    await act(async () => answer());
    expect(said()).toBe(m.did.saved('Task 1'));
    expect(input()?.value).toBe('Typed');
    expect(document.activeElement).toBe(input());
  });

  it('ignores the repeats of a held Enter in the list, but not other keys', async () => {
    await show();
    const press = (key: string, repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      button(`${m.edit}: Task 1`)?.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([press('Enter', false), press('Enter', true), press('a', true)]).toEqual([false, true, false]);
  });

  it('focuses the form that opens, not the button of the one that was closed before', async () => {
    await show();
    await click(`${m.edit}: Task 2`);
    await click(m.cancel);
    await click(`${m.edit}: Task 2`);
    await click(`${m.edit}: Task 1`);
    expect(input()?.value).toBe('Task 1');
    expect(document.activeElement).toBe(input());
  });

  it('closes the form of an item that is gone, says so, and moves the focus to the next row', async () => {
    await show();
    await click(`${m.edit}: Task 1`);
    items = [task(2)];
    status = 404;
    await click(m.save);
    expect(titles()).toEqual(['Task 2']);
    expect(said()).toBe(m.failed);
    expect(document.activeElement?.id).toBe('qm-item-I2');
  });

  it('says a failed Save once, in the form', async () => {
    status = 503;
    await show();
    await click(`${m.edit}: Task 1`);
    await click(m.save);
    expect(document.querySelector('.qm-planner-items [role=alert]')?.textContent).toBe(m.failed);
    expect(said()).toBe('');
    expect(document.activeElement).toBe(button(m.save));
  });

  const fillIn = async () => {
    const form = document.querySelector('.qm-planner-side form');
    const [title, due] = form?.querySelectorAll('input') ?? [];
    await act(async () => {
      for (const [el, value] of [[title, 'New'], [due, '2027-01-12T09:00']] as const) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
        el?.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    return form;
  };

  it('says an Add once, by the form, and keeps the focus on the button', async () => {
    await show();
    const form = await fillIn();
    await click(m.add);
    const saying = () => [...document.querySelectorAll('[role=status]')].filter((s) => s.textContent !== '');
    expect(saying().map((s) => s.textContent)).toEqual([m.did.added('New')]);
    expect(form?.contains(saying()[0] ?? null)).toBe(true);
    expect(document.activeElement).toBe(form?.querySelector('button[type=submit]'));
    await click(`${m.complete}: Task 1`);
    expect(saying().map((s) => s.textContent)).toEqual([m.did.done('Task 1')]);
  });

  it('says a failed Add once, in the form', async () => {
    status = 503;
    await show();
    const form = await fillIn();
    await click(m.add);
    expect(sent).toHaveLength(1);
    expect(form?.querySelector('[role=alert]')?.textContent).toBe(m.failed);
    expect(said()).toBe('');
  });

  it('has a form heading that the links to it can move the focus to', async () => {
    await show();
    expect(document.querySelector('a[href="#qm-new-item"]')).not.toBeNull();
    expect(document.getElementById('qm-new-item')?.tabIndex).toBe(-1);
  });
});
