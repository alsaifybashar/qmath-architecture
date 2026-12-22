import type { NotificationsComponents } from '@qmath/contracts/api';
import { isLocale, type Locale } from '../../i18n/config';

export type Notification = NotificationsComponents['schemas']['Notification'];
export type InboxPage = NotificationsComponents['schemas']['InboxPage'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

/** The next page of `list`: items not already shown, so a repeated or overlapping page never duplicates a row. */
export function appendPage(list: readonly Notification[], page: readonly Notification[]): Notification[] {
  const seen = new Set(list.map((n) => n.notificationId));
  return [...list, ...page.filter((n) => !seen.has(n.notificationId))];
}

/** One same-origin call to the notifications module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api/notifications/v1${path}`, { ...init, credentials: 'same-origin', signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json().catch(() => undefined)) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Fired on `document` when notifications were marked as read, so the menu's unread count follows. */
export const INBOX_READ = 'qm:inbox-read';

async function marked(result: Promise<ApiResult<undefined>>): Promise<ApiResult<undefined>> {
  const r = await result;
  // 404: retention already removed it, so it no longer counts either.
  if (r.ok || r.status === 404) document.dispatchEvent(new Event(INBOX_READ));
  return r;
}

export const inboxApi = {
  page: (cursor?: string) => call<InboxPage>(`/inbox?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  // keepalive: the mark still lands when "Open" navigates away at once.
  read: (id: string) => marked(call(`/inbox/${encodeURIComponent(id)}/read`, { method: 'POST', keepalive: true })),
  readAll: () => marked(call('/inbox/read-all', { method: 'POST' })),
};

/**
 * The in-app href for a notification's `link`, or undefined. Only same-site paths are followed (never `//host` or a
 * scheme), and a path without a locale gets the student's.
 */
export function inboxHref(link: string | undefined, locale: Locale): string | undefined {
  if (!link?.startsWith('/') || link.startsWith('//') || /[\\\s]/.test(link)) return undefined;
  const first = link.split(/[/?#]/)[1] ?? '';
  return isLocale(first) ? link : `/${locale}${link}`;
}
