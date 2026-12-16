import { createBedrock, type Send } from '@qmath/ai-core';
import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { decodeFrames, type StreamFrame } from '@qmath/contracts/tutor-stream';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createTutorConsumer } from '../../../src/tutor/events/index.js';
import { createTutorApi, type TutorHandler } from '../../../src/tutor/index.js';
import { createTutorStream } from '../../../src/tutor/stream/index.js';
import { SUPABASE_URL, signToken, verify } from '../profile/support.js';

export { contractErrors } from '../../../src/tutor/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTTVT11C0RRE1AT10N001' };
export const SYSTEM = { kind: 'system' } as const;
export const BASE = 'https://qmath.test/api/tutor/v1';

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTTVT11${String(n).padStart(14, '0')}`;

/** A signed student token; `tier` is only the claim, which the tutor must not trust (api.md §2.1). */
export function tokenFor(uid: string, tier: 'free' | 'premium' = 'free'): string {
  const now = Math.floor(Date.now() / 1000);
  return signToken({
    iss: `${SUPABASE_URL}/auth/v1`, aud: 'authenticated', role: 'authenticated', sub: uid, iat: now, exp: now + 3600,
    'qm:uid': uid, 'qm:tenant': 'b2c', 'qm:roles': ['student'], 'qm:tier': tier,
  });
}

const maintenance = (db: ModuleDb) => new MaintenanceChecker({ module: 'tutor', load: maintenanceSource(db, 'tutor'), ttlMs: 0 });
const accessToken = async (request: Request) => bearerToken(request.headers.get('authorization')) ?? undefined;

export function tutorApi(db: ModuleDb, configured = true) {
  return createTutorApi({
    db, maintenance: maintenance(db), idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'tutor') }),
    verifyToken: verify, accessToken, configured: () => configured, version: 'it',
  });
}

/** Calls a handler as `route()` does: lower-case headers in the context and a JSON body. */
export function call<P>(
  handler: TutorHandler<P>,
  path: string,
  init: { method?: string; token?: string; key?: string; body?: unknown; params?: P } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.key !== undefined) headers['idempotency-key'] = init.key;
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const request = new Request(`${BASE}${path}`, { method: init.method ?? (body === undefined ? 'GET' : 'POST'), headers, ...(body === undefined ? {} : { body }) });
  return handler(request, { ...corr, headers }, init.params as P);
}

type StreamPart = { text: string } | { stop: string; usage: { inputTokens: number; outputTokens: number; totalTokens: number } } | Error;
const ANSWER: StreamPart[] = [{ text: 'Derivatan av $x^2$ är ' }, { text: '$2x$.' }, { stop: 'end_turn', usage: { inputTokens: 900, outputTokens: 120, totalTokens: 1020 } }];

/**
 * @qmath/ai-core's real Bedrock client (eu. profile check, per-profile breakers that open after one failure) over a
 * fake transport: no AWS call is ever made. `sent` lists the model IDs it was asked for, in order.
 */
export function fakeBedrock(script: (modelId: string) => StreamPart[] | Error = () => ANSWER) {
  const sent: string[] = [];
  const send: Send = async (command) => {
    const modelId = (command.input as { modelId: string }).modelId;
    sent.push(modelId);
    const parts = script(modelId);
    if (parts instanceof Error) throw parts;
    return {
      stream: (async function* () {
        for (const p of parts) {
          if (p instanceof Error) throw p;
          if ('text' in p) yield { contentBlockDelta: { delta: { text: p.text } } };
          else {
            yield { messageStop: { stopReason: p.stop } };
            yield { metadata: { usage: p.usage } };
          }
        }
      })(),
    };
  };
  return { sent, bedrock: createBedrock({ send, breaker: { failureThreshold: 1, openMs: 60_000 } }) };
}

export const named = (name: string) => Object.assign(new Error(name), { name });

export function tutorStream(db: ModuleDb, bedrock: ReturnType<typeof fakeBedrock>['bedrock']) {
  return createTutorStream({ db, maintenance: maintenance(db), verifyToken: verify, accessToken, bedrock, loadPack: async () => undefined });
}

/** The request of `POST /conversations/{id}/messages` for a lesson conversation. */
export function ask(conversationId: string, token: string, opts: { question?: string; contextId: string; mode?: 'normal' | 'deep'; headers?: Record<string, string> }) {
  const body = { question: opts.question ?? 'Vad är derivatan av x^2?', context: { contextType: 'lesson', contextId: opts.contextId }, locale: 'sv', mode: opts.mode ?? 'normal' };
  return new Request(`${BASE}/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'text/event-stream', ...opts.headers },
    body: JSON.stringify(body),
  });
}

export const frames = async (response: Response): Promise<StreamFrame[]> => decodeFrames(await response.text());

/** This month's limits and pools (micro-USD); `used` is spent so far. Replaces any rows of the month in the transaction. */
export async function seedPools(owner: pg.Client, pools: { free: number; paid: number; freeUsed?: number; paidUsed?: number }, quotas: object = {}) {
  const { rows } = await owner.query<{ v: number }>('select coalesce(max(version), 0) + 1 as v from tutor.ai_limits');
  const v = rows[0]?.v;
  await owner.query(
    `insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, quotas, reason, created_by)
     values ($1, $2::bigint + $3::bigint, $2, $3, $4, 'tut-11 integration test', 'ai-cap-recompute')`,
    [v, pools.free, pools.paid, JSON.stringify(quotas)],
  );
  await owner.query(`delete from tutor.reservations where month = date_trunc('month', now())::date`);
  await owner.query(`delete from tutor.spend_pools where month = date_trunc('month', now())::date`);
  await owner.query(
    `insert into tutor.spend_pools (month, tier, cap_micros, spent_micros, limits_version)
     values (date_trunc('month', now())::date, 'free', $1, $2, $5), (date_trunc('month', now())::date, 'paid', $3, $4, $5)`,
    [pools.free, pools.freeUsed ?? 0, pools.paid, pools.paidUsed ?? 0, v],
  );
}

/** A lesson conversation owned by `uid`, written as the owner. */
export async function seedConversation(owner: pg.Client, uid: string, conversationId: string, lessonId: string) {
  await owner.query(
    `insert into tutor.conversations (conversation_id, user_id, context_type, context_id, lesson_id, locale) values ($1, $2, 'lesson', $3, $3, 'sv')`,
    [conversationId, uid, lessonId],
  );
}

export function consumerFor(db: ModuleDb) {
  const written: { key: string; body: string }[] = [];
  const consume = createTutorConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async (key, body) => void written.push({ key, body }) });
  return {
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/tutor', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('tutor', secret, Math.floor(Date.now() / 1000))}` },
        }),
      ),
  };
}

/** Starts from an empty tutor_events inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueue = (owner: pg.Client) => owner.query('delete from pgmq.q_tutor_events');

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['tutor_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'exam.started': 'exams',
  'exam.submitted': 'exams',
  'ai.grading.requested': 'exams',
  'subscription.changed': 'billing',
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

/** The tutor outbox rows of `type` whose `data.<field>` is `value`, each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, value: string, field = 'userId') {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from tutor.outbox where detail_type = $1 and envelope -> 'data' ->> $3 = $2 order by created_at, event_id`,
    [type, value, field],
  );
  return rows.map((r) => assertPublishable('tutor', r.envelope).data);
}
