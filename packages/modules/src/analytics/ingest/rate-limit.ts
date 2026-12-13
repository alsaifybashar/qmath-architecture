import type { DropReason, RawEvent } from '../domain/ingest.js';

export interface RateLimit {
  events: number;
  windowMs: number;
}

/** A client flushes at most 50 events every 15 s (README §5.5); 300 a minute leaves room for visibilitychange flushes and one retry. */
export const BEACON_LIMIT: RateLimit = { events: 300, windowMs: 60_000 };
const MAX_KEYS = 10_000;

export interface Limited {
  rows: RawEvent[];
  dropped: Partial<Record<DropReason | 'rate_limited', number>>;
}

/**
 * Fixed-window event budget per verified `qm:uid`. Events over the budget are dropped as `rate_limited`, never refused,
 * because the route always answers 202 (api.md §4.5). Rows are trimmed before the insert, so a flood costs no writes.
 * shortcut: the budget is per function instance, so N warm instances allow N times the limit; move it to a Postgres
 * counter if analytics_events_dropped_total{rate_limited} stays at zero while events_raw grows abnormally per pseudonym.
 */
export function createRateLimiter(limit: RateLimit = BEACON_LIMIT, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; used: number }>();

  return (key: string, filtered: Limited): Limited => {
    const t = now();
    let w = windows.get(key);
    if (!w || t - w.start >= limit.windowMs) {
      if (!w && windows.size >= MAX_KEYS) {
        for (const [k, old] of windows) if (t - old.start >= limit.windowMs) windows.delete(k);
        // Still full: every key is live. Evict the oldest rather than grow without bound.
        if (windows.size >= MAX_KEYS) windows.delete(windows.keys().next().value as string);
      }
      w = { start: t, used: 0 };
      windows.delete(key);
      windows.set(key, w);
    }
    const allowed = Math.min(filtered.rows.length, limit.events - w.used);
    w.used += allowed;
    const over = filtered.rows.length - allowed;
    if (over === 0) return filtered;
    return {
      rows: filtered.rows.slice(0, allowed),
      dropped: { ...filtered.dropped, rate_limited: (filtered.dropped.rate_limited ?? 0) + over },
    };
  };
}
