import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFailure } from '../../../components/shell/sign-in-prompt';
import { call } from '../../exercises/api';

const LOAD_MS = 10_000;

export type Answer<T> = T | 'signedOut' | 'failed' | undefined;

/**
 * One read that can fail on its own. It is sent again when `version` changes, and a failure then keeps the answer before
 * it. Turning `on` off forgets the answer: it can belong to the student before.
 */
export function useAnswer<T extends object>(path: string, on: boolean, version?: string): { answer: Answer<T>; busy: boolean; again: () => void } {
  const [answer, setAnswer] = useState<Answer<T>>();
  const [busy, setBusy] = useState(false);
  const newest = useRef(0);
  const load = useCallback(() => {
    const request = ++newest.current;
    if (!on) {
      setAnswer(undefined);
      return setBusy(false);
    }
    setBusy(true);
    void call<T>(path, { signal: AbortSignal.timeout(LOAD_MS) }).then((r) => {
      if (request !== newest.current) return;
      const failure = r.ok ? undefined : loadFailure(r.problem.status);
      setAnswer((last) => (r.ok ? r.body : failure === 'failed' && typeof last === 'object' ? last : failure));
      setBusy(false);
    });
  }, [path, on]);
  useEffect(load, [load, version]);
  return { answer, busy, again: load };
}
