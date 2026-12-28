import type { Difficulty } from '@qmath/contracts/events/difficulty';
import { z } from 'zod';
import { levelRank, targetLevel } from './level.js';

export const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Request bodies from openapi/adaptive.yaml, strict like the contract (`additionalProperties: false`). */
export const dismissSchema = z.strictObject({ snoozeDays: z.int().min(1).max(365).optional() });
export const practiceSetSchema = z.strictObject({
  courseId: z.string().regex(ULID, 'must be a ULID'),
  topicId: z.string().regex(ULID, 'must be a ULID').optional(),
  size: z.int().min(1).max(50),
  focus: z.enum(['weak', 'mixed']),
});
export type PracticeSetRequest = z.infer<typeof practiceSetSchema>;

export interface TopicMastery {
  topicId: string;
  mastery: number;
}

const STRONG = 0.7;
const WEAK = 0.4;
const DASHBOARD_TOPICS = 5;

/** Dashboard strengths (mastery ≥ 0.7, best first) and weaknesses (< 0.4, weakest first), five of each. */
export function strengthsAndWeaknesses(topics: readonly TopicMastery[]): { strengths: TopicMastery[]; weaknesses: TopicMastery[] } {
  const sorted = [...topics].sort((a, b) => a.mastery - b.mastery || a.topicId.localeCompare(b.topicId));
  return {
    strengths: sorted.filter((t) => t.mastery >= STRONG).reverse().slice(0, DASHBOARD_TOPICS),
    weaknesses: sorted.filter((t) => t.mastery < WEAK).slice(0, DASHBOARD_TOPICS),
  };
}

/** Days with activity in the last 30 days (a habits row is activity, timed or not) and the mean session length in minutes. */
export function studyHabits(days: readonly { sessions: number; active_seconds: number }[]) {
  const sessions = days.reduce((n, d) => n + d.sessions, 0);
  const seconds = days.reduce((n, d) => n + d.active_seconds, 0);
  return {
    activeDaysLast30: Math.min(30, days.length),
    avgSessionMin: sessions === 0 ? 0 : Math.round((seconds / sessions / 60) * 10) / 10,
  };
}

/** `summary.progress` of the nightly read model, kept only where it matches the contract. */
export function progressOf(summary: unknown): { date: string; mastery: number }[] {
  const parsed = z
    .array(z.object({ date: z.iso.date(), mastery: z.number().min(0).max(1) }).transform(({ date, mastery }) => ({ date, mastery })))
    .safeParse((summary as { progress?: unknown } | null)?.progress);
  return parsed.success ? parsed.data : [];
}

const REASONS: Record<string, { en: string; sv: string }> = {
  WEAK_TOPIC: { en: 'Practise a topic you are still learning', sv: 'Öva på ett område du fortfarande lär dig' },
  LESSON_FIRST: {
    en: 'The lesson explains this topic. Read it again, then try this exercise',
    sv: 'Lektionen förklarar det här området. Läs den igen och försök sedan med den här övningen',
  },
  EARLIER_TOPIC: { en: 'Start here. Another topic you find hard builds on this one', sv: 'Börja här. Ett annat område som du har svårt för bygger på det här' },
  REVIEW_DUE: { en: 'Time to review this topic', sv: 'Dags att repetera det här området' },
  EXAM_PREP: { en: 'Prepare for your upcoming exam', sv: 'Förbered dig inför ditt kommande prov' },
};
const DEFAULT_REASON = { en: 'Recommended for you', sv: 'Rekommenderat för dig' };

export const reasonText = (code: string): { en: string; sv: string } => REASONS[code] ?? DEFAULT_REASON;

/** Mastery assumed for a topic the student has not practised yet: the knowledge-tracing prior. */
const PRIOR = 0.3;

/** The student's answers to an exercise, from `adaptive.attempted_exercises`. */
export interface PastAnswers {
  needsRepeat: boolean;
  /** The last answer. Null when all are from before the times were stored. */
  lastAt: Date | null;
}

/**
 * New exercises for a set on a whole course. First those whose topics the student has all met: one per topic in turn, the
 * weakest topic first, where an exercise belongs to its weakest topic. Then the others. Within both, `order` decides, and
 * exercises it does not name come last, by ID.
 */
