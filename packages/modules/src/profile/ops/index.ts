import { MaintenanceChecker, problems, type HttpResult } from '@qmath/server';
import { reportError, type Logger, type Metrics } from '@qmath/server/obs';
import type { ModuleDb } from '../../db.js';
import { maintenanceSource } from '../../maintenance.js';

const MODULE = 'profile';
const SYSTEM = { kind: 'system' } as const;

export interface ProfileHealthDeps {
  db: ModuleDb;
  /** True when every environment variable the profile module needs is present. */
  configured: () => boolean;
  version: string;
}

/**
 * `GET /api/profile/v1/health` (api.md §2.7): configuration, then one `select` on the profile schema; never Stripe,
 * Bedrock or Supabase Auth. Public and exempt from maintenance. Fails with 503 DEPENDENCY_UNAVAILABLE.
 */
export function profileHealth(deps: ProfileHealthDeps) {
  return async (): Promise<HttpResult> => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(SYSTEM, (tx) => tx.query('select 1 from profile.maintenance_state limit 1'));
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version } };
  };
}

/** Sends an error from a job or consumer to Sentry with the module tag. Routes already report through `route()`. */
export function reportProfileError(error: unknown, correlationId?: string): void {
  reportError(error, { module: MODULE, correlationId });
}

/** The route-side maintenance flag; a failed refresh is reported and the last good value keeps being served. */
export function profileMaintenance(db: ModuleDb): MaintenanceChecker {
  return new MaintenanceChecker({ module: MODULE, load: maintenanceSource(db, MODULE), onError: (error) => reportProfileError(error) });
}

/**
 * Reads the depth of `profile_events` and its dead-letter queue and reports the dead-letter depth as the
 * `dead_letter_depth{module="profile"}` gauge (README §13: any depth > 0 alarms). The queue depth has no metric of its
 * own, so it goes to the log as a count. A failure is reported and rethrown, so the caller's job shows it.
 */
export async function reportProfileQueueMetrics(deps: { db: ModuleDb; metrics: Metrics; logger?: Logger }): Promise<{ depth: number; deadLetterDepth: number }> {
  try {
    const { rows } = await deps.db.run(SYSTEM, (tx) =>
      tx.query<{ depth: string; dlq: string }>(
        'select (select count(*) from pgmq.q_profile_events) as depth, (select count(msg_id) from pgmq.q_profile_events_dlq) as dlq',
      ),
    );
    const result = { depth: Number(rows[0]?.depth ?? 0), deadLetterDepth: Number(rows[0]?.dlq ?? 0) };
    deps.metrics.gauge('dead_letter_depth', { module: MODULE }, result.deadLetterDepth);
    deps.logger?.info('queue depth', { type: 'queue_depth', module: MODULE, queue: 'profile_events', ...result });
    return result;
  } catch (error) {
    reportProfileError(error);
    throw error;
  }
}
