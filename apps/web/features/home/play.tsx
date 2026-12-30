'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Calls `start` once, when `el` comes into view. Never for a visitor who asked for less motion. */
export function whenSeen(el: Element, start: () => void): (() => void) | undefined {
  if (typeof IntersectionObserver !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  const watcher = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      watcher.disconnect();
      start();
    },
    { threshold: 0.5 },
  );
  watcher.observe(el);
  return () => watcher.disconnect();
}

/** Plays the CSS animation of the drawing inside once it is seen. Without script or with reduced motion the drawing is simply finished. */
export function Play({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = whenSeen(el, () => {
      el.dataset.play = 'go';
    });
    if (stop) el.dataset.play = 'wait';
    return stop;
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
