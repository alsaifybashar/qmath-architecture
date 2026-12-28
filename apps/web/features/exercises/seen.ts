'use client';
import { useEffect, useRef, type RefObject } from 'react';

/**
 * Whole seconds that the exercise has been on screen with the tab visible, from its first sight until `restart`. After a
 * restart the count waits for the exercise to be on screen again. Idle time with the tab open counts too: the server caps it
 * at 3600. Without IntersectionObserver the count runs from mount.
 */
export function useSeenSeconds(target: RefObject<Element | null>) {
  const s = useRef({ total: 0, since: undefined as number | undefined, seen: false });
  const arm = useRef<() => void>(() => {});
  const api = useRef({
    restart() {
      s.current.total = 0;
      s.current.seen = false;
      s.current.since = undefined;
      arm.current();
    },
    read: () => Math.round((s.current.total + (s.current.since === undefined ? 0 : performance.now() - s.current.since)) / 1000),
  });
  useEffect(() => {
    const t = s.current;
    let watcher: IntersectionObserver | undefined;
    const see = () => {
      t.seen = true;
      t.since ??= document.hidden ? undefined : performance.now();
    };
    arm.current = () => {
      watcher?.disconnect();
      const el = target.current;
      if (el && typeof IntersectionObserver === 'function') {
        watcher = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (see(), watcher?.disconnect()));
        watcher.observe(el);
      } else see();
    };
    const change = () => {
      if (!document.hidden) return void (t.seen && (t.since ??= performance.now()));
      if (t.since !== undefined) t.total += performance.now() - t.since;
      t.since = undefined;
    };
    document.addEventListener('visibilitychange', change);
    arm.current();
    return () => {
      document.removeEventListener('visibilitychange', change);
      watcher?.disconnect();
    };
  }, [target]);
  return api.current;
}
