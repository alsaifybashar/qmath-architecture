import type { ConsumedEvent, EventHandlers, HandlerContext } from '@qmath/events';
import type { DetailType } from '@qmath/contracts/events';
import type { RawEvent } from '../domain/ingest.js';
import * as repo from '../repo/analytics-repo.js';

/** The learning events analytics consumes from `analytics_events` (events.md §3), stored as `learning` facts. */
export const LEARNING_EVENTS = [
  'lesson.completed',
  'exercise.attempted',
  'exam.started',
  'exam.submitted',
  'exam.graded',
  'tutor.question.answered',
  'tutor.feedback.given',
  'achievement.unlocked',
  'city.level.changed',
  'profile.mastery.updated',
  'user.created',
  'ai.quota.exceeded',
] as const satisfies readonly DetailType[];

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
// Half the column's 8 KB: stored jsonb can be larger than its JSON text.
const PROPS_BUDGET = 4096;

/** `course_id` and `lesson_id` are ULID columns; an opaque ID of another shape stays in props. */
const ulidOrNull = (v: unknown) => (typeof v === 'string' && ULID.test(v) ? v : null);

/**
 * Fields kept from the learning events (allow-list): content IDs, codes, enums, counts and times. Left out are `userId`
 * and the row IDs other modules link to the user (`attemptId`, `conversationId`, `messageId`, `contextId`), so dropping
 * the pseudonym mapping unlinks a fact (README §11.3).
 */
const KEEP = new Set([
  'courseId', 'lessonId', 'exerciseId', 'templateId', 'achievementId', 'topicIds', 'topics', 'perTopic', 'difficultyTags',
  'timeSpentSec', 'durationSec', 'completedAt', 'submittedAt', 'unlockedAt', 'createdAt', 'deadline', 'resetsAt',
  'locale', 'attemptNo', 'answerType', 'gradingMode', 'correct', 'score', 'maxScore', 'hintsUsed', 'mode',
  'questionCount', 'reason', 'pendingAiItems', 'pendingSymbolicItems', 'passed', 'final', 'contextType', 'lessonVersion',
  'route', 'model', 'promptVersion', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'costMicroUsd', 'latencyMs',
  'outcome', 'rating', 'reasonCode', 'category', 'pointsAwarded', 'previousLevel', 'level', 'signUpMethod', 'tier', 'window',
]);

/** The allowed fields; if they would break the props size check, the lists go, so the message never dead-letters on size. */
export function factProps(data: Record<string, unknown>): Record<string, unknown> {
  const props = Object.fromEntries(Object.entries(data).filter(([k]) => KEEP.has(k)));
  if (Buffer.byteLength(JSON.stringify(props)) <= PROPS_BUDGET) return props;
  return Object.fromEntries(Object.entries(props).filter(([, v]) => !Array.isArray(v) && (typeof v !== 'object' || v === null)));
}

/**
 * Pseudonymises one learning event into `analytics.events_raw` (README §5.5, ADR-0013): only with analytics consent,
 * under the user's pseudonym, with `meta.eventId` as the row ID. `drainQueue` already made it idempotent on
 * `meta.eventId` and dropped tombstoned users; `repo.pseudonym` refuses a user erased since.
 */
async function recordFact(event: ConsumedEvent, { tx }: HandlerContext): Promise<void> {
  const data = event.data as Record<string, unknown>;
  const userId = data['userId'] as string;
  const { consent } = await repo.userState(tx, userId);
  if (consent?.analytics !== true) return;
  const pseudoId = await repo.pseudonym(tx, userId, event.meta.tenantId);
  await repo.insertEvents(tx, pseudoId, event.meta.tenantId, [
    {
      event_id: event.meta.eventId,
      category: 'learning',
      name: event.detailType,
      session_id: null,
      course_id: ulidOrNull(data['courseId']),
      lesson_id: ulidOrNull(data['lessonId']),
      props: factProps(data),
      device: null,
      occurred_at: event.meta.occurredAt,
    } as Omit<RawEvent, 'category'> as RawEvent, // RawEvent types beacon categories only; the column also allows 'learning'.
  ]);
}

/** Handlers for the learning events; the consumer route (ANL-06) merges them with the privacy and consent handlers. */
export function learningFactHandlers(paused = false): EventHandlers {
  // Keep consuming during the pause so a rollout reversal cannot collect earlier learning events.
  const handler = paused ? async () => undefined : recordFact;
  return Object.fromEntries(LEARNING_EVENTS.map((t) => [t, handler])) as EventHandlers;
}
