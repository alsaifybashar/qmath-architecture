import type { Difficulty } from '@qmath/contracts/events/difficulty';
import { levelRank, MISSES_FOR_EASIER, STRONG, targetLevel, WEAK } from '../domain/level.js';
import { inStudyOrder, type TopicLinks } from './topic-links.js';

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
  /** The run of wrong first answers on the topic (LRN-60). Absent counts as 0. */
  misses?: number;
  /** The date the topic returns, `YYYY-MM-DD` (review.ts); undefined before the first practice. */
  reviewOn: string | undefined;
}

/** A published exercise. */
export interface ContentItem {
  itemId: string;
  topicIds: readonly string[];
  /** Absent counts as medium. */
  difficulty?: Difficulty | null;
}

export interface Recommendation {
  itemType: 'exercise';
  itemId: string;
  /** `EARLIER_TOPIC`: weak, and another weak topic builds on it. `LESSON_FIRST`: two misses in a row and no easy exercise left, though others have a level; `EARLIER_TOPIC` wins when both apply. */
  reasonCode: 'WEAK_TOPIC' | 'EARLIER_TOPIC' | 'REVIEW_DUE' | 'LESSON_FIRST';
  /** The topic the exercise is recommended for. */
  topicId: string;
}

export { STRONG, WEAK };
export const MAX_RECOMMENDATIONS = 10;

/**
 * Ranked "study next" items: an exercise for each weak topic (weakest first, but after the weak topics that it builds on),
 * then one for a strong topic whose review is due. A weak topic gets only an exercise the student has not attempted, as a repeat is no evidence (ADR-0055); a review
 * may repeat one. Of a topic's exercises the one at the level that fits its mastery leads (`targetLevel`); after two misses in a row it is
 * easy, and when no easy one is left the reason says that the lesson explains the topic (LRN-60). `hidden` items (dismissed or snoozed) never come back. Every item appears once. The next lesson is not
 * decided here: the dashboard takes the first unfinished one of the static outline.
 */
export function rankRecommendations(
  topics: readonly TopicState[],
  items: readonly ContentItem[],
  hidden: ReadonlySet<string>,
  attempted: Pick<ReadonlySet<string>, 'has'>,
  today: string,
  links: TopicLinks,
): Recommendation[] {
  const exercises = [...items].sort((a, b) => a.itemId.localeCompare(b.itemId));
  const taken = new Set(hidden);
  const out: Recommendation[] = [];
  const take = (item: ContentItem | undefined, reasonCode: Recommendation['reasonCode'], topicId: string) => {
    if (!item || out.length >= MAX_RECOMMENDATIONS) return;
    taken.add(item.itemId);
    out.push({ itemType: 'exercise', itemId: item.itemId, reasonCode, topicId });
  };
  const level = new Map(topics.map((t) => [t.topicId, targetLevel(t.mastery, t.misses ?? 0)]));
  const exerciseFor = (topicId: string, pool: readonly ContentItem[]) => {
    const target = level.get(topicId) ?? 'medium';
    return pool
      .filter((e) => !taken.has(e.itemId) && e.topicIds.includes(topicId))
      .reduce<ContentItem | undefined>((best, e) => (best === undefined || levelRank(e.difficulty, target) < levelRank(best.difficulty, target) ? e : best), undefined);
  };
  const unattempted = exercises.filter((e) => !attempted.has(e.itemId));

  const sorted = [...topics].sort((a, b) => a.mastery - b.mastery || a.topicId.localeCompare(b.topicId));
  const weak = sorted.filter((t) => t.mastery < WEAK).map((t) => t.topicId);
  const missed = new Set(topics.filter((t) => (t.misses ?? 0) >= MISSES_FOR_EASIER).map((t) => t.topicId));
  for (const { topicId, before } of inStudyOrder(weak, links)) {
    const next = exerciseFor(topicId, unattempted);
    // Only a topic with a levelled exercise can say that no easy one is left: without levels, null means medium, not "no easy".
    const lessonFirst = missed.has(topicId) && next?.difficulty !== 'easy' && exercises.some((e) => e.difficulty && e.topicIds.includes(topicId));
    take(next, before ? 'EARLIER_TOPIC' : lessonFirst ? 'LESSON_FIRST' : 'WEAK_TOPIC', topicId);
  }
  const due = topics
    .flatMap(({ topicId, mastery, reviewOn }) => (mastery >= STRONG && reviewOn !== undefined && reviewOn <= today ? [{ topicId, reviewOn }] : []))
    .sort((a, b) => a.reviewOn.localeCompare(b.reviewOn));
  for (const t of due) take(exerciseFor(t.topicId, unattempted) ?? exerciseFor(t.topicId, exercises), 'REVIEW_DUE', t.topicId);
  return out;
}
