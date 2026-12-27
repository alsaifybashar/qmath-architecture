import type { EventData } from '@qmath/contracts/events';
import { eraseEventTraces } from '@qmath/events';
import type { ConsumedEvent, EventHandlers, HandlerContext, Sql } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { gamificationPrivacy } from './privacy.js';
import { emitAchievementUnlocked, emitCityLevelChanged, emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

/** The study events that grow the island (README §5.9). */
export type StudyEvent = ConsumedEvent<'lesson.completed' | 'exercise.attempted' | 'exam.graded' | 'planner.item.completed' | 'study.streak.updated' | 'profile.mastery.updated'>;

/** What one study event changed, for the events gamification publishes. */
export interface CityOutcome {
  unlocked: EventData<'achievement.unlocked'>[];
  /** Of the island of this week. */
  levelChanged?: EventData<'city.level.changed'>;
}

/**
 * The gamification engine (GAM-03): awards points once per credited thing (the ledger), grows the island and advances
 * achievements, on the handler's `tx`.
 */
export interface CityEngine {
  apply(tx: Sql, event: StudyEvent): Promise<CityOutcome>;
}

export interface GamificationHandlerDeps {
  engine: CityEngine;
  writeExportPart: WriteExportPart;
}

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for every detail-type on `gamification_events` (events.md §3, §5). Each runs in the transaction
 * `drainQueue` opened, as the system actor, after the eventId and tombstone checks. Unlocks and level changes are
 * written to `gamification.outbox` in that same transaction.
 */
export function gamificationEventHandlers(deps: GamificationHandlerDeps): EventHandlers {
  // A replay still grows the island but emits neither event, so notifications never pushes because of a replay.
  // shortcut: adaptive and analytics miss an unlock that only a replay applied; carry the replay marker through the outbox if they need it.
  const study = async (event: StudyEvent, { tx, sideEffects }: HandlerContext) => {
    const outcome = await deps.engine.apply(tx, event);
    if (!sideEffects) return;
    for (const unlocked of outcome.unlocked) await emitAchievementUnlocked(tx, unlocked, cause(event.meta));
    if (outcome.levelChanged) await emitCityLevelChanged(tx, outcome.levelChanged, cause(event.meta));
  };

  return {
    // Seeds an empty level-1 city until the contract step of ADR-0059; a redelivery or a city already created by a placement changes nothing.
    'user.created': async (event, { tx }) => {
      await tx.query('insert into gamification.cities (user_id) values ($1) on conflict (user_id) do nothing', [event.data.userId]);
    },

    'lesson.completed': study,
    'exercise.attempted': study,
    'exam.graded': study,
    'planner.item.completed': study,
    'study.streak.updated': study,
    'profile.mastery.updated': study,

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await gamificationPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'gamification', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await gamificationPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/gamification.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'gamification', event.data, event.meta.occurredAt),
  };
}
