import { MaintenanceChecker, problems } from '@qmath/server';
import { reportError, type Logger, type Metrics } from '@qmath/server/obs';
import type { ModuleDb } from '../../db.js';
import { getMaintenance } from '../repo/maintenance.js';

const MODULE = 'admin';
const SYSTEM = { kind: 'system' } as const;

export interface AdminProbeDeps {
  db: ModuleDb;
  /** True when every environment variable the admin module needs is present. */
  configured: () => boolean;
  version: string;
}

/**
 * The module self-check of api.md §2.7: configuration, then one `select` on the admin schema, never Stripe or
 * Bedrock. `GET /api/admin/v1/health` itself is the admin-support health view (api.md §4.11), so this is what an uptime
 * probe or that view calls for the admin module. Fails with 503 DEPENDENCY_UNAVAILABLE.
 */
export function adminHealthProbe(deps: AdminProbeDeps) {
  return async (): Promise<{ status: 'ok'; module: 'admin'; version: string }> => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(SYSTEM, (tx) => tx.query('select 1 from admin.maintenance limit 1'));
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 'ok', module: MODULE, version: deps.version };
  };
}

/** Sends an error from a job or consumer to Sentry with the module tag. Routes already report through `route()`. */
export function reportAdminError(error: unknown, correlationId?: string): void {
  reportError(error, { module: MODULE, correlationId });
}

/**
 * The admin module's own maintenance flag, read from its own `admin.maintenance` row. `/api/admin/...` routes are
 * always exempt (api.md §2.6), so this gates the module's other routes, such as its event consumer, with
 * `checkMaintenance`. A failed refresh is reported and the last good value keeps being served.
 */
export function adminMaintenance(db: ModuleDb): MaintenanceChecker {
  return new MaintenanceChecker({
    module: MODULE,
    load: () =>
      db.run(SYSTEM, async (tx) => {
        const row = await getMaintenance(tx, MODULE);
        if (!row) return undefined;
        const until = row.until === null ? null : new Date(row.until).toISOString();
        return { enabled: row.enabled, until, message_en: row.message_en, message_sv: row.message_sv };
      }),
    onError: (error) => reportAdminError(error),
  });
}

/**
 * Reads the depth of `admin_events` and its dead-letter queue and reports the dead-letter depth as the
 * `dead_letter_depth{module="admin"}` gauge (README §13: any depth > 0 alarms). The queue depth has no metric of its
 * own, so it goes to the log as a count. A failure is reported and rethrown, so the caller's job shows it.
 */
export async function reportAdminQueueMetrics(deps: { db: ModuleDb; metrics: Metrics; logger?: Logger }): Promise<{ depth: number; deadLetterDepth: number }> {
  try {
    const { rows } = await deps.db.run(SYSTEM, (tx) =>
      tx.query<{ depth: string; dlq: string }>(
        'select (select count(*) from pgmq.q_admin_events) as depth, (select count(msg_id) from pgmq.q_admin_events_dlq) as dlq',
      ),
    );
    const result = { depth: Number(rows[0]?.depth ?? 0), deadLetterDepth: Number(rows[0]?.dlq ?? 0) };
    deps.metrics.gauge('dead_letter_depth', { module: MODULE }, result.deadLetterDepth);
    deps.logger?.info('queue depth', { type: 'queue_depth', module: MODULE, queue: 'admin_events', ...result });
    return result;
  } catch (error) {
    reportAdminError(error);
    throw error;
  }
}
