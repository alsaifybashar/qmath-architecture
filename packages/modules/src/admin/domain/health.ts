import type { AdminComponents } from '@qmath/contracts/api';
import { MODULES } from '../../index.js';
import type { AlarmState, HealthPorts } from './ports/index.js';

export type AdminHealth = AdminComponents['schemas']['AdminHealth'];
export type ModuleHealth = AdminComponents['schemas']['ModuleHealth'];

export const HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;
/** README §13: outbox lag over 15 minutes alerts. */
export const OUTBOX_LAG_ALARM_SEC = 15 * 60;

async function read<T>(source: () => Promise<T>): Promise<T | undefined> {
  try {
    return await source();
  } catch {
    return undefined;
  }
}

/**
 * One entry per module. A source that fails or has no value for a module is left out, never an error: the module's
 * alarm state is decided from the sources that answered, and is INSUFFICIENT_DATA when none did. An alarm is an
 * uptime check in ALARM, outbox lag over 15 min, a stale job, a dead-letter message or an open breaker (README §13).
 */
export async function collectHealth(ports: HealthPorts, now: Date): Promise<AdminHealth> {
  const [uptime, rates, dlq, lag, stale, breakers, sli] = await Promise.all([
    read(() => ports.uptimeChecks.states()),
    read(() => ports.errorRates.rates()),
    read(() => ports.dlqDepths.depths()),
    read(() => ports.outboxLag.lagSec()),
    read(() => ports.staleJobs.counts()),
    read(() => ports.breakers.states()),
    read(() => ports.availability.monthlySli()),
  ]);
  const modules = MODULES.map((module): ModuleHealth => {
    const up = uptime?.[module];
    const lagSec = lag?.[module];
    const staleCount = stale?.[module];
    const dlqDepth = dlq?.[module];
    const breaker = breakers?.[module];
    const signals = [
      up === undefined || up === 'INSUFFICIENT_DATA' ? undefined : up === 'ALARM',
      lagSec === undefined ? undefined : lagSec > OUTBOX_LAG_ALARM_SEC,
      staleCount === undefined ? undefined : staleCount > 0,
      dlqDepth === undefined ? undefined : dlqDepth > 0,
      breaker === undefined ? undefined : breaker === 'open',
    ].filter((s): s is boolean => s !== undefined);
    const alarmState: AlarmState = signals.length === 0 ? 'INSUFFICIENT_DATA' : signals.includes(true) ? 'ALARM' : 'OK';
    const rate = rates?.[module];
    return {
      module,
      alarmState,
      ...(rate?.p95Ms === undefined ? {} : { p95Ms: rate.p95Ms }),
      ...(rate?.errors5xx === undefined ? {} : { errors5xx: rate.errors5xx }),
      ...(dlqDepth === undefined ? {} : { dlqDepth }),
      ...(breaker === undefined ? {} : { breakerState: breaker }),
    };
  });
  return {
    modules,
    ...(sli === undefined || !(sli >= 0 && sli <= 1) ? {} : { availabilitySli: sli }),
    generatedAt: now.toISOString(),
  };
}

/** `GET /v1/health` is cached for 5 minutes (api.md §4.11); concurrent callers share one collection. */
export function createHealthService(ports: HealthPorts, options: { now?: () => number; ttlMs?: number } = {}) {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? HEALTH_CACHE_TTL_MS;
  let cached: { at: number; value: Promise<AdminHealth> } | undefined;
  return {
    get(): Promise<AdminHealth> {
      const at = now();
      if (cached && at - cached.at < ttlMs) return cached.value;
      cached = { at, value: collectHealth(ports, new Date(at)) };
      return cached.value;
    },
  };
}
