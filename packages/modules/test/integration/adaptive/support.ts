import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import { onTestFailed } from 'vitest';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createAdaptiveApi, type AdaptiveHandler } from '../../../src/adaptive/index.js';
import { createAdaptiveConsumer, engineLearner, type WriteExportPart } from '../../../src/adaptive/events/index.js';
import { createAnswerHistory } from '../../../src/exams/answer-history/index.js';
import { createCoursePlan } from '../../../src/content/course-plan/index.js';
import { verify } from '../profile/support.js';

export { contractErrors } from '../../../src/adaptive/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTADP07C0RRE1AT10N001' };

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTADP07${String(n).padStart(14, '0')}`;

/** One transaction at a time: the handler reads exams side by side, but `rolledBackAdminDb` has one connection for all. */
function inTurn(db: ModuleDb): ModuleDb {
  let last: Promise<unknown> = Promise.resolve();
  return {
    ...db,
    run: (actor, fn) => {
      const next = last.then(() => db.run(actor, fn));
      last = next.catch(() => undefined);
      return next;
    },
  };
}

/** The student routes with the real verifier, idempotency store and the module's own maintenance copy; the order of a course only with `content`, the answers and open mistakes only with `exams`. */
export function adaptiveApi(db: ModuleDb, nowMs: number, maintenance?: MaintenanceChecker, configured = true, content?: ModuleDb, exams?: ModuleDb) {
  return createAdaptiveApi({
    db,
    maintenance: maintenance ?? new MaintenanceChecker({ module: 'adaptive', load: maintenanceSource(db, 'adaptive'), ttlMs: 0 }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'adaptive') }),
    verifyToken: verify,
    accessToken: async (request) => bearerToken(request.headers.get('authorization')) ?? undefined,
    exerciseOrder: content ? createCoursePlan(content).exerciseOrder : async () => [],
    ...(exams ? createAnswerHistory(inTurn(exams)) : { answers: async () => [], openMistakes: async () => [] }),
    onError: (error) => {
      throw error;
    },
    configured: () => configured,
    version: 'it',
    now: () => nowMs,
    random: () => 0.5,
  });
}

/** Calls a handler like `route()` does: lower-case headers in the context and a JSON body (POST when there is one). */
export function call<P>(
  handler: AdaptiveHandler<P>,
  path: string,
  init: { token?: string | undefined; key?: string; body?: unknown; params?: P } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  const body = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  const request = new Request(`https://qmath.test/api/adaptive/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    ...(body === undefined ? {} : { body }),
  });
  return handler(request, { correlationId: corr.correlationId, headers }, init.params as P);
}

/** The links between topics, only with `content`. */
export const linksFrom = (content?: ModuleDb) => (content ? createCoursePlan(content).topicLinks : async () => new Map<string, string[]>());

/**
 * The consumer route with the real engine and a capturing export store; `consume(secret)` posts a signed request. When the
 * test fails, every message the drain failed is printed with its error message, which the drain log leaves out on purpose.
 */
export function consumerFor(db: ModuleDb, nowMs: number, writeExportPart?: WriteExportPart, content?: ModuleDb) {
  const written: { key: string; body: string }[] = [];
  const failures: string[] = [];
  let thrown: unknown;
  onTestFailed(() => {
    if (failures.length > 0) process.stderr.write(`adaptive consumer, failed messages:\n${failures.join('\n')}\n`);
  });
  const consume = createAdaptiveConsumer({
    db: {
      ...db,
      run: (actor, fn) =>
        db.run(actor, fn).catch((error: unknown) => {
          thrown = error;
          throw error;
        }),
    },
    log: ({ outcome, msgId, detailType, errorName }) => {
      if (outcome === 'failed') failures.push(`${detailType ?? 'unknown detail-type'} (msg ${msgId}): ${thrown instanceof Error ? thrown.message : errorName}`);
      thrown = undefined;
    },
    secrets: () => ({ current: SECRET }),
    writeExportPart: writeExportPart ?? (async (key, body) => void written.push({ key, body })),
    learner: engineLearner,
    topicLinks: linksFrom(content),
    onError: (error) => {
      throw error;
    },
    now: () => nowMs,
  });
  return {
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/adaptive', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('adaptive', secret, Math.floor(nowMs / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty adaptive_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_adaptive_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['adaptive_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'user.created': 'profile',
  'user.deleted': 'profile',
  'user.export.requested': 'profile',
  'content.published': 'content',
  'content.unpublished': 'content',
  'lesson.completed': 'content',
  'exercise.attempted': 'exams',
  'exam.graded': 'exams',
  'tutor.question.answered': 'tutor',
  'study.streak.updated': 'planner',
  'achievement.unlocked': 'gamification',
  'subscription.changed': 'billing',
  'config.deployed': 'admin',
};

/** An envelope from the detail-type's producer, its fixture data overridden by `data`. */
export function event<K extends DetailType>(type: K, data: Partial<EventData<K>>, opts: { eventId?: string; occurredAt?: Date } = {}) {
  const producer = SOURCES[type];
  if (producer === undefined) throw new Error(`no producer for ${type}`);
  return buildEnvelope(producer, type, { ...eventFixtures[type].data, ...data } as EventData<K>, { ...corr, ...opts });
}

/** The data of the adaptive outbox rows of `type` for `userId`, each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from adaptive.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('adaptive', r.envelope));
}
