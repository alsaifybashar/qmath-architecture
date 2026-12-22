import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxApi } from '../../features/inbox/api';
import { shellMessages } from './messages';
import { UNREAD_REFRESH_MS, watchUnread } from './unread';

vi.mock('next/navigation', () => ({ usePathname: () => '/sv/dashboard' }));
const { UnreadBadge } = await import('./app-nav');

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const answer = (status: number, body?: unknown) => async () => new Response(body === undefined ? null : JSON.stringify(body), { status });
const settle = () => vi.advanceTimersByTimeAsync(0);
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  page.visibilityState = 'visible';
  vi.stubGlobal('document', page);
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('watchUnread', () => {
  it('counts at once, every five minutes and when the tab is shown again, but not while hidden', async () => {
    const fetchImpl = vi.fn<typeof fetch>(answer(200, { unread: 3 }));
    const report = vi.fn();
    stop = watchUnread(report, fetchImpl);
    await settle();
    expect(report).toHaveBeenLastCalledWith(3);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/notifications/v1/inbox/unread-count');
    await vi.advanceTimersByTimeAsync(UNREAD_REFRESH_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    page.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(UNREAD_REFRESH_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('counts again after notifications are marked as read, not after a failed mark', async () => {
    const fetchImpl = vi.fn<typeof fetch>(answer(200, { unread: 1 }));
    stop = watchUnread(vi.fn(), fetchImpl);
    await settle();
    vi.stubGlobal('fetch', vi.fn(answer(503)));
    await inboxApi.readAll();
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(answer(204)));
    await inboxApi.read('N');
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('counts again when the marked notification is already gone', async () => {
    const fetchImpl = vi.fn<typeof fetch>(answer(200, { unread: 1 }));
    stop = watchUnread(vi.fn(), fetchImpl);
    await settle();
    vi.stubGlobal('fetch', vi.fn(answer(404)));
    await inboxApi.read('N');
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('ignores an older count that arrives after a newer one', async () => {
    const waiting: ((r: Response) => void)[] = [];
    const report = vi.fn();
    stop = watchUnread(report, vi.fn<typeof fetch>(() => new Promise((resolve) => waiting.push(resolve))));
    page.dispatchEvent(new Event('visibilitychange'));
    waiting[1]?.(await answer(200, { unread: 1 })());
    await settle();
    waiting[0]?.(await answer(200, { unread: 2 })());
    await settle();
    expect(report.mock.calls).toEqual([[1]]);
  });

  it('keeps the last count when a call fails', async () => {
    const report = vi.fn();
    stop = watchUnread(report, vi.fn<typeof fetch>(answer(503)));
    await settle();
    expect(report).not.toHaveBeenCalled();
  });

  it('stops asking once signed out, and after cleanup', async () => {
    const signedOut = vi.fn<typeof fetch>(answer(401));
    const report = vi.fn();
    stop = watchUnread(report, signedOut);
    await vi.advanceTimersByTimeAsync(3 * UNREAD_REFRESH_MS);
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenLastCalledWith(0);
    const late = vi.fn();
    watchUnread(late, vi.fn<typeof fetch>(answer(200, { unread: 5 })))();
    await settle();
    expect(late).not.toHaveBeenCalled();
  });
});

describe('UnreadBadge', () => {
  it('names the full number for any count, and shortens only what is shown', () => {
    const badge = (count: number) => renderToStaticMarkup(createElement(UnreadBadge, { count, label: shellMessages('sv').unread }));
    expect(badge(1)).toContain('aria-label="olästa: 1">1<');
    expect(badge(120)).toContain('aria-label="olästa: 120">99+<');
  });
});
