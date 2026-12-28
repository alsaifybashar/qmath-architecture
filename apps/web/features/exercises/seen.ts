'use client';
import { useEffect, useRef, type RefObject } from 'react';

/**
 * Whole seconds that the exercise has been on screen with the tab visible, from its first sight until `restart`. Idle time with
 * the tab open counts too: the server caps it at 3600. Without IntersectionObserver the count starts at mount.
 */
export function useSeenSeconds(target: RefObject<Element | null>) {
  const s = useRef({ total: 0, since: undefined as number | undefined, seen: false });
  const api = useRef({
    restart() {
      s.current.total = 0;
      s.current.since = s.current.seen && !document.hidden ? performance.now() : undefined;
    },
    read: () => Math.round((s.current.total + (s.current.since === undefined ? 0 : performance.now() - s.current.since)) / 1000),
  });
  useEffect(() => {
    const t = s.current;
    const see = () => {
      t.seen = true;
      t.since ??= document.hidden ? undefined : performance.now();
    };
    const change = () => {
      if (!document.hidden) return void (t.seen && (t.since ??= performance.now()));
      if (t.since !== undefined) t.total += performance.now() - t.since;
      t.since = undefined;
    };
    document.addEventListener('visibilitychange', change);
    const watcher = target.current && typeof IntersectionObserver === 'function' ? new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (see(), watcher?.disconnect())) : undefined;
    if (watcher && target.current) watcher.observe(target.current);
    else see();
    return () => {
      document.removeEventListener('visibilitychange', change);
      watcher?.disconnect();
    };
  }, [target]);
  return api.current;
}
