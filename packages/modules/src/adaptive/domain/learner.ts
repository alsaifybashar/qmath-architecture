import { z } from 'zod';

export const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Request bodies from openapi/adaptive.yaml, strict like the contract (`additionalProperties: false`). */
export const dismissSchema = z.strictObject({ snoozeDays: z.int().min(1).max(365).optional() });
export const practiceSetSchema = z.strictObject({
  courseId: z.string().regex(ULID, 'must be a ULID'),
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

/** Days with activity in the last 30 days and the mean session length in minutes. */
export function studyHabits(days: readonly { sessions: number; active_seconds: number }[]) {
  const sessions = days.reduce((n, d) => n + d.sessions, 0);
  const seconds = days.reduce((n, d) => n + d.active_seconds, 0);
  return {
    activeDaysLast30: Math.min(30, days.filter((d) => d.sessions > 0 || d.active_seconds > 0).length),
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
  NEXT_LESSON: { en: 'Continue where you left off', sv: 'Fortsätt där du slutade' },
  REVIEW_DUE: { en: 'Time to review this topic', sv: 'Dags att repetera det här området' },
  EXAM_PREP: { en: 'Prepare for your upcoming exam', sv: 'Förbered dig inför ditt kommande prov' },
};
const DEFAULT_REASON = { en: 'Recommended for you', sv: 'Rekommenderat för dig' };

export const reasonText = (code: string): { en: string; sv: string } => REASONS[code] ?? DEFAULT_REASON;

const PREMIUM_STATUSES: readonly string[] = ['active', 'trialing', 'past_due'];

/** Premium from the module's own tier copy (api.md §2.1). The JWT `qm:tier` claim is never consulted. */
export const isPremium = (projection: { tier: string; status: string } | undefined): boolean =>
  projection?.tier === 'premium' && PREMIUM_STATUSES.includes(projection.status);

/** Mastery assumed for a topic the student has not practised yet: the knowledge-tracing prior. */
const PRIOR = 0.3;

/**
 * Picks `size` exercises. `weak` takes the items whose weakest topic has the lowest mastery; `mixed` takes half that
 * way and fills the rest at random from the remaining items. Ties and the random half use `random` (0 ≤ x < 1).
 */
export function selectPracticeItems(
  items: readonly { item_id: string; topic_ids: readonly string[] }[],
  mastery: ReadonlyMap<string, number>,
  size: number,
  focus: 'weak' | 'mixed',
  random: () => number,
): string[] {
  const scored = items
    .map((item) => ({
      id: item.item_id,
      score: Math.min(1, ...item.topic_ids.map((t) => mastery.get(t) ?? PRIOR)),
      tie: random(),
    }))
    .sort((a, b) => a.score - b.score || a.tie - b.tie);
  const weakCount = focus === 'weak' ? size : Math.ceil(size / 2);
  const weakest = scored.slice(0, weakCount);
  const rest = scored.slice(weakCount).map((s) => ({ ...s, tie: random() })).sort((a, b) => a.tie - b.tie);
  return [...weakest, ...rest].slice(0, size).map((s) => s.id);
}
