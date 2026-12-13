import type { NotificationsComponents } from '@qmath/contracts/api';
import { isLocale, type Locale } from '../../i18n/config';

export type Notification = NotificationsComponents['schemas']['Notification'];
export type InboxPage = NotificationsComponents['schemas']['InboxPage'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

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

export const inboxApi = {
  page: (cursor?: string) => call<InboxPage>(`/inbox?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  read: (id: string) => call<undefined>(`/inbox/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  readAll: () => call<undefined>('/inbox/read-all', { method: 'POST' }),
};

/**
 * The in-app href for a notification's `link`, or undefined. Only same-site paths are followed (never `//host` or a
 * scheme), and a path without a locale gets the student's.
 */
export function inboxHref(link: string | undefined, locale: Locale): string | undefined {
  if (!link?.startsWith('/') || link.startsWith('//') || link.includes('\\')) return undefined;
  const first = link.split('/')[1] ?? '';
  return isLocale(first) ? link : `/${locale}${link}`;
}
