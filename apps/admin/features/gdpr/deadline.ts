
type Req = { status: string; stuck?: boolean; requestedAt: string };

export type GdprState = 'open' | 'progress' | 'done' | 'cancelled' | 'overdue' | 'stuck';

/** GDPR Art. 12(3): answered within one month. The same day of the next month, or its last day when that month is shorter (31 Jan is due 28 Feb). A date that cannot be read gives `undefined`. */
export function deadlineOf(r: Req): string | undefined {
  const start = new Date(r.requestedAt);
  if (Number.isNaN(start.getTime())) return undefined;
  const due = new Date(start);
  due.setUTCDate(1);
  due.setUTCMonth(start.getUTCMonth() + 1);
  due.setUTCDate(Math.min(start.getUTCDate(), new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate()));
  return due.toISOString();
}

const closed = (r: Req) => r.status === 'COMPLETED' || r.status === 'CANCELLED';

/** Overdue wins over open and in progress; a stuck request is its own state because someone must act on it. */
export function stateOf(r: Req, now: number): GdprState {
  if (r.status === 'COMPLETED') return 'done';
  if (r.status === 'CANCELLED') return 'cancelled';
  if (r.stuck === true || r.status === 'STUCK') return 'stuck';
  const due = deadlineOf(r);
  if (due !== undefined && now > Date.parse(due)) return 'overdue';
  return r.status === 'PENDING_APPROVAL' ? 'open' : 'progress';
}

const RANK: Record<GdprState, number> = { overdue: 0, stuck: 1, open: 2, progress: 3, done: 4, cancelled: 4 };

/** Overdue and stuck first, then open ones by nearest deadline, then closed ones newest first. A copy; sorts the page it is given. */
export function sortRequests<T extends Req>(list: readonly T[], now: number): T[] {
  return [...list].sort((a, b) => {
    const [sa, sb] = [stateOf(a, now), stateOf(b, now)];
    if (RANK[sa] !== RANK[sb]) return RANK[sa] - RANK[sb];
    return closed(a) ? Date.parse(b.requestedAt) - Date.parse(a.requestedAt) : Date.parse(a.requestedAt) - Date.parse(b.requestedAt);
  });
}
