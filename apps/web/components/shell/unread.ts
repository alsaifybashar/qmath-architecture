import type { NotificationsComponents } from '@qmath/contracts/api';
import { INBOX_READ, call } from '../../features/inbox/api';

type UnreadCount = NotificationsComponents['schemas']['UnreadCount'];

export const UNREAD_REFRESH_MS = 5 * 60_000;

/**
 * Reports the unread count now, when the tab becomes visible, after notifications are marked as read, and every five
 * minutes while visible (notifications.yaml). A failed call reports nothing, so the last count stays. Signed out ends
 * the watch. Returns the cleanup.
 */
export function watchUnread(report: (unread: number) => void, fetchImpl: typeof fetch = fetch): () => void {
  let live = true;
  let latest = 0;
  const load = async () => {
    if (document.visibilityState !== 'visible') return;
    const request = ++latest;
    const r = await call<UnreadCount | undefined>('/inbox/unread-count', {}, fetchImpl);
    if (!live || request !== latest) return;
    if (r.ok) report(r.body?.unread ?? 0);
    else if (r.status === 401) {
      report(0);
      stop();
    }
  };
  const refresh = () => void load();
  const timer = setInterval(refresh, UNREAD_REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
  document.addEventListener(INBOX_READ, refresh);
  const stop = () => {
    live = false;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', refresh);
    document.removeEventListener(INBOX_READ, refresh);
  };
  refresh();
  return stop;
}
