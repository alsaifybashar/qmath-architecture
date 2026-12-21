import type { EventHandlers } from '@qmath/events';

/**
 * What admin learns from the events it consumes (events.md §5). Admin keeps no copy of them: the health view reads
 * breaker states and the cost view reads AI spend through the tutor module's ports (domain/ports), and the erasure
 * tracker is profile's. The events drive operator signals: a structured log line that alerts can match. IDs and
 * codes only, never a userId (events.md: `user.erasure.finalized.userId` is for observability, not for logs).
 */
export type AdminSignal =
  | { signal: 'ai-spend-threshold'; month: string; pool: string; thresholdPct: number; spendUsd: number; capUsd: number }
  | { signal: 'ai-circuit'; profileId: string; state: string; reason: string }
  | { signal: 'erasure-finalized'; erasureRequestId: string; finalizedAt: string }
  | { signal: 'config-deployed'; profile: string; version: string; modulesInMaintenance: string };

export type SignalLevel = 'info' | 'warn' | 'error';

/** Replays (events.md §2) are acknowledged without a signal: an operator alert is an external side effect. */
export function adminEventHandlers(emit: (level: SignalLevel, signal: AdminSignal, eventId: string) => void): EventHandlers {
  return {
    'ai.spend.threshold.crossed': async ({ data, meta }, { sideEffects }) => {
      if (!sideEffects) return;
      emit(data.thresholdPct >= 95 ? 'error' : 'warn', { signal: 'ai-spend-threshold', ...data }, meta.eventId);
    },
    'ai.circuit.changed': async ({ data, meta }, { sideEffects }) => {
      if (!sideEffects) return;
      emit(data.state === 'CLOSED' ? 'info' : 'warn', { signal: 'ai-circuit', ...data }, meta.eventId);
    },
    'user.erasure.finalized': async ({ data, meta }, { sideEffects }) => {
      if (!sideEffects) return;
      emit('info', { signal: 'erasure-finalized', erasureRequestId: data.erasureRequestId, finalizedAt: data.finalizedAt }, meta.eventId);
    },
    // Admin produced this itself after committing admin.flags / admin.maintenance; consuming it confirms delivery.
    'config.deployed': async ({ data, meta }, { sideEffects }) => {
      if (!sideEffects) return;
      emit(
        'info',
        { signal: 'config-deployed', profile: data.profile, version: data.version, modulesInMaintenance: data.modulesInMaintenance.join(',') },
        meta.eventId,
      );
    },
    // ADR-0045: completes the CMS publish job and writes its audit outcome. State, not a side effect, so replays apply it.
    'content.published': async ({ data }, { tx }) => {
      await tx.query('select admin.complete_publish_job($1, $2)', [data.itemId, data.version]);
    },
  };
}
