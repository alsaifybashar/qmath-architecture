import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

const MODULE = 'gamification' as const;

type GamificationDetailType = Extract<DetailType, 'achievement.unlocked' | 'city.level.changed' | 'gdpr.erasure.completed' | 'gdpr.export.part.ready'>;

/** Writes the event to `gamification.outbox` on `tx`, the transaction of the state change it reports (ADR-0010). */
function emit<K extends GamificationDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, MODULE, buildEnvelope(MODULE, detailType, data, ctx));
}

export const emitAchievementUnlocked = (tx: Sql, data: EventData<'achievement.unlocked'>, ctx: EnvelopeContext) =>
  emit(tx, 'achievement.unlocked', data, ctx);

export const emitCityLevelChanged = (tx: Sql, data: EventData<'city.level.changed'>, ctx: EnvelopeContext) =>
  emit(tx, 'city.level.changed', data, ctx);

/** `module` is always `gamification`; the caller cannot name another module. */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx);

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  emit(tx, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx);
