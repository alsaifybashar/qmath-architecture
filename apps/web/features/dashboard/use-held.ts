'use client';

import { useEffect, useState, type RefObject } from 'react';

/** `value`, but a change waits while the pointer or the focus is in `area`, so nothing is swapped under the student. The first value never waits, and neither does undefined: what was shown is then not true any more. */
export function useHeld<T>(value: T, area: RefObject<HTMLElement | null>): T {
  const [shown, setShown] = useState<T>(value);
  useEffect(() => {
    if (Object.is(value, shown)) return;
    const apply = () => {
      const el = area.current;
      // A touch screen keeps :hover on what was tapped last.
      const pointed = el?.matches(':hover') === true && window.matchMedia('(hover: hover)').matches;
      if (shown === undefined || value === undefined || !el || !(pointed || el.contains(document.activeElement))) setShown(() => value);
    };
    apply();
    // After the event, when the focus or the pointer has reached its next place.
    const left = () => setTimeout(apply);
    document.addEventListener('focusout', left);
    document.addEventListener('pointerout', left);
    return () => {
      document.removeEventListener('focusout', left);
      document.removeEventListener('pointerout', left);
    };
  }, [value, shown, area]);
  return shown;
}
