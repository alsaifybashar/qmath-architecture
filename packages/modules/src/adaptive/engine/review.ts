const DAY_MS = 86_400_000;
const MAX_REVIEW_DAYS = 60;

/** The student's calendar date in Europe/Stockholm, `YYYY-MM-DD`. */
export const stockholmDate = (now: number): string => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

/** A date the student practised a topic. */
export interface PracticeDay {
  day: string;
  /** An exercise, or the topic's part of an exam, gave less than half of its points that date. */
  failed: boolean;
}

/**
 * The date a topic returns. After a failed date: the next day. Otherwise after up to a week by `mastery`, plus the days
 * between the first and the last right (not failed) date since then: the time the student has proven to remember it, so
 * each review done on time about doubles the wait. A right answer on a failed date proves nothing, as the student has just
 * read the solution. The order of `days` does not matter, so late events cannot change the result.
 */
export function reviewDate(days: readonly PracticeDay[], mastery: number): string {
  const failedOn = days.reduce((last, d) => (d.failed && d.day > last ? d.day : last), '');
  const right = days.map((d) => d.day).filter((day) => day > failedOn).sort();
  const first = Date.parse(right[0] ?? failedOn);
  const last = Date.parse(right.at(-1) ?? failedOn);
  const wait = right.length === 0 ? 1 : Math.min(MAX_REVIEW_DAYS, Math.max(1, Math.round(7 * mastery)) + (last - first) / DAY_MS);
  return new Date(last + wait * DAY_MS).toISOString().slice(0, 10);
}

/** The review date of each practised topic. One without a mastery value was only repeated (ADR-0055). */
export function reviewDates(days: readonly (PracticeDay & { topic_id: string })[], mastery: ReadonlyMap<string, number>): Map<string, string> {
  const byTopic = new Map<string, PracticeDay[]>();
  for (const d of days) byTopic.set(d.topic_id, [...(byTopic.get(d.topic_id) ?? []), d]);
  return new Map([...byTopic].map(([topicId, own]) => [topicId, reviewDate(own, mastery.get(topicId) ?? 0)]));
}
