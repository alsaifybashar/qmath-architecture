/** GDPR Art. 12(3): a data subject's request is answered within one month; we plan with 30 days from the request. */
export const DEADLINE_DAYS = 30;
const DAY = 86_400_000;

type Req = { status: string; stuck?: boolean; requestedAt: string };

export type GdprState = 'open' | 'progress' | 'done' | 'cancelled' | 'overdue' | 'stuck';

export const deadlineOf = (r: Req): string => new Date(Date.parse(r.requestedAt) + DEADLINE_DAYS * DAY).toISOString();

const closed = (r: Req) => r.status === 'COMPLETED' || r.status === 'CANCELLED';

/** Overdue wins over open and in progress; a stuck request is its own state because someone must act on it. */
export function stateOf(r: Req, now: number): GdprState {
  if (r.status === 'COMPLETED') return 'done';
  if (r.status === 'CANCELLED') return 'cancelled';
  if (r.stuck === true || r.status === 'STUCK') return 'stuck';
  if (now > Date.parse(deadlineOf(r))) return 'overdue';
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
