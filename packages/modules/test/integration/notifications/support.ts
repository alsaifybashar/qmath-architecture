import { readFileSync } from 'node:fs';
import { bearerToken } from '@qmath/authz';
import { eventFixtures, type DetailType, type EventData } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createDispatcher, createUnsubscribe, resendSender, sendEmailBatch, type Recipient } from '../../../src/notifications/dispatcher/index.js';
import { createNotificationsConsumer } from '../../../src/notifications/events/index.js';
import { createNotificationsApi, type NotificationsHandler } from '../../../src/notifications/index.js';
import { SUPABASE_URL, signToken, verify } from '../profile/support.js';

export { contractErrors } from '../../../src/notifications/api/contract.test-helper.js';

export const SECRET = 's'.repeat(40);
export const corr = { correlationId: '01JTESTNTF08C0RRE1AT10N001' };
export const BASE = 'https://qmath.test/api/notifications/v1';

/** A synthetic ULID with no I, L, O or U: `id(n)` is distinct per `n`. */
export const id = (n: number) => `01JTESTNTF08${String(n).padStart(14, '0')}`;

/**
 * The local stack may predate the dispatcher and privacy migrations; CI's database job applies every migration first.
 * Applies the missing ones on `owner`, inside the caller's rolled-back transaction, so the shared database is unchanged.
 */
