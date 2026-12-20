import { bearerToken } from '@qmath/authz';
import { GDPR_PARTICIPANT_MODULES, eventFixtures } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, signConsumerToken, type EventEnvelope } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { maintenanceSource } from '../../../src/maintenance.js';
import { createProfileConsumer } from '../../../src/profile/events/index.js';
import {
  archiveKey,
  assembleExports,
  expireExports,
  finalizeErasure,
  type ExportStore,
  type LedgerEntry,
} from '../../../src/profile/gdpr-orchestrator/index.js';
import { createProfileApi } from '../../../src/profile/index.js';
import { profilePrivacy } from '../../../src/profile/privacy/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { contractErrors, signIn, verify } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const SECRET = 's'.repeat(40);
const SYSTEM = { kind: 'system' } as const;
const corr = { correlationId: '01JTESTPRF08EVENTC0RR00001' };

function consumerFor(db: ModuleDb) {
  const consume = createProfileConsumer({ db, secrets: () => ({ current: SECRET }), now: () => NOW_MS });
  return (secret = SECRET) =>
    consume(
      new Request('https://qmath.test/api/internal/consumers/profile', {
        method: 'POST',
        headers: { authorization: `Bearer ${signConsumerToken('profile', secret, Math.floor(NOW_MS / 1000))}` },
      }),
    );
}

/** Starts from an empty profile_events inside the rolled-back transaction, so other suites' messages do not count. */
async function emptyQueue(owner: pg.Client) {
  await owner.query('delete from pgmq.q_profile_events');
}
const send = (owner: pg.Client, envelope: EventEnvelope | object) => owner.query('select pgmq.send($1, $2::jsonb)', ['profile_events', JSON.stringify(envelope)]);

/** The gdpr-exports bucket in memory, as Supabase Storage would hold it. */
function memoryExports() {
  const files = new Map<string, Uint8Array>();
  const store: ExportStore = {
    get: async (key) => files.get(key) ?? Promise.reject(new Error(`NoSuchKey ${key}`)),
    put: async (key, body) => void files.set(key, body),
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
    sign: async (key, ttl) => `https://storage.test/gdpr-exports/${key}?ttl=${ttl}`,
  };
  return { files, store };
}

async function outbox(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from profile.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('profile', r.envelope).data);
}

const subscription = (userId: string, tier: 'free' | 'premium', created: number, eventId?: string) =>
  buildEnvelope('billing', 'subscription.changed', { ...eventFixtures['subscription.changed'].data, userId, tier, stripeEventCreated: created }, {
    ...corr,
    ...(eventId === undefined ? {} : { eventId }),
  });

