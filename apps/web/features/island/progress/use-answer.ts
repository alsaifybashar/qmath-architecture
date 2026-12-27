import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFailure } from '../../../components/shell/sign-in-prompt';
import { call } from '../../exercises/api';
import { useStudy } from '../focus/store';

const LOAD_MS = 10_000;

export type Answer<T> = T | 'signedOut' | 'failed' | undefined;

/**
 * One read that can fail on its own. It is sent again when `version` changes, and a failure then keeps the answer before
 * it. After a return of what may be another student (`returns`) only a new answer is shown.
 */
export function useAnswer<T extends object>(path: string, on: boolean, version?: string): { answer: Answer<T>; busy: boolean; again: () => void } {
  const { returns = 0 } = useStudy();
  const [held, setHeld] = useState<{ answer: Answer<T>; returns: number }>();
  const [busy, setBusy] = useState(false);
  const newest = useRef(0);
  const load = useCallback(() => {
    const request = ++newest.current;
    if (!on) {
      setHeld(undefined);
      return setBusy(false);
    }
    setBusy(true);
    void call<T>(path, { signal: AbortSignal.timeout(LOAD_MS) }).then((r) => {
      if (request !== newest.current) return;
      const failure = r.ok ? undefined : loadFailure(r.problem.status);
      setHeld((last) => (failure === 'failed' && last?.returns === returns && typeof last.answer === 'object' ? last : { answer: r.ok ? r.body : failure, returns }));
      setBusy(false);
    });
  }, [path, on, returns]);
  useEffect(load, [load, version]);
  return { answer: held?.returns === returns ? held.answer : undefined, busy, again: load };
}
