import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFailure } from '../../../components/shell/sign-in-prompt';
import { call } from '../../exercises/api';

const LOAD_MS = 10_000;

export type Answer<T> = T | 'signedOut' | 'failed' | undefined;

/** One read that can fail on its own. Not sent while `on` is false, and sent again when `version` changes. */
export function useAnswer<T extends object>(path: string, on: boolean, version?: string): { answer: Answer<T>; busy: boolean; again: () => void } {
  const [answer, setAnswer] = useState<Answer<T>>();
  const [busy, setBusy] = useState(false);
  const newest = useRef(0);
  const load = useCallback(() => {
    if (!on) return;
    const request = ++newest.current;
    setBusy(true);
    void call<T>(path, { signal: AbortSignal.timeout(LOAD_MS) }).then((r) => {
      if (request !== newest.current) return;
      setAnswer(r.ok ? r.body : loadFailure(r.problem.status));
      setBusy(false);
    });
  }, [path, on]);
  useEffect(load, [load, version]);
  return { answer, busy, again: load };
}
