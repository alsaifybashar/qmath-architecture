import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createPlannerApi, type PlannerHandler } from '../../../src/planner/index.js';
import { createPlannerConsumer, type WriteExportPart } from '../../../src/planner/events/index.js';
import { verify } from '../profile/support.js';

export { contractErrors } from '../../../src/planner/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTPNR09C0RRE1AT10N001' };

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTPNR09${String(n).padStart(14, '0')}`;

/** The student routes with the real verifier, idempotency store and the module's own maintenance copy. */
export function plannerApi(db: ModuleDb, nowMs: number, maintenance?: MaintenanceChecker, configured = true) {
  return createPlannerApi({
    db,
    maintenance: maintenance ?? new MaintenanceChecker({ module: 'planner', load: maintenanceSource(db, 'planner'), ttlMs: 0 }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'planner') }),
    verifyToken: verify,
    accessToken: async (request) => bearerToken(request.headers.get('authorization')) ?? undefined,
    configured: () => configured,
    version: 'it',
    now: () => nowMs,
  });
}

/** Calls a handler like `route()` does: lower-case headers in the context and a JSON body (POST unless `method` says otherwise). */
export function call<P>(
  handler: PlannerHandler<P>,
  path: string,
  init: { method?: string; token?: string | undefined; key?: string; body?: unknown; params?: P } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  const body = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  const request = new Request(`https://qmath.test/api/planner/v1${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
  });
  return handler(request, { correlationId: corr.correlationId, headers }, init.params as P);
}

/** The consumer route with a capturing export store; `consume(secret)` posts a signed `pg_net`-style request. */
export function consumerFor(db: ModuleDb, nowMs: number, writeExportPart?: WriteExportPart) {
  const written: { key: string; body: string }[] = [];
  const consume = createPlannerConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: writeExportPart ?? (async (key, body) => void written.push({ key, body })),
    now: () => nowMs,
  });
  return {
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/planner', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('planner', secret, Math.floor(nowMs / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty planner_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_planner_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['planner_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'lesson.completed': 'content',
  'exercise.attempted': 'exams',
  'exam.graded': 'exams',
  'user.updated': 'profile',
  'profile.mastery.updated': 'adaptive',
  'user.deletion.requested': 'profile',
  'user.deletion.cancelled': 'profile',
  'user.deleted': 'profile',
  'user.export.requested': 'profile',
  'config.deployed': 'admin',
};

/** An envelope from the detail-type's producer, its fixture data overridden by `data`. */
export function event<K extends DetailType>(type: K, data: Partial<EventData<K>>, opts: { eventId?: string; occurredAt?: Date } = {}) {
  const producer = SOURCES[type];
  if (producer === undefined) throw new Error(`no producer for ${type}`);
  return buildEnvelope(producer, type, { ...eventFixtures[type].data, ...data } as EventData<K>, { ...corr, ...opts });
}

/** The planner outbox rows of `type` for `userId`, each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from planner.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('planner', r.envelope));
}
