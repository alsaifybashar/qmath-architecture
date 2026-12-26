const DAY_MS = 86_400_000;
const MAX_REVIEW_DAYS = 60;

/**
 * Days until a topic returns, after a practice `sinceDays` after the one before it. A failure brings it back tomorrow. A
 * success waits up to a week by mastery, or twice the time the student has just proven to remember it, and never less than
 * before: memory lasts longer after each recall that was spaced out. A repeat within a day proves nothing, as the student
 * has just read the solution, and an event older than the last practice says nothing new; both keep the interval.
 */
export function nextReviewDays(days: number, sinceDays: number, mastery: number, correct: boolean, repeat: boolean): number {
  if (sinceDays < 0) return days;
  if (!correct) return 1;
  if (repeat && sinceDays < 1) return days;
  return Math.min(MAX_REVIEW_DAYS, Math.max(days, Math.round(7 * mastery), Math.round(2 * sinceDays)));
}

export const daysBetween = (from: string | Date, to: string): number => (Date.parse(to) - new Date(from).getTime()) / DAY_MS;

/** The student's calendar date in Europe/Stockholm, `YYYY-MM-DD`. */
export const stockholmDate = (now: number): string => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

/** The Stockholm date the topic returns: calendar days, so an evening practice is due from the morning. */
export const reviewDate = (lastPractice: string | Date, days: number): string =>
  new Date(Date.parse(stockholmDate(new Date(lastPractice).getTime())) + days * DAY_MS).toISOString().slice(0, 10);
