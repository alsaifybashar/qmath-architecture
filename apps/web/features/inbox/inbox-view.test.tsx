// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from './api';
import { InboxView } from './inbox-view';
import { inboxMessages } from './messages';

const m = inboxMessages('en');
const row = (n: number, read = false) =>
  ({ notificationId: `N${n}`, title: { en: `Title ${n}`, sv: '' }, body: { en: 'Text', sv: '' }, createdAt: '2027-01-01T10:00:00.000Z', read }) as unknown as Notification;

describe('the inbox', () => {
  let root: Root;
  let pages: Record<string, { items: Notification[]; nextCursor?: string }>;
  let posts: string[];
  let status: number;
  let gate: Promise<void> | undefined;

  const buttons = (name: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent === name);
  const click = (name: string) =>
    act(async () => {
      const [button] = buttons(name);
      if (!button) throw new Error(`no button ${name}`);
      button.focus();
      button.click();
    });
  const said = () => document.querySelector('.qm-inbox > [role=status]')?.textContent;
  const rows = () => [...document.querySelectorAll<HTMLElement>('.qm-inbox-list > li')];
  const unread = () => rows().filter((r) => r.dataset.read === 'false').length;
  const show = () => act(async () => root.render(<InboxView locale="en" />));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    pages = { '': { items: [row(1), row(2)] } };
    posts = [];
    status = 204;
    gate = undefined;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(url);
        await gate;
        return new Response(null, { status });
      }
      if (status === 503) return new Response(null, { status });
      return Response.json(pages[new URL(url, 'http://x').searchParams.get('cursor') ?? '']);
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('reads a row from left to right: the text, the date, "Open", "Mark as read"', async () => {
    pages = { '': { items: [{ ...row(1), link: '/planner' }, row(2, true)] } };
    await show();
    const parts = rows().map((r) => [...r.querySelectorAll('h2, h2 + p, time, a, button')].map((e) => (e.localName === 'time' ? 'time' : e.textContent?.trim())));
    expect(document.getElementById(rows()[0]?.querySelector('a')?.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Title 1');
    expect(parts).toEqual([[`${m.unread} Title 1`, 'Text', 'time', m.open, m.markRead], ['Title 2', 'Text', 'time']]);
  });

  it('marks one as read, says so, and keeps the focus in its row', async () => {
    await show();
    await click(m.markRead);
    expect(posts).toEqual(['/api/notifications/v1/inbox/N1/read']);
    expect(unread()).toBe(1);
    expect(said()).toBe(m.didRead);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('marks all as read, says so, and moves the focus to the list', async () => {
    await show();
    await click(m.markAllRead);
    expect(posts).toEqual(['/api/notifications/v1/inbox/read-all']);
    expect(unread()).toBe(0);
    expect(buttons(m.markAllRead)).toEqual([]);
    expect(said()).toBe(m.didReadAll);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('keeps the rows unread and the focus on the button when the request fails', async () => {
    await show();
    status = 503;
    await click(m.markRead);
    expect(unread()).toBe(2);
    expect(said()).toBe(m.failed);
    expect(document.activeElement).toBe(buttons(m.markRead)[0]);
  });

  it('leaves the focus alone when the student has moved on before the answer', async () => {
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => (open = resolve));
    await show();
    await click(m.markRead);
    const other = buttons(m.markRead)[1];
    other?.focus();
    await act(async () => open());
    expect(unread()).toBe(1);
    expect(document.activeElement).toBe(other);
  });

  it.each([
    ['the first row', { items: [row(1)] }, () => rows()[0]],
    ['the page heading when there are none', { items: [] }, () => document.querySelector('h1')],
  ])('keeps the focus on "Try again" while it fails, then moves it to %s', async (_name, page, target) => {
    const h1 = document.body.appendChild(document.createElement('h1'));
    [h1.id, h1.tabIndex] = ['qm-inbox', -1];
    pages = { '': page };
    status = 503;
    await show();
    await click(m.retry);
    expect(document.activeElement).toBe(buttons(m.retry)[0]);
    status = 204;
    await click(m.retry);
    expect(buttons(m.retry)).toEqual([]);
    expect(document.activeElement).toBe(target());
  });

  it('shows older ones, says how many, and moves the focus to the first of them', async () => {
    pages = { '': { items: [row(1), row(2)], nextCursor: 'c' }, c: { items: [row(2), row(3)] } };
    await show();
    await click(m.more);
    expect(rows()).toHaveLength(3);
    expect(buttons(m.more)).toEqual([]);
    expect(said()).toBe(m.didLoad(1));
    expect(document.activeElement).toBe(rows()[2]);
  });
});