export async function ensureMigrations(owner: pg.Client): Promise<void> {
  const { rows } = await owner.query(`select 1 from pgmq.list_queues() where queue_name = 'notifications_email'`);
  if (rows.length > 0) return;
  for (const file of ['20261214130000_notifications_dispatcher.sql', '20261214130200_notifications_privacy.sql']) {
    await owner.query(readFileSync(new URL(`../../../../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
}

/** `sub` is a fixed auth ID unrelated to `qm:uid`, so a handler that read `sub` as the user would fail (api.md §2.1). */
export function tokenFor(uid: string): string {
  const now = Math.floor(Date.now() / 1000);
  return signToken({
    iss: `${SUPABASE_URL}/auth/v1`, aud: 'authenticated', role: 'authenticated', sub: '00000000-0000-4000-8000-000000000001', iat: now, exp: now + 3600,
    'qm:uid': uid, 'qm:tenant': 'b2c', 'qm:roles': ['student'], 'qm:tier': 'free',
  });
}

const maintenance = (db: ModuleDb) => new MaintenanceChecker({ module: 'notifications', load: maintenanceSource(db, 'notifications'), ttlMs: 0 });

export function notificationsApi(db: ModuleDb, configured = true) {
  return createNotificationsApi({
    db, maintenance: maintenance(db), idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'notifications') }),
    verifyToken: verify, accessToken: async (r) => bearerToken(r.headers.get('authorization')) ?? undefined, configured: () => configured, version: 'it',
  });
}

export const unsubscribeRoute = (db: ModuleDb) => createUnsubscribe({ db, maintenance: maintenance(db), secrets: () => ({ current: SECRET }) });

/** Calls a handler as `route()` does: lower-case headers in the context and a JSON body. */
export function call<P>(
  handler: NotificationsHandler<P>,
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

/** What the fake Resend API received: never sent anywhere. */
export interface Sent { to: string[]; subject: string; headers: Record<string, string>; key: string }

/**
 * The consumer route as apps/web composes it: the consumer with the real dispatcher, then one email batch. Email goes
 * through `resendSender` over a fake `fetch` (`status` per call), so no message ever leaves the test; `sent` records them.
 * `recipient` stands in for profile's address lookup with synthetic addresses.
 */
export function consumerFor(db: ModuleDb, opts: { status?: () => number; recipient?: (userId: string) => Promise<Recipient> } = {}) {
  const sent: Sent[] = [];
  const written: { key: string; body: string }[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    const status = opts.status?.() ?? 200;
    const body = JSON.parse(String(init.body)) as Omit<Sent, 'key'>;
    if (status < 300) sent.push({ to: body.to, subject: body.subject, headers: body.headers, key: new Headers(init.headers).get('idempotency-key') ?? '' });
    return new Response('{}', { status });
  }) as typeof globalThis.fetch;
  const send = resendSender({ apiKey: 're_test', from: 'Formla <no-reply@qmath.test>', fetch, failureThreshold: 2, openMs: 60_000 });
  const consume = createNotificationsConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async (key, body) => void written.push({ key, body }), notify: createDispatcher() });
  const email = {
    db, send, opsAddress: 'ops@qmath.test', appBaseUrl: 'https://app.qmath.test', unsubscribeSecret: () => ({ current: SECRET }),
    recipient: opts.recipient ?? (async (userId: string) => ({ email: `${userId.toLowerCase()}@example.invalid`, locale: 'sv' as const })),
  };
  return {
    sent,
    written,
    consume: (secret = SECRET) =>
      consume(
        new Request('https://qmath.test/api/internal/consumers/notifications', {
          method: 'POST',
          headers: { authorization: `Bearer ${signConsumerToken('notifications', secret, Math.floor(Date.now() / 1000))}` },
        }),
      ),
    sendEmail: () => sendEmailBatch(email),
  };
}

/** Starts from empty notifications queues inside the rolled-back transaction, so other suites' messages do not count. */
export const emptyQueues = (owner: pg.Client) =>
  owner.query('delete from pgmq.q_notifications_events; delete from pgmq.q_notifications_events_dlq; delete from pgmq.q_notifications_email; delete from pgmq.q_notifications_email_dlq');

/** Makes every message on `queue` visible again, as the visibility timeout would. */
export const expireVisibility = (owner: pg.Client, queue: string) => owner.query(`update pgmq."q_${queue}" set vt = now() - interval '1 second'`);

export const send = (owner: pg.Client, envelope: EventEnvelope | object, headers?: object) =>
  owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', ['notifications_events', JSON.stringify(envelope), JSON.stringify(headers ?? {})]);

const SOURCES: Partial<Record<DetailType, Parameters<typeof buildEnvelope>[0]>> = {
  'user.created': 'profile',
  'user.consent.changed': 'profile',
  'user.deletion.requested': 'profile',
  'user.deletion.cancelled': 'profile',
  'user.deleted': 'profile',
  'user.export.requested': 'profile',
  'exam.graded': 'exams',
  'achievement.unlocked': 'gamification',
  'city.level.changed': 'gamification',
  'payment.failed': 'billing',
  'ai.spend.threshold.crossed': 'tutor',
  'config.deployed': 'admin',
};

/** An envelope from the detail-type's producer, its fixture data overridden by `data`. */
export function event<K extends DetailType>(type: K, data: Partial<EventData<K>>, opts: { eventId?: string; occurredAt?: Date } = {}) {
  const producer = SOURCES[type];
  if (producer === undefined) throw new Error(`no producer for ${type}`);
  return buildEnvelope(producer, type, { ...eventFixtures[type].data, ...data } as EventData<K>, { ...corr, ...opts });
}

/** The notifications outbox rows of `type` whose `data.<field>` is `value`, each checked against the publisher contract. */
export async function outbox(owner: pg.Client, type: string, value: string, field = 'userId') {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from notifications.outbox where detail_type = $1 and envelope -> 'data' ->> $3 = $2 order by created_at, event_id`,
    [type, value, field],
  );
  return rows.map((r) => assertPublishable('notifications', r.envelope).data);
}

export async function inboxOf(owner: pg.Client, userId: string) {
  return (await owner.query<{ kind: string; dedupe_key: string }>('select kind, dedupe_key from notifications.inbox where user_id = $1 order by kind', [userId])).rows;
}

/** The email jobs waiting on notifications_email, as `detailType:userId`. */
export async function emailJobs(owner: pg.Client) {
  const { rows } = await owner.query<{ j: string }>(`select message ->> 'detailType' || ':' || coalesce(message ->> 'userId', 'ops') as j from pgmq.q_notifications_email order by msg_id`);
  return rows.map((r) => r.j);
}