describe.skipIf(url === undefined)('profile consumer against Postgres', () => {
  it('applies subscription.changed with a time guard, once per eventId, drops tombstoned users and dead-letters poison', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const consume = consumerFor(dbFor('profile'));
      await emptyQueue(owner);
      const a = await signIn(owner, NOW_MS, 'prf08-sub-a');
      const b = await signIn(owner, NOW_MS, 'prf08-sub-b');
      await owner.query('insert into profile.users (user_id) values ($1), ($2)', [a.uid, b.uid]);
      await owner.query('insert into profile.tombstones (user_id) values ($1)', [b.uid]);
      const newer = subscription(a.uid, 'premium', 1_800_000_200, '01JTESTPRF08SVBEVENT000001');
      const poison = { ...subscription(a.uid, 'premium', 1_800_000_300), data: { ...newer.data, tier: 'platinum' } };
      for (const e of [newer, subscription(a.uid, 'free', 1_800_000_100), newer, subscription(b.uid, 'premium', 1_800_000_200), poison]) await send(owner, e);

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ read: 5, handled: 2, duplicate: 1, tombstoned: 1, ignored: 0, 'dead-lettered': 1, failed: 0 });
      const tiers = await owner.query('select user_id, tier, extract(epoch from tier_changed_at)::int as at from profile.users where user_id = any ($1) order by user_id', [
        [a.uid, b.uid],
      ]);
      expect(tiers.rows).toEqual(
        [
          { user_id: a.uid, tier: 'premium', at: 1_800_000_200 },
          { user_id: b.uid, tier: 'free', at: null },
        ].sort((x, y) => x.user_id.localeCompare(y.user_id)),
      );
      const dlq = await owner.query<{ reason: string }>(
        `select headers ->> 'dlq-reason' as reason from pgmq.q_profile_events_dlq where message -> 'meta' ->> 'eventId' = $1`,
        [poison.meta.eventId],
      );
      expect(dlq.rows).toEqual([{ reason: 'invalid-detail' }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_profile_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('moves a message read more than 5 times to profile_events_dlq instead of handling it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const consume = consumerFor(dbFor('profile'));
      await emptyQueue(owner);
      const a = await signIn(owner, NOW_MS, 'prf08-dlq');
      await owner.query('insert into profile.users (user_id) values ($1)', [a.uid]);
      const e = subscription(a.uid, 'premium', 1_800_000_200);
      await send(owner, e);
      await owner.query('update pgmq.q_profile_events set read_ct = 5');
      expect((await consume()).body).toMatchObject({ read: 0, handled: 0 });
      const dlq = await owner.query(`select headers ->> 'dlq-read-ct' as n from pgmq.q_profile_events_dlq where message -> 'meta' ->> 'eventId' = $1`, [e.meta.eventId]);
      expect(dlq.rows).toEqual([{ n: '6' }]);
      expect((await owner.query('select tier from profile.users where user_id = $1', [a.uid])).rows).toEqual([{ tier: 'free' }]);
    } finally {
      await rollback();
    }
  });

  // shortcut: sends config.deployed on profile_events, where the consumer reads it today; move it to profile_config when ADR-0046 is built.
  it('config.deployed sets the maintenance copy and an older one does not undo it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const consume = consumerFor(dbFor('profile'));
      await emptyQueue(owner);
      await owner.query('delete from profile.maintenance_state');
      const at = (s: number) => ({ ...corr, occurredAt: new Date(Date.UTC(2099, 0, 1, 0, 0, s)) });
      await send(owner, buildEnvelope('admin', 'config.deployed', { profile: 'maintenance', version: 'it-2', modulesInMaintenance: ['profile'] }, at(2)));
      await send(owner, buildEnvelope('admin', 'config.deployed', { profile: 'maintenance', version: 'it-1', modulesInMaintenance: [] }, at(1)));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(await maintenanceSource(dbFor('profile'), 'profile')('profile')).toEqual({ enabled: true, until: null });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('profile GDPR export and erasure against Postgres', () => {
  it('runs export parts and a self-service erasure from request to finalisation, failing closed while the ledger is down', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('profile');
      const consume = consumerFor(db);
      const api = createProfileApi({
        db,
        verify,
        token: async (request) => bearerToken(request.headers.get('authorization')),
        idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') }),
        maintenance: new MaintenanceChecker({ module: 'profile', load: async () => undefined }),
        signExportUrl: async () => 'https://storage.example.invalid/x',
        version: 'it',
        now: () => new Date(NOW_MS),
      });
      const call = (method: string, body?: unknown) =>
        new Request('https://qmath.test/api/profile/v1/me', {
          method,
          headers: { authorization: `Bearer ${a.token()}` },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const ctx = { correlationId: corr.correlationId, headers: {} };
      await emptyQueue(owner);
      const a = await signIn(owner, NOW_MS, 'prf08-gdpr');
      await api.getMe(call('GET'));
      await api.putConsent(call('PUT', { analytics: true, deviceSignals: true, marketingEmail: false, policyVersion: 'p1', bannerHash: 'h' }), ctx);

      // Export: a part counts only for the module that sent it.
      const exportId = ((await api.requestExport(call('POST'), ctx)).body as { exportRequestId: string }).exportRequestId;
      const part = { exportRequestId: exportId, module: 'billing', s3Key: `staging/${exportId}/billing.json`, bytes: 10 } as const;
      await send(owner, buildEnvelope('content', 'gdpr.export.part.ready', part, corr));
      await send(owner, buildEnvelope('billing', 'gdpr.export.part.ready', part, corr));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect((await owner.query('select status, completed_participants from profile.dsr where request_id = $1', [exportId])).rows).toEqual([
        { status: 'PROCESSING', completed_participants: ['billing'] },
      ]);
      const exported = await db.run(SYSTEM, (tx) => profilePrivacy.export(tx, a.uid));
      expect(exported).toMatchObject({ module: 'profile', identity: { user_id: a.uid }, user: { user_id: a.uid }, consentLog: [{ policy_version: 'p1' }] });

      // Erasure: grace, then erasure-execute emits user.deleted.
      const { erasureRequestId } = (await api.deleteMe(call('DELETE', { confirm: 'DELETE' }), ctx)).body as { erasureRequestId: string };
      await owner.query(`update profile.dsr set execute_at = now() - interval '1 minute' where request_id = $1`, [erasureRequestId]);
      await owner.query('select profile.erasure_execute()');
      expect(await outbox(owner, 'user.deleted', a.uid)).toEqual([expect.objectContaining({ userId: a.uid, erasureRequestId, requestedBy: 'self' })]);
      await expect(db.run(SYSTEM, (tx) => profilePrivacy.erase(tx, a.uid))).rejects.toThrow(/not ready/);
      const ledger: LedgerEntry[] = [];
      const storage = memoryExports();
      storage.files.set(`staging/${exportId}/billing.json`, new Uint8Array([1]));
      const deps = { db, ledger: { put: async (e: LedgerEntry) => void ledger.push(e) }, exports: storage.store, now: () => new Date(NOW_MS) };

      // Once erasure has started, an export whose parts are all in gets no archive.
      await owner.query('update profile.dsr set completed_participants = participants where request_id = $1', [exportId]);
      expect(await assembleExports(deps)).toEqual({ assembled: 0, assembleFailed: 0 });
      expect(await finalizeErasure(deps, erasureRequestId)).toBe('not-ready');

      // Participants acknowledge; a forged acknowledgement (content naming exams) changes nothing.
      const done = (module: (typeof GDPR_PARTICIPANT_MODULES)[number], source = module) =>
        buildEnvelope(source, 'gdpr.erasure.completed', { erasureRequestId, userId: a.uid, module, deletedCounts: {} }, corr);
      await send(owner, done('exams', 'content'));
      for (const m of GDPR_PARTICIPANT_MODULES) await send(owner, done(m));
      await send(owner, done('exams'));
      expect((await consume()).body).toMatchObject({ handled: GDPR_PARTICIPANT_MODULES.length + 2, failed: 0, 'dead-lettered': 0 });
      const tracker = await owner.query<{ ready: boolean }>('select participants <@ completed_participants as ready from profile.dsr where request_id = $1', [erasureRequestId]);
      expect(tracker.rows).toEqual([{ ready: true }]);

      // Ledger outage: the profile rows go, but the auth user, identity and tracker stay until the ledger is written.
      const down = { ...deps, ledger: { put: async () => Promise.reject(new Error('audit bucket unavailable')) } };
      await expect(finalizeErasure(down, erasureRequestId)).rejects.toThrow('audit bucket unavailable');
      const state = async () =>
        (
          await owner.query(
            `select (select count(*)::int from profile.users where user_id = $1) as users,
                    (select count(*)::int from profile.identity_map where user_id = $1) as identity,
                    (select count(*)::int from auth.users where id = $2) as auth,
                    (select count(*)::int from profile.tombstones where user_id = $1) as tombstone,
                    (select status from profile.dsr where request_id = $3) as status`,
            [a.uid, a.authId, erasureRequestId],
          )
        ).rows[0];
      expect(await state()).toEqual({ users: 0, identity: 1, auth: 1, tombstone: 0, status: 'IN_PROGRESS' });
      expect(await outbox(owner, 'user.erasure.finalized', a.uid)).toEqual([]);

      expect(await finalizeErasure(deps, erasureRequestId)).toBe('finalized');
      expect([...storage.files.keys()]).toEqual([]);
      expect(ledger).toEqual([{ erasureRequestId, qmathUserId: a.uid, erasedAt: expect.any(String), stores: ['profile', ...GDPR_PARTICIPANT_MODULES] }]);
      expect(await state()).toEqual({ users: 0, identity: 0, auth: 0, tombstone: 1, status: 'COMPLETED' });
      expect(await finalizeErasure(deps, erasureRequestId)).toBe('not-ready');
      expect(await outbox(owner, 'user.erasure.finalized', a.uid)).toEqual([{ erasureRequestId, userId: a.uid, finalizedAt: expect.any(String) }]);
      expect(await db.run(SYSTEM, (tx) => profilePrivacy.erase(tx, a.uid))).toEqual({ deletedCounts: {} });

      // After finalisation: a still-valid token gets no profile back, and late events for the user are dropped.
      // Should be 401 UNAUTHENTICATED; today it is the identity_map FK violation (see the it.fails in routes.test.ts).
      await expect(api.getMe(call('GET'))).rejects.toThrow();
      expect((await owner.query('select 1 from profile.users where user_id = $1', [a.uid])).rows).toHaveLength(0);
      await send(owner, subscription(a.uid, 'premium', 1_800_000_200));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1 });
    } finally {
      await rollback();
    }
  });

  it('assembles a finished export, serves a signed URL to its owner only, and expires it after 7 days', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('profile');
      const consume = consumerFor(db);
      const storage = memoryExports();
      const deps = { db, exports: storage.store, now: () => new Date(NOW_MS) };
      const api = createProfileApi({
        db,
        verify,
        token: async (request) => bearerToken(request.headers.get('authorization')),
        idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') }),
        maintenance: new MaintenanceChecker({ module: 'profile', load: async () => undefined }),
        signExportUrl: (_userId, id, ttl) => storage.store.sign(archiveKey(id), ttl),
        version: 'it',
        now: () => new Date(NOW_MS),
      });
      await emptyQueue(owner);
      const a = await signIn(owner, NOW_MS, 'd05-export-a');
      const b = await signIn(owner, NOW_MS, 'd05-export-b');
      const as = (user: typeof a, method: string) =>
        new Request('https://qmath.test/api/profile/v1/me/exports', { method, headers: { authorization: `Bearer ${user.token()}` } });
      await api.getMe(as(a, 'GET'));
      const ctx = { correlationId: corr.correlationId, headers: {} };
      const id = ((await api.requestExport(as(a, 'POST'), ctx)).body as { exportRequestId: string }).exportRequestId;

      for (const m of GDPR_PARTICIPANT_MODULES) {
        storage.files.set(`staging/${id}/${m}.json`, new TextEncoder().encode(JSON.stringify({ module: m })));
        await send(owner, buildEnvelope(m, 'gdpr.export.part.ready', { exportRequestId: id, module: m, s3Key: `staging/${id}/${m}.json`, bytes: 1 }, corr));
      }
      expect((await consume()).body).toMatchObject({ handled: GDPR_PARTICIPANT_MODULES.length, failed: 0 });
      expect((await api.getExport(as(a, 'GET'), id)).body).toMatchObject({ status: 'PROCESSING' });

      expect(await assembleExports(deps)).toEqual({ assembled: 1, assembleFailed: 0 });
      expect(storage.files.has(archiveKey(id))).toBe(true);
      const expiresAt = new Date(Math.floor(NOW_MS / 1000) * 1000 + 7 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      expect(await outbox(owner, 'user.export.ready', a.uid)).toEqual([{ exportRequestId: id, userId: a.uid, expiresAt }]);
      expect((await api.getExport(as(a, 'GET'), id)).body).toEqual({
        exportRequestId: id, status: 'READY', requestedAt: expect.any(String), expiresAt,
        downloadUrl: `https://storage.test/gdpr-exports/exports/qmath-export-${id}.zip?ttl=900`,
      });
      await expect(api.getExport(as(b, 'GET'), id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const list = (user: typeof a, query = '') =>
        api.listExports(new Request(`https://qmath.test/api/profile/v1/me/exports${query}`, { headers: { authorization: `Bearer ${user.token()}` } }));
      expect((await list(a)).body).toEqual({ items: [{ exportRequestId: id, status: 'READY', requestedAt: expect.any(String), expiresAt }], nextCursor: null });
      expect(contractErrors('ExportPage', (await list(a)).body)).toEqual([]);
      expect((await list(b)).body).toEqual({ items: [], nextCursor: null });
      // A second run neither rebuilds nor announces it again.
      expect(await assembleExports(deps)).toEqual({ assembled: 0, assembleFailed: 0 });
      expect(await outbox(owner, 'user.export.ready', a.uid)).toHaveLength(1);

      // Not yet due: nothing is deleted.
      expect(await expireExports(deps)).toEqual({ expired: 0, expireFailed: 0 });
      await owner.query(`update profile.dsr set expires_at = now() - interval '1 day' where request_id = $1`, [id]);
      expect((await api.getExport(as(a, 'GET'), id)).body).toMatchObject({ status: 'EXPIRED' });
      // b's export never got all its parts: after 7 days its parts go and it is FAILED.
      const stuck = '01JTESTD05STVCK00000000001';
      await owner.query(
        `insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants, created_at)
         values ($1, $2, 'export', 'PROCESSING', 'student', '{billing,content}', now() - interval '8 days')`,
        [stuck, b.uid],
      );
      storage.files.set(`staging/${stuck}/billing.json`, new Uint8Array([1]));
      expect(await expireExports(deps)).toEqual({ expired: 2, expireFailed: 0 });
      expect([...storage.files.keys()]).toEqual([]);
      expect((await owner.query('select status from profile.dsr where request_id = $1', [stuck])).rows).toEqual([{ status: 'FAILED' }]);
      expect((await list(b)).body).toMatchObject({ items: [{ exportRequestId: stuck, status: 'FAILED' }], nextCursor: null });
      const after = (await api.getExport(as(a, 'GET'), id)).body;
      expect(after).toMatchObject({ status: 'EXPIRED' });
      expect(after).not.toHaveProperty('downloadUrl');
    } finally {
      await rollback();
    }
  });
});
