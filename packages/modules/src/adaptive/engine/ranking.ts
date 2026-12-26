const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export const PROGRESS_DAYS = 90;

/** The progress series with today's mean mastery replacing any earlier point for the same date, last 90 days. */
export function appendProgress(
  series: readonly { date: string; mastery: number }[],
  date: string,
  mastery: number,
): { date: string; mastery: number }[] {
  return [...series.filter((p) => p.date !== date), { date, mastery: round4(mastery) }]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-PROGRESS_DAYS);
}

export interface TopicState {
  topicId: string;
  mastery: number;
  /** The date the topic returns, `YYYY-MM-DD` (review.ts); undefined before the first practice. */
  reviewOn: string | undefined;
}

export interface ContentItem {
  itemId: string;
  itemType: string;
  topicIds: readonly string[];
}

export interface Recommendation {
  itemType: string;
  itemId: string;
  reasonCode: 'WEAK_TOPIC' | 'REVIEW_DUE' | 'NEXT_LESSON';
  /** The topic an exercise is recommended for. */
  topicId?: string;
}

export const WEAK = 0.4;
export const STRONG = 0.7;
export const MAX_RECOMMENDATIONS = 10;
const NEXT_LESSONS = 3;

/**
 * Ranked "study next" items: an exercise for each weak topic (weakest first), then up to three lessons that introduce a
 * topic the student has not met, then an exercise for a strong topic whose review is due. A weak topic gets only an
 * exercise the student has not attempted, as a repeat is no evidence (ADR-0055); a review may repeat one. `hidden` items
 * (dismissed or snoozed) never come back. Every item appears once.
 */
export function rankRecommendations(
  topics: readonly TopicState[],
  items: readonly ContentItem[],
  hidden: ReadonlySet<string>,
  attempted: Pick<ReadonlySet<string>, 'has'>,
  today: string,
): Recommendation[] {
  const byId = (a: { itemId: string }, b: { itemId: string }) => a.itemId.localeCompare(b.itemId);
  const exercises = items.filter((i) => i.itemType === 'exercise').sort(byId);
  const lessons = items.filter((i) => i.itemType === 'lesson').sort(byId);
  const seen = new Set(topics.map((t) => t.topicId));
  const taken = new Set(hidden);
  const out: Recommendation[] = [];
  const take = (item: ContentItem | undefined, reasonCode: Recommendation['reasonCode'], topicId?: string) => {
    if (!item || out.length >= MAX_RECOMMENDATIONS) return;
    taken.add(item.itemId);
    out.push({ itemType: item.itemType, itemId: item.itemId, reasonCode, ...(topicId === undefined ? {} : { topicId }) });
  };
  const exerciseFor = (topicId: string, pool: readonly ContentItem[]) => pool.find((e) => !taken.has(e.itemId) && e.topicIds.includes(topicId));
  const unattempted = exercises.filter((e) => !attempted.has(e.itemId));

  const sorted = [...topics].sort((a, b) => a.mastery - b.mastery || a.topicId.localeCompare(b.topicId));
  for (const t of sorted.filter((t) => t.mastery < WEAK)) take(exerciseFor(t.topicId, unattempted), 'WEAK_TOPIC', t.topicId);
  const fresh = lessons.filter((l) => !taken.has(l.itemId) && l.topicIds.some((t) => !seen.has(t)));
  for (const l of fresh.slice(0, NEXT_LESSONS)) take(l, 'NEXT_LESSON');
  const due = topics
    .flatMap(({ topicId, mastery, reviewOn }) => (mastery >= STRONG && reviewOn !== undefined && reviewOn <= today ? [{ topicId, reviewOn }] : []))
    .sort((a, b) => a.reviewOn.localeCompare(b.reviewOn));
  for (const t of due) take(exerciseFor(t.topicId, unattempted) ?? exerciseFor(t.topicId, exercises), 'REVIEW_DUE', t.topicId);
  return out;
}
