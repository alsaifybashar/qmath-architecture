'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Loads progress after hydration, beside the static content and never before it; `key` undefined waits. A failure stays undefined. */
export function useProgress<T>(key: string | undefined, load: (key: string) => Promise<T | undefined>): [T | undefined, Dispatch<SetStateAction<T | undefined>>] {
  const [progress, setProgress] = useState<T>();
  useEffect(() => {
    if (key === undefined) return;
    let live = true;
    void load(key).then((loaded) => {
      if (live) setProgress(loaded);
    });
    return () => {
      live = false;
    };
  }, [key, load]);
  return [progress, setProgress];
}
