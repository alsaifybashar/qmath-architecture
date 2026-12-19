import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import type { ExamArtifacts } from '../../../src/exams/ai/index.js';
import { createExamsConsumer } from '../../../src/exams/events/index.js';
import { createExamsApi, type ExamsHandler } from '../../../src/exams/index.js';
import type { SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import type { ExamContentSource } from '../../../src/exams/templates/projection.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { verify } from '../profile/support.js';

export { contractErrors } from '../../../src/exams/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTEXM10C0RRE1AT10N001' };
export const SYSTEM = { kind: 'system' } as const;

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTEXM10${String(n).padStart(14, '0')}`;

export const COURSE = id(1);
export const TEMPLATE = id(2);
export const TOPIC = id(3);
/** True/false keyed true, true/false keyed false, and a symbolic item the SymPy grader settles later (ADR-0032). */
export const Q = { tfTrue: id(11), tfFalse: id(12), symbolic: id(13) } as const;
/** The exercise items of the same questions (ADR-0049): one question backs an exam question and an exercise. */
export const X = { tfTrue: id(14), tfFalse: id(15), symbolic: id(16) } as const;

export const START = { templateId: TEMPLATE, mode: 'timed' };

/**
 * A published three-question template of one free course with a pass ratio of 0.5 (ADR-0045), as the content.published
 * projection leaves it, and each question also published as an exercise (`X`).
 */
export async function seedExam(owner: pg.Client, opts: { durationSec?: number } = {}) {
  await owner.query(
    `insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
     values ($1, $2, 1, '{"en": "Exam", "sv": "Tenta"}', $3, 3, 0.5)`,
    [TEMPLATE, COURSE, opts.durationSec ?? 600],
  );
  await owner.query(
    `insert into exams.question_bank (item_id, item_type, question_id, version, course_id, type, stem, answer_key, topic_ids, published_at) values
       ($1, 'examQuestion', $1, 1, $4, 'tf', '{"en": "A", "sv": "A"}', 'true', $5, now()),
       ($2, 'examQuestion', $2, 1, $4, 'tf', '{"en": "B", "sv": "B"}', 'false', $5, now()),
       ($3, 'examQuestion', $3, 1, $4, 'symbolic', '{"en": "C", "sv": "C"}', '"x^2"', $5, now()),
       ($6, 'exercise', $1, 1, $4, 'tf', '{"en": "A", "sv": "A"}', 'true', $5, now()),
       ($7, 'exercise', $2, 1, $4, 'tf', '{"en": "B", "sv": "B"}', 'false', $5, now()),
       ($8, 'exercise', $3, 1, $4, 'symbolic', '{"en": "C", "sv": "C"}', '"x^2"', $5, now())`,
    [Q.tfTrue, Q.tfFalse, Q.symbolic, COURSE, [TOPIC], X.tfTrue, X.tfFalse, X.symbolic],
  );
}

/** An in-memory `exam-artifacts` bucket. */
export function memoryArtifacts(): ExamArtifacts & { files: Map<string, string>; down: boolean } {
  const files = new Map<string, string>();
  const store: ExamArtifacts & { files: Map<string, string>; down: boolean } = {
    files,
    /** Set to make every call fail, as a Storage outage would. */
    down: false,
    available: () => true,
    async put(key, body) {
      if (store.down) throw new Error('storage down');
      files.set(key, body);
    },
    async get(key) {
      if (store.down) throw new Error('storage down');
      const body = files.get(key);
      if (body === undefined) throw Object.assign(new Error('no such key'), { name: 'NoSuchKey' });
      return body;
    },
    async erase(userId) {
      if (store.down) throw new Error('storage down');
      const keys = [...files.keys()].filter((k) => k.startsWith(`${userId}/`));
      for (const k of keys) files.delete(k);
      return keys.length;
    },
  };
  return store;
}

/** A SymPy grader whose breaker is open: every synchronous check is deferred to `exams_symbolic`. */
export const openGrader: SymbolicGrader = {
  available: () => false,
  grade: async () => {
    throw new Error('breaker open');
  },
};

/** The student routes with the real verifier, idempotency store and the module's own maintenance copy. */
export function examsApi(db: ModuleDb, nowMs: number, configured = true, grader: SymbolicGrader = openGrader) {
  return createExamsApi({
    grader,
    db,
    maintenance: new MaintenanceChecker({ module: 'exams', load: maintenanceSource(db, 'exams'), ttlMs: 0 }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'exams') }),
    verifyToken: verify,
    accessToken: async (request) => bearerToken(request.headers.get('authorization')) ?? undefined,
    configured: () => configured,
    version: 'it',
    now: () => nowMs,
  });
}

/** Calls a handler like `route()` does: lower-case headers in the context and a JSON body. */
export function call<P>(
  handler: ExamsHandler<P>,
  path: string,
  init: { method?: string; token?: string | undefined; key?: string; body?: unknown; params?: P } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const request = new Request(`https://qmath.test/api/exams/v1${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
  });
  return handler(request, { correlationId: corr.correlationId, headers }, init.params as P);
}

/** The consumer route with a capturing export store; `consume(secret)` posts a signed request. */
export function consumerFor(db: ModuleDb, nowMs: number, content: ExamContentSource, artifacts = memoryArtifacts()) {
  const written: { key: string; body: string }[] = [];
  const consume = createExamsConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: async (key, body) => void written.push({ key, body }),
    artifacts,
    content,
    now: () => nowMs,
  });
  return {
    written,
    artifacts,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/exams', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('exams', secret, Math.floor(nowMs / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty exams_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_exams_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['exams_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'user.deleted': 'profile',
  'user.export.requested': 'profile',
  'content.published': 'content',
  'content.unpublished': 'content',
  'subscription.changed': 'billing',
  'config.deployed': 'admin',
  'ai.grading.completed': 'tutor',
};

/** An envelope from the detail-type's producer, its fixture data overridden by `data`. */
export function event<K extends DetailType>(type: K, data: Partial<EventData<K>>, opts: { eventId?: string; occurredAt?: Date } = {}) {
  const producer = SOURCES[type];
  if (producer === undefined) throw new Error(`no producer for ${type}`);
  return buildEnvelope(producer, type, { ...eventFixtures[type].data, ...data } as EventData<K>, { ...corr, ...opts });
}

/** The exams outbox rows of `type` for `userId` (or attempt), each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from exams.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('exams', r.envelope));
}
