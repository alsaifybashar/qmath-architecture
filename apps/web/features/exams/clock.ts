/**
 * The deadline as a point on this browser's monotonic clock, from the server's `remainingSec`: the server clock is
 * authoritative and the device clock may be wrong, so the `deadline` timestamp is never compared with `Date.now()`.
 */
export function endsAt(remainingSec: number, now: number = performance.now()): number {
  return now + Math.max(0, remainingSec) * 1000;
}

export function secondsLeft(end: number, now: number = performance.now()): number {
  return Math.max(0, Math.ceil((end - now) / 1000));
}

export function formatClock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** api.md §2.8: poll at 2, 4, 8 s, then every 30 s at most; give up after 5 minutes. */
export const POLL_LIMIT_MS = 5 * 60_000;

export function pollDelay(attempt: number): number {
  return Math.min(2_000 * 2 ** attempt, 30_000);
}
