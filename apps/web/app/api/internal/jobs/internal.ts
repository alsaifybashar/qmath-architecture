import { verifyConsumerToken } from '@qmath/events';
import { ProblemError, checkMaintenance, problems } from '@qmath/server';
import type { HttpResult, MaintenanceChecker, SharedSecrets } from '@qmath/server';
import { createLogger, reportAlert, type Logger } from '@qmath/server/obs';

export const consumerSecrets = (): SharedSecrets => ({
  current: process.env['CONSUMER_SECRET'] ?? '',
  previous: process.env['CONSUMER_SECRET_PREVIOUS'],
});

/** Reports an unexpected error with the module tag and answers 500, so `route()` does not report it again untagged. */
async function reported(report: (error: unknown) => void, run: () => Promise<HttpResult>): Promise<HttpResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProblemError) throw error;
    report(error);
    throw problems.internal();
  }
}

/**
 * Wraps a consumer: an unexpected error goes to Sentry with the module tag. With `maintenance`, a module in maintenance
 * answers 503 MAINTENANCE before the queue is read (README §4.5). Only a module whose maintenance state does not
 * arrive on its own queue may pass one: until the ADR-0046 `{module}_config` queues exist, `config.deployed` comes on
 * `{module}_events`, and gating that drain would keep the module in maintenance for good.
 */
export function guardConsumer(
  module: string,
  report: (error: unknown) => void,
  consume: (request: Request) => Promise<HttpResult>,
  maintenance?: MaintenanceChecker,
) {
  return async (request: Request): Promise<HttpResult> => {
    const problem = maintenance && (await checkMaintenance(maintenance, module, request.method, new URL(request.url).pathname));
    if (problem) throw problem;
    return reported(report, () => consume(request));
  };
}

export interface Job {
  run: () => Promise<unknown>;
  report: (error: unknown) => void;
  /** The owning module's maintenance copy (README §4.5): while it is on, the job does no work. */
  maintenance?: MaintenanceChecker;
}

/**
 * `POST /api/internal/jobs/{job}` (api.md §1): the `platform.call_job` bearer, an HMAC over `<job>.<unix seconds>` with
 * the shared consumer secret. An unknown job also answers 401, so the route tells a caller nothing without the secret.
 */
export function createJobRunner(
  jobs: Record<string, Job>,
  secrets: () => SharedSecrets = consumerSecrets,
  now: () => number = Date.now,
  logger: Pick<Logger, 'info'> = createLogger({ service: 'web', module: 'jobs' }),
) {
  return async (request: Request, name: string): Promise<HttpResult> => {
    const job = Object.hasOwn(jobs, name) ? jobs[name] : undefined;
    if (!job || !verifyConsumerToken(request.headers.get('authorization'), name, secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    // A 200, not a 503: a paused job is not a failure, so pg_net records success and nothing reaches Sentry.
    if ((await job.maintenance?.get())?.enabled) {
      logger.info('job skipped', { type: 'job_skipped', job: name, reason: 'maintenance' });
      return { status: 200, body: { skipped: 'maintenance' }, headers: { 'cache-control': 'no-store' } };
    }
    return reported(job.report, async () => ({ status: 200, body: await job.run(), headers: { 'cache-control': 'no-store' } }));
  };
}

type DeadLetterDepth = { deadLetterDepth: number };

/**
 * The `dead-letter-depth` alert (docs/operations/alerts.md §2): a Sentry message per module with any dead-lettered
 * message, the module in its text so Sentry keeps one issue per module, from the queue-metrics results. A failed reader already reported itself. Returns the alerted modules.
 */
export function alertDeadLetters(modules: readonly string[], settled: readonly PromiseSettledResult<DeadLetterDepth | DeadLetterDepth[]>[]): string[] {
  const alerted = modules.filter((_, i) => {
    const r = settled[i];
    return r?.status === 'fulfilled' && [r.value].flat().some((q) => q.deadLetterDepth > 0);
  });
  for (const module of alerted) reportAlert('dead-letter-depth', `RB-07: dead-letter queue not empty (dead-letter-depth, ${module})`, { module });
  return alerted;
}
