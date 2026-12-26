const DAY_MS = 86_400_000;
const MAX_REVIEW_DAYS = 60;

/** The student's calendar date in Europe/Stockholm, `YYYY-MM-DD`. */
export const stockholmDate = (now: number): string => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

const ms = (at: string | Date) => new Date(at).getTime();
const dayOf = (at: string | Date) => Date.parse(stockholmDate(ms(at))) / DAY_MS;

export interface Practice {
  at: string;
  correct: boolean;
  /** The mastery after a first attempt. A repeat has none, as it is no evidence (ADR-0055). */
  mastery?: number;
}

/**
 * Days until a topic returns after a practice. A failure brings it back tomorrow. A success waits up to a week by mastery,
 * or twice the days the student has just proven to remember it, and never less than before: memory lasts longer after each
 * recall that was spaced out. So a repeat on the same day proves nothing: the student has just read the solution. A
 * practice older than the last one, delivered late, says nothing new. Days are calendar days, as in `reviewDate`.
 */
export function nextReviewDays(days: number, last: string | Date | null, { at, correct, mastery = 0 }: Practice): number {
  if (last !== null && ms(at) < ms(last)) return days;
  if (!correct) return 1;
  const remembered = last === null ? 0 : dayOf(at) - dayOf(last);
  return Math.min(MAX_REVIEW_DAYS, Math.max(days, Math.round(7 * mastery), 2 * remembered));
}

/** The Stockholm date the topic returns: calendar days, so an evening practice is due from the morning. */
export const reviewDate = (lastPractice: string | Date, days: number): string => new Date((dayOf(lastPractice) + days) * DAY_MS).toISOString().slice(0, 10);
