import { bearerToken } from '@qmath/authz';
import { buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type { Logger, MetricName } from '@qmath/server/obs';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createAnalyticsApi, type AnalyticsHandler } from '../../../src/analytics/index.js';
import { createAnalyticsConsumer, type WriteExportPart } from '../../../src/analytics/events/index.js';
import { verify } from '../profile/support.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTANA09C0RRE1AT10N001' };

/** The student routes with the real verifier, idempotency store and maintenance copy; metrics and logs are captured. */
export function analyticsApi(db: ModuleDb, nowMs: number, maintenance?: MaintenanceChecker) {
  const metrics: { name: MetricName; dimensions: unknown; value: number | undefined }[] = [];
  const logs: { msg: string; fields: unknown }[] = [];
  const log = (msg: string, fields?: unknown) => void logs.push({ msg, fields });
  const logger: Logger = { debug: log, info: log, warn: log, error: log, child: () => logger };
  const api = createAnalyticsApi({
    db,
    maintenance: maintenance ?? new MaintenanceChecker({ module: 'analytics', load: maintenanceSource(db, 'analytics'), ttlMs: 0 }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'analytics') }),
    verifyToken: verify,
    accessToken: async (request) => bearerToken(request.headers.get('authorization')),
    metrics: { increment: (name, dimensions, value) => void metrics.push({ name, dimensions, value }), gauge: () => undefined, observe: () => undefined },
    logger,
    configured: () => true,
    version: 'it',
    now: () => nowMs,
  });
  const dropped = (reason: string) =>
    metrics.filter((m) => (m.dimensions as { drop_reason?: string }).drop_reason === reason).reduce((n, m) => n + (m.value ?? 1), 0);
  return { api, metrics, logs, dropped };
}

/** Calls a handler like `route()` does: lower-case headers in the context, a JSON body and a fixed correlation ID. */
export function call(
  handler: AnalyticsHandler,
  path: string,
  init: { token?: string; key?: string; body?: unknown } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  const body = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  const request = new Request(`https://qmath.test/api/analytics/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    ...(body === undefined ? {} : { body }),
  });
  return handler(request, { correlationId: corr.correlationId, headers }, undefined);
}

/** The consumer route with a capturing export store; `consume(secret)` posts a signed `pg_net`-style request. */
export function consumerFor(db: ModuleDb, nowMs: number, writeExportPart?: WriteExportPart) {
  const written: { key: string; body: string }[] = [];
  const consume = createAnalyticsConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: writeExportPart ?? (async (key, body) => void written.push({ key, body })),
    now: () => nowMs,
  });
  return {
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/analytics', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('analytics', secret, Math.floor(nowMs / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty analytics_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_analytics_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['analytics_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

export const consent = (userId: string, analytics: boolean, occurredAt: Date, eventId?: string) =>
  buildEnvelope('profile', 'user.consent.changed', { userId, analytics, deviceSignals: false, marketingEmail: false, policyVersion: 'it-1' }, {
    ...corr,
    occurredAt,
    ...(eventId === undefined ? {} : { eventId }),
  });
