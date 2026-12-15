import { MaintenanceChecker } from '@qmath/server';
import { reportError, type Logger, type Metrics } from '@qmath/server/obs';
import type { ModuleDb } from '../../db.js';
import { maintenanceSource } from '../../maintenance.js';

const MODULE = 'notifications';

/** The notifications module's pgmq queues; each has a `_dlq` twin (README §4.4, §5.8). */
export const NOTIFICATIONS_QUEUES = ['notifications_events', 'notifications_email', 'notifications_feedback'] as const;
export type NotificationsQueue = (typeof NOTIFICATIONS_QUEUES)[number];

export interface QueueDepth {
  queue: NotificationsQueue;
  depth: number;
  deadLetterDepth: number;
}

/** Sends an error from a job or consumer to Sentry with the module tag. Routes already report through `route()`. */
export function reportNotificationsError(error: unknown, correlationId?: string): void {
  reportError(error, { module: MODULE, correlationId });
}

/** The route-side maintenance flag; a failed refresh is reported and the last good value keeps being served. */
export function notificationsMaintenance(db: ModuleDb): MaintenanceChecker {
  return new MaintenanceChecker({ module: MODULE, load: maintenanceSource(db, MODULE), onError: (error) => reportNotificationsError(error) });
}

/**
 * Reads the depth of each notifications queue and its dead-letter queue, and reports the summed dead-letter depth as the
 * `dead_letter_depth{module="notifications"}` gauge (README §13: any depth > 0 alarms). Queue depths have no metric of their
 * own, so they go to the log as IDs-free counts. A failure is reported and rethrown, so the caller's job shows it.
 */
export async function reportNotificationsQueueMetrics(deps: { db: ModuleDb; metrics: Metrics; logger?: Logger }): Promise<QueueDepth[]> {
  try {
    const depths = await deps.db.run({ kind: 'system' }, async (tx) => {
      const out: QueueDepth[] = [];
      for (const queue of NOTIFICATIONS_QUEUES) {
        const { rows } = await tx.query<{ depth: string; dlq: string }>(
          `select (select count(*) from pgmq."q_${queue}") as depth, (select count(msg_id) from pgmq."q_${queue}_dlq") as dlq`,
        );
        out.push({ queue, depth: Number(rows[0]?.depth ?? 0), deadLetterDepth: Number(rows[0]?.dlq ?? 0) });
      }
      return out;
    });
    deps.metrics.gauge('dead_letter_depth', { module: MODULE }, depths.reduce((sum, q) => sum + q.deadLetterDepth, 0));
    for (const q of depths) deps.logger?.info('queue depth', { type: 'queue_depth', module: MODULE, ...q });
    return depths;
  } catch (error) {
    reportNotificationsError(error);
    throw error;
  }
}
