import { MaintenanceChecker } from '@qmath/server';
import { reportError, type Logger, type Metrics } from '@qmath/server/obs';
import type { ModuleDb } from '../../db.js';
import { maintenanceSource } from '../../maintenance.js';

const MODULE = 'analytics';
const SYSTEM = { kind: 'system' } as const;

/**
 * Sends an error from a job or consumer to Sentry with the module tag. Routes already report through `route()`. The
 * error must not carry a user ID: Sentry gets no user IDs (README §13).
 */
export function reportAnalyticsError(error: unknown, correlationId?: string): void {
  reportError(error, { module: MODULE, correlationId });
}

/** The route-side maintenance flag; a failed refresh is reported and the last good value keeps being served. */
export function analyticsMaintenance(db: ModuleDb): MaintenanceChecker {
  return new MaintenanceChecker({ module: MODULE, load: maintenanceSource(db, MODULE), onError: (error) => reportAnalyticsError(error) });
}

/**
 * Reads the depth of `analytics_events` and its dead-letter queue and reports the dead-letter depth as the
 * `dead_letter_depth{module="analytics"}` gauge (README §13: any depth > 0 alarms). The queue depth has no metric of its
 * own, so it goes to the log as a count. A failure is reported and rethrown, so the caller's job shows it.
 */
export async function reportAnalyticsQueueMetrics(deps: { db: ModuleDb; metrics: Metrics; logger?: Logger }): Promise<{ depth: number; deadLetterDepth: number }> {
  try {
    const { rows } = await deps.db.run(SYSTEM, (tx) =>
      tx.query<{ depth: string; dlq: string }>(
        'select (select count(*) from pgmq.q_analytics_events) as depth, (select count(msg_id) from pgmq.q_analytics_events_dlq) as dlq',
      ),
    );
    const result = { depth: Number(rows[0]?.depth ?? 0), deadLetterDepth: Number(rows[0]?.dlq ?? 0) };
    deps.metrics.gauge('dead_letter_depth', { module: MODULE }, result.deadLetterDepth);
    deps.logger?.info('queue depth', { type: 'queue_depth', module: MODULE, queue: 'analytics_events', ...result });
    return result;
  } catch (error) {
    reportAnalyticsError(error);
    throw error;
  }
}
