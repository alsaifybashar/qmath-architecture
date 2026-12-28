import type { EventData } from '@qmath/contracts/events';
import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers, HandlerContext, Sql } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { ULID } from '../domain/learner.js';
import type { ReadTopicLinks, TopicLinks } from '../engine/topic-links.js';
import { adaptivePrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady, emitMasteryUpdated, emitRecommendationUpdated } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

type MasteryChange = EventData<'profile.mastery.updated'>;

/** The adaptive engine (ADP-03): the learner-model updates the learning events drive. Each runs on the handler's `tx`. */
export interface Learner {
  applyExerciseAttempt(tx: Sql, data: EventData<'exercise.attempted'>, occurredAt: string): Promise<MasteryChange | undefined>;
  applyExamGraded(tx: Sql, data: EventData<'exam.graded'>, occurredAt: string): Promise<MasteryChange | undefined>;
  applyLessonCompleted(tx: Sql, data: EventData<'lesson.completed'>): Promise<void>;
  applyStreak(tx: Sql, data: EventData<'study.streak.updated'>): Promise<void>;
  /** The new top recommendation when it changed, for `recommendation.updated`. */
  refreshRecommendations(tx: Sql, userId: string, now: number, links: TopicLinks): Promise<EventData<'recommendation.updated'> | undefined>;
}

export interface AdaptiveHandlerDeps {
  learner: Learner;
  writeExportPart: WriteExportPart;
  /** Awaited inside the event's transaction, so already read by then (consumer.ts). Never fails. */
  topicLinks: ReadTopicLinks;
  now?: () => number;
}

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for every detail-type on `adaptive_events` (events.md §3, §5). Each runs in the transaction `drainQueue`
 * opened, as the system actor, after the eventId and tombstone checks. Mastery changes and the new top recommendation
 * are written to `adaptive.outbox` in that same transaction.
 */
export function adaptiveEventHandlers(deps: AdaptiveHandlerDeps): EventHandlers {
  const now = deps.now ?? Date.now;

  /** Emits the mastery change, then re-ranks. A replay skips `recommendation.updated`: it only drives a nudge. */
  async function learned(tx: Sql, userId: string, change: MasteryChange | undefined, ctx: HandlerContext, meta: { correlationId: string; eventId: string }) {
    if (change && change.topics.length > 0) await emitMasteryUpdated(tx, change, cause(meta));
    const top = await deps.learner.refreshRecommendations(tx, userId, now(), await deps.topicLinks());
    if (top && ctx.sideEffects) await emitRecommendationUpdated(tx, top, cause(meta));
  }

  return {
    // The learner model starts empty; the dashboard row exists from the first sign-in so streaks have a home.
    'user.created': async (event, { tx }) => {
      await tx.query('insert into adaptive.dashboard_summary (user_id) values ($1) on conflict (user_id) do nothing', [event.data.userId]);
    },

    'lesson.completed': async (event, ctx) => {
      await deps.learner.applyLessonCompleted(ctx.tx, event.data);
      await learned(ctx.tx, event.data.userId, undefined, ctx, event.meta);
    },

    'exercise.attempted': async (event, ctx) => {
      const change = await deps.learner.applyExerciseAttempt(ctx.tx, event.data, event.meta.occurredAt);
      await learned(ctx.tx, event.data.userId, change, ctx, event.meta);
    },

    'exam.graded': async (event, ctx) => {
      const change = await deps.learner.applyExamGraded(ctx.tx, event.data, event.meta.occurredAt);
      await learned(ctx.tx, event.data.userId, change, ctx, event.meta);
    },

    'study.streak.updated': (event, { tx }) => deps.learner.applyStreak(tx, event.data),

    // shortcut: no table holds tutor difficulty signals (FR-AI-05) or achievements yet, so both are acknowledged and dropped. Add an adaptive table and a handler when a recommendation needs them.
    'tutor.question.answered': async () => undefined,
    'achievement.unlocked': async () => undefined,

    // Topic graph for practice sets and recommendations. The later event wins, and the higher version within one second;
    // IDs that are not ULIDs cannot be stored.
    'content.published': async (event, { tx }) => {
      const d = event.data;
      if (!ULID.test(d.itemId) || !ULID.test(d.courseId)) return;
      await tx.query(
        `insert into adaptive.topic_items as t (item_id, item_type, course_id, topic_ids, version, source_event_at, difficulty) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (item_id) do update set item_type = excluded.item_type, course_id = excluded.course_id,
           topic_ids = excluded.topic_ids, version = excluded.version, source_event_at = excluded.source_event_at, difficulty = excluded.difficulty, unpublished_at = null
         where t.source_event_at < excluded.source_event_at
            or (t.source_event_at = excluded.source_event_at and t.unpublished_at is null and t.version < excluded.version)`,
        [d.itemId, d.itemType, d.courseId, d.topicIds.filter((t) => ULID.test(t)), d.version, event.meta.occurredAt, d.itemType === 'exercise' ? (d.difficulty ?? null) : null],
      );
    },

    // Marks the item and keeps its row: a late attempt still needs its course (engine/mastery.ts).
    'content.unpublished': async (event, { tx }) => {
      const { itemId } = event.data;
      if (!ULID.test(itemId)) return;
      const { rows } = await tx.query<{ known: boolean }>(
        `with marked as (
           update adaptive.topic_items set unpublished_at = $2, source_event_at = $2 where item_id = $1 and source_event_at <= $2)
         select exists (select 1 from adaptive.topic_items where item_id = $1) as known`,
        [itemId, event.meta.occurredAt],
      );
      // Thrown so the message retries: its content.published, still to come, would otherwise bring the item back.
      if (!rows[0]?.known) throw new Error('adaptive: unpublished item is not in the topic graph yet');
    },

    // The module's own tier copy (api.md §2.1), guarded by Stripe's event time: an older event changes nothing.
    'subscription.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `insert into adaptive.tier_projection as p (user_id, tier, status, source_event_at)
         values ($1, $2, $3, to_timestamp($4::double precision))
         on conflict (user_id) do update set tier = excluded.tier, status = excluded.status, source_event_at = excluded.source_event_at
         where p.source_event_at < excluded.source_event_at`,
        [d.userId, d.tier, d.status, d.stripeEventCreated],
      );
    },

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await adaptivePrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'adaptive', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await adaptivePrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/adaptive.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'adaptive', event.data, event.meta.occurredAt),
  };
}
