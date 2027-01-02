'use client';

import type { GamificationComponents } from '@qmath/contracts/api';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useShown } from '../../components/shell/module-status';
import { POLICY_VERSION } from '../consent/consent';
import { call } from '../exercises/api';

export type Presence = GamificationComponents['schemas']['Presence'];

export const REPORT_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

const put = <T>(path: string, body: object) => call<T>(`/gamification/v1${path}`, { method: 'PUT', body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });

/**
 * Says that the student is on the course: now, and every 5 minutes while the tab is visible (ADR-0070). Undefined `courseId`
 * says nothing. A failure is never retried before the next turn.
 */
export function usePresence(courseId: string | undefined) {
  const [presence, setPresence] = useState<Presence>();
  const [failed, setFailed] = useState(false);
  const newest = useRef(0);
  const report = useCallback(async () => {
    if (courseId === undefined) return;
    const turn = ++newest.current;
    const r = await put<Presence>('/presence', { courseId });
    if (turn !== newest.current) return;
    setFailed(!r.ok);
    if (r.ok) setPresence(r.body);
  }, [courseId]);
  useEffect(() => {
    let last = -Infinity;
    const due = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < REPORT_MS) return;
      last = Date.now();
      void report();
    };
    due();
    const timer = setInterval(due, REPORT_MS);
    document.addEventListener('visibilitychange', due);
    return () => {
      newest.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', due);
    };
  }, [report]);
  /** False when the choice was not saved. */
  const share = useCallback(
    async (on: boolean) => {
      const saved = (await put('/presence/sharing', { share: on, policyVersion: POLICY_VERSION })).ok;
      if (saved) {
        setPresence((p) => p && { ...p, sharing: on });
        await report();
      }
      return saved;
    },
    [report],
  );
  /** `presence` is the last answer, also after a failure: the student can always take the choice back. */
  return { presence, failed, share };
}

/** For pages of a course without the map. Shows nothing. */
export function StudyPresence({ courseId }: { courseId: string }) {
  usePresence(useShown('gamification') ? courseId : undefined);
  return null;
}
