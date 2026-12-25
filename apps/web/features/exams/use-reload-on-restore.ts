import { useEffect } from 'react';

/** Back can restore a page as it was left ("Starting…", "Submitting…"): load it again instead. */
export function useReloadOnRestore() {
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
}
