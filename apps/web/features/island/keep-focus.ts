import { useCallback } from 'react';

/**
 * A ref for a part that can go while the keyboard focus is in it. The focus then moves to the element `id`, or to the start of the page.
 * On the part that goes, not on one around it: React can use an outer element again.
 */
export function useKeepFocus(id: string) {
  return useCallback(
    (part: HTMLElement | null) => () => {
      if (!part?.contains(document.activeElement)) return;
      // After React has put in what comes instead.
      queueMicrotask(() => (document.getElementById(id) ?? document.getElementById('qm-content'))?.focus({ preventScroll: true }));
    },
    [id],
  );
}
