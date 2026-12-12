import { problems } from '@qmath/server';
import type { ModuleKey } from '../../../index.js';

export type AlarmState = 'OK' | 'ALARM' | 'INSUFFICIENT_DATA';
export type BreakerState = 'closed' | 'open' | 'half_open';
export type PerModule<T> = Partial<Record<ModuleKey, T>>;

/**
 * Where the health view gets each number. The owning module, the monitoring integration or a platform job
 * implements a port later; the admin module never reads another module's schema (README §4.3).
 */
export interface HealthPorts {
  uptimeChecks: { states(): Promise<PerModule<AlarmState>> };
  errorRates: { rates(): Promise<PerModule<{ p95Ms?: number; errors5xx?: number }>> };
  dlqDepths: { depths(): Promise<PerModule<number>> };
  outboxLag: { lagSec(): Promise<PerModule<number>> };
  staleJobs: { counts(): Promise<PerModule<number>> };
  breakers: { states(): Promise<PerModule<BreakerState>> };
  availability: { monthlySli(): Promise<number | undefined> };
}

const unavailable = (): never => {
  throw problems.dependencyUnavailable();
};

/** Default for every port nobody implements yet: the health view reports that source as unknown. */
export const unavailableHealthPorts: HealthPorts = {
  uptimeChecks: { states: unavailable },
  errorRates: { rates: unavailable },
  dlqDepths: { depths: unavailable },
  outboxLag: { lagSec: unavailable },
  staleJobs: { counts: unavailable },
  breakers: { states: unavailable },
  availability: { monthlySli: unavailable },
};

/**
 * AI spend against the cap for the month of `now`, in USD. The tutor module owns `tutor.ai_limits` and the spend
 * counters; it implements this later (README §5.4), so the admin module never reads its schema.
 */
export interface AiSpendPort {
  monthToDate(now: Date): Promise<{ spent: number; cap: number }>;
}

/** Default until the tutor module implements the port: `GET /v1/costs` answers 503 DEPENDENCY_UNAVAILABLE. */
export const unavailableAiSpend: AiSpendPort = { monthToDate: unavailable };
