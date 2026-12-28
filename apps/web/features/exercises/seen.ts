'use client';
import { useEffect, useRef } from 'react';

/** Whole seconds that the page has been visible since `restart` last changed. The count stops while the tab is hidden. */
export function useSeenSeconds(restart: unknown): () => number {
  const seen = useRef({ total: 0, since: undefined as number | undefined });
  useEffect(() => {
    const s = seen.current;
    s.total = 0;
    s.since = document.hidden ? undefined : performance.now();
    const change = () => {
      if (!document.hidden) return void (s.since ??= performance.now());
      if (s.since !== undefined) s.total += performance.now() - s.since;
      s.since = undefined;
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, [restart]);
  return () => Math.round((seen.current.total + (seen.current.since === undefined ? 0 : performance.now() - seen.current.since)) / 1000);
}
