import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createGamificationApi, type GamificationHandler } from '../../../src/gamification/index.js';
import { createCityEngine } from '../../../src/gamification/engine/index.js';
import { createGamificationConsumer, type WriteExportPart } from '../../../src/gamification/events/index.js';
import { verify } from '../profile/support.js';

export { contractErrors } from '../../../src/gamification/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTGAM07C0RRE1AT10N001' };

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTGAM07${String(n).padStart(14, '0')}`;

/** The student routes with the real verifier, idempotency store and the module's own maintenance copy. */
export function gamificationApi(db: ModuleDb, nowMs: number, maintenance?: MaintenanceChecker, configured = true) {
  return createGamificationApi({
    db,
    maintenance: maintenance ?? new MaintenanceChecker({ module: 'gamification', load: maintenanceSource(db, 'gamification'), ttlMs: 0 }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'gamification') }),
    verifyToken: verify,
    accessToken: async (request) => bearerToken(request.headers.get('authorization')) ?? undefined,
    configured: () => configured,
    version: 'it',
    now: () => nowMs,
    studyMap: true,
  });
}

/** Calls a handler like `route()` does: lower-case headers in the context and a JSON body (POST unless `method` says otherwise). */
export function call<P>(
  handler: GamificationHandler<P>,
  path: string,
  init: { method?: string; token?: string | undefined; key?: string; body?: unknown; params?: P; ip?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  if (init.ip !== undefined) headers['x-forwarded-for'] = init.ip;
  const body = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  const request = new Request(`https://qmath.test/api/gamification/v1${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
  });
  return handler(request, { correlationId: corr.correlationId, headers }, init.params as P);
}

/** The consumer route with a capturing export store; `consume(secret)` posts a signed `pg_net`-style request. */
export function consumerFor(db: ModuleDb, nowMs: number, writeExportPart?: WriteExportPart) {
  const written: { key: string; body: string }[] = [];
  const consume = createGamificationConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: writeExportPart ?? (async (key, body) => void written.push({ key, body })),
    engine: createCityEngine({ now: () => nowMs }),
    now: () => nowMs,
  });
  return {
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/gamification', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('gamification', secret, Math.floor(nowMs / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty gamification_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_gamification_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['gamification_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'user.created': 'profile',
  'lesson.completed': 'content',
  'exercise.attempted': 'exams',
  'exam.graded': 'exams',
  'planner.item.completed': 'planner',
  'study.streak.updated': 'planner',
  'profile.mastery.updated': 'adaptive',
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

/** The gamification outbox rows of `type` for `userId`, each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from gamification.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('gamification', r.envelope));
}
