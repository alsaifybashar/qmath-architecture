'use client';

import { useEffect, useState } from 'react';
import { loadBundle, type Loaded } from './bundles';

/** Loads one static bundle after hydration; `path` undefined waits (for a path that comes from another bundle). */
export function useBundle<T>(path: string | undefined, guard: (v: unknown) => v is T): Loaded<T> {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  useEffect(() => {
    if (path === undefined) return;
    let live = true;
    setLoaded({ state: 'loading' });
    void loadBundle(path, guard).then((result) => {
      if (live) setLoaded(result);
    });
    return () => {
      live = false;
    };
  }, [path, guard]);
  return loaded;
}