function inCourseOrder<T extends { id: string; topicIds: readonly string[]; difficulty?: Difficulty | null | undefined }>(
  fresh: readonly T[],
  mastery: ReadonlyMap<string, number>,
  order: readonly string[],
  misses: ReadonlyMap<string, number>,
): T[] {
  const places = new Map(order.map((id, place) => [id, place]));
  const place = (id: string) => places.get(id) ?? order.length;
  const sortedTopics = [...mastery].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([topicId]) => topicId);
  const met = new Map(sortedTopics.map((topicId, place) => [topicId, place]));
  const decorated = [...fresh]
    .sort((a, b) => place(a.id) - place(b.id) || a.id.localeCompare(b.id))
    .map((item) => {
      const known = item.topicIds.length > 0 && item.topicIds.every((t) => met.has(t));
      const topic = known ? Math.min(...item.topicIds.map((t) => met.get(t) ?? 0)) : 0;
      // Within a topic the level that fits comes before the place in the course; the topic order stays the first key.
      const topicId = sortedTopics[topic] ?? '';
      const rank = known ? levelRank(item.difficulty, targetLevel(mastery.get(topicId) ?? 0, misses.get(topicId) ?? 0)) : 0;
      return { item, known, topic, rank, round: Number.MAX_SAFE_INTEGER };
    });
  const taken = new Map<number, number>();
  for (const d of [...decorated].sort((a, b) => a.rank - b.rank)) {
    if (!d.known) continue;
    d.round = taken.get(d.topic) ?? 0;
    taken.set(d.topic, d.round + 1);
  }
  return decorated.sort((a, b) => a.round - b.round || a.topic - b.topic).map(({ item }) => item);
}

/** The exercises that need a repeat, then those without a time, then the rest. */
const repeatGroup = ({ needsRepeat, lastAt }: PastAnswers) => (needsRepeat ? 0 : lastAt === null ? 1 : 2);

/**
 * The part of a set that is kept for new exercises from further on: content may leave out all of the first ones (premium, or not
 * in this language), which this module does not know. A set of fewer than 10 has none, so its first ones stay as they are.
 */
const FURTHER_ON = 0.2;
const MIN_SIZE_FURTHER_ON = 10;

/**
 * Picks `size` exercises, those never attempted before all others (ADR-0055). `weak` takes the new ones by `inCourseOrder`. On
 * one topic, those that also cover a weaker topic come last: "Study next" can lead with a topic that a weaker one builds on.
 * After them come the repeats: what went wrong, then the rest, each the longest ago first. When more new ones exist than fit, the last places go to random ones from further on
 * (`FURTHER_ON`). Within a topic the exercises of the level that fits its mastery come first (`targetLevel`, LRN-60). `mixed` takes half by the lowest mastery and fills the rest at random. Ties and the
 * random half use `random` (0 ≤ x < 1). `order` is the course's exercises in the order of its outline, as far as it is known.
 */
export function selectPracticeItems(
  items: readonly { item_id: string; topic_ids: readonly string[]; difficulty?: Difficulty | null }[],
  mastery: ReadonlyMap<string, number>,
  attempted: ReadonlyMap<string, PastAnswers>,
  { size, focus, topicId }: Pick<PracticeSetRequest, 'size' | 'focus' | 'topicId'>,
  random: () => number,
  order: readonly string[] = [],
  misses: ReadonlyMap<string, number> = new Map(),
): string[] {
  const scored = items
    .map((item) => ({
      id: item.item_id,
      topicIds: item.topic_ids,
      difficulty: item.difficulty,
      seen: Number(attempted.has(item.item_id)),
      score: Math.min(1, ...item.topic_ids.map((t) => mastery.get(t) ?? PRIOR)),
      tie: random(),
    }))
    .sort((a, b) => a.seen - b.seen || a.score - b.score || a.tie - b.tie);
  const shuffled = (rest: typeof scored) => rest.map((s) => ({ ...s, tie: random() })).sort((a, b) => a.seen - b.seen || a.tie - b.tie);
  if (focus === 'mixed') {
    const half = Math.ceil(size / 2);
    return [...scored.slice(0, half), ...shuffled(scored.slice(half))].slice(0, size).map((s) => s.id);
  }
  const unseen = scored.filter((s) => s.seen === 0);
  const asked = topicId === undefined ? undefined : (mastery.get(topicId) ?? PRIOR);
  const level = asked === undefined ? 'medium' : targetLevel(asked, misses.get(topicId ?? '') ?? 0);
  const byLevel = (rest: typeof unseen) => rest.sort((a, b) => levelRank(a.difficulty, level) - levelRank(b.difficulty, level));
  const fresh =
    asked === undefined
      ? inCourseOrder(unseen, mastery, order, misses)
      : [...byLevel(unseen.filter((s) => s.score >= asked)), ...byLevel(unseen.filter((s) => s.score < asked))];
  if (fresh.length > size && size >= MIN_SIZE_FURTHER_ON) {
    const first = size - Math.floor(size * FURTHER_ON);
    return [...fresh.slice(0, first), ...shuffled(fresh.slice(first))].slice(0, size).map((s) => s.id);
  }
  const repeats = scored
    .flatMap(({ id }) => {
      const past = attempted.get(id);
      return past ? [{ id, group: repeatGroup(past), at: past.lastAt?.getTime() ?? 0 }] : [];
    })
    .sort((a, b) => a.group - b.group || a.at - b.at);
  return [...fresh, ...repeats].slice(0, size).map((s) => s.id);
}
