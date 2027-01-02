import { bearerToken } from '@qmath/authz';
import { assertPublishable } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { applyConfigDeployed, maintenanceSource } from '../../../src/maintenance.js';
import { createProfileApi } from '../../../src/profile/index.js';
import { profileHealth } from '../../../src/profile/ops/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { contractErrors, otherKey, runHook, signIn, signToken, verify } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const BASE = 'https://qmath.test/api/profile/v1';
const CONSENT = { analytics: true, deviceSignals: false, marketingEmail: true, policyVersion: '2026-12', bannerHash: 'sha256-synthetic' };

function profileApi(db: ModuleDb, signExportUrl?: (userId: string, id: string, ttl: number) => Promise<string>) {
  return createProfileApi({
    db,
    verify,
    token: async (request) => bearerToken(request.headers.get('authorization')),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') }),
    maintenance: new MaintenanceChecker({ module: 'profile', load: maintenanceSource(db, 'profile'), ttlMs: 0 }),
    hasVerifiedFactor: async () => false,
    signExportUrl: signExportUrl ?? (async (_u, id, ttl) => `https://storage.example.invalid/exports/${id}?ttl=${ttl}`),
    version: 'it',
    now: () => new Date(NOW_MS),
  });
}

const req = (method: string, path: string, token?: string, body?: unknown) =>
  new Request(`${BASE}${path}`, {
    method,
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const ctx = (key?: string) => ({ correlationId: '01JTESTPRF08C0RRE1AT10N001', headers: key === undefined ? {} : { 'idempotency-key': key } });

async function events(owner: pg.Client, type: string, userId: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(
    `select envelope from profile.outbox where detail_type = $1 and envelope -> 'data' ->> 'userId' = $2 order by created_at, event_id`,
    [type, userId],
  );
  return rows.map((r) => assertPublishable('profile', r.envelope).data);
}

describe.skipIf(url === undefined)('profile access-token hook against Postgres', () => {
  it('maps the auth user to one qmathUserId, adds the qm: claims and refuses a malformed event', async () => {
    const { owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const a = await signIn(owner, NOW_MS, 'prf08-hook');
      expect(a.uid).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      const again = (await runHook(owner, { user_id: a.authId, claims: { sub: a.authId, custom: 1 } })) as Record<string, unknown>;
      expect(again).toEqual({ sub: a.authId, custom: 1, 'qm:uid': a.uid, 'qm:tenant': 'b2c', 'qm:roles': ['student'], 'qm:tier': 'free' });
      const { rows } = await owner.query('select user_id from profile.identity_map where auth_user_id = $1', [a.authId]);
      expect(rows).toEqual([{ user_id: a.uid }]);

      const grants = await owner.query(
        `select has_function_privilege('supabase_auth_admin', 'profile.access_token_hook(jsonb)', 'execute') as auth_admin`,
      );
      expect(grants.rows[0]).toEqual({ auth_admin: true });
      await owner.query('savepoint bad');
      await expect(runHook(owner, { claims: {} })).rejects.toThrow(/event without user_id or claims/);
      await owner.query('rollback to savepoint bad');
      await expect(runHook(owner, { user_id: a.authId, claims: 'x' })).rejects.toThrow(/event without user_id or claims/);
      await owner.query('rollback to savepoint bad');
      for (const role of ['authenticated', 'anon']) {
        await owner.query(`set local role ${role}`);
        await expect(owner.query('select profile.access_token_hook($1::jsonb)', [JSON.stringify({ user_id: a.authId, claims: {} })])).rejects.toThrow(
          /permission denied/,
        );
        await owner.query('rollback to savepoint bad');
      }
    } finally {
      await rollback();
    }
  });

  // events.md §4: the hook emits user.created when it first maps the user, and never on a later token issue.
  it('emits user.created once, on first sign-in only', async () => {
    const { owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const a = await signIn(owner, NOW_MS, 'prf08-created');
      const createdAt = (await owner.query<{ c: Date }>('select created_at as c from profile.identity_map where user_id = $1', [a.uid])).rows[0]?.c as Date;
      const expected = [{ userId: a.uid, locale: 'sv', signUpMethod: 'email', createdAt: createdAt.toISOString().replace(/\.\d{3}Z$/, 'Z') }];
      expect(await events(owner, 'user.created', a.uid)).toEqual(expected);
      await runHook(owner, { user_id: a.authId, claims: { sub: a.authId, app_metadata: { provider: 'google' } } });
      expect(await events(owner, 'user.created', a.uid)).toEqual(expected);
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('profile routes against Postgres', () => {
  it('rejects a missing, foreign-signed or qm:uid-less token with 401 and never uses sub as the user ID', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = profileApi(dbFor('profile'));
      const a = await signIn(owner, NOW_MS, 'prf08-auth');
      await owner.query('delete from profile.users where user_id = $1', [a.uid]);
      const forged = signToken(JSON.parse(Buffer.from(a.token().split('.')[1] as string, 'base64url').toString()), otherKey);
      for (const token of [undefined, forged, a.token({ drop: ['qm:uid'] }), a.token({ drop: ['qm:tenant'] }), a.token({ drop: ['role'] })]) {
        await expect(api.getMe(req('GET', '/me', token))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      }
      expect((await owner.query('select 1 from profile.users where user_id = $1', [a.uid])).rows).toHaveLength(0);
    } finally {
      await rollback();
    }
  });

  it('serves me, consent, export and erasure to the contract, with their events and idempotency', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = profileApi(dbFor('profile'));
      const a = await signIn(owner, NOW_MS, 'prf08-journey');
      const t = a.token();

      const me = await api.getMe(req('GET', '/me', t));
      expect(me.status).toBe(200);
      expect(contractErrors('Profile', me.body)).toEqual([]);
      expect(me.body).toMatchObject({ userId: a.uid, locale: 'sv', tier: 'free', consent: { analytics: false, policyVersion: '' } });

      const patch = { displayName: 'Synthetic Student', timezone: 'Europe/Helsinki', theme: 'dark', firstName: 'Ada', lastName: 'Lovelace', dateOfBirth: '2004-02-29', university: 'KTH', studyYear: 2, program: 'Physics' };
      const key = '01JTESTPRF08KEY00000000001';
      const patched = await api.patchMe(req('PATCH', '/me', t, patch), ctx(key));
      expect(contractErrors('Profile', patched.body)).toEqual([]);
      expect(patched.body).toMatchObject(patch);
      expect(await api.patchMe(req('PATCH', '/me', t, patch), ctx(key))).toEqual(patched);
      await expect(api.patchMe(req('PATCH', '/me', t, { theme: 'light' }), ctx(key))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
      // Events carry IDs and field names only, never the new display name.
      expect(await events(owner, 'user.updated', a.uid)).toEqual([{ userId: a.uid, changed: ['displayName', 'timezone'] }]);
      await expect(api.patchMe(req('PATCH', '/me', t, { locale: 'de' }), ctx())).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(api.patchMe(req('PATCH', '/me', t, {}), ctx())).rejects.toMatchObject({ status: 400 });

      const put = await api.putConsent(req('PUT', '/me/consent', t, CONSENT), ctx());
      expect(contractErrors('ConsentState', put.body)).toEqual([]);
      await api.putConsent(req('PUT', '/me/consent', t, { ...CONSENT, analytics: false }), ctx());
      const consent = await api.getConsent(req('GET', '/me/consent', t));
      expect(consent.body).toMatchObject({ analytics: false, marketingEmail: true, policyVersion: '2026-12' });
      expect((await owner.query('select count(*)::int as n from profile.consent_log where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 2 });
      expect((await events(owner, 'user.consent.changed', a.uid)).map((d) => (d as { analytics: boolean }).analytics)).toEqual([true, false]);

      await expect(api.requestExport(req('POST', '/me/exports', a.token({ authAgeSec: 600 })), ctx())).rejects.toMatchObject({
        status: 401,
        code: 'REAUTH_REQUIRED',
      });
      const exported = await api.requestExport(req('POST', '/me/exports', t), ctx());
      expect(exported.status).toBe(202);
      expect(contractErrors('ExportAccepted', exported.body)).toEqual([]);
      const exportId = (exported.body as { exportRequestId: string }).exportRequestId;
      await expect(api.requestExport(req('POST', '/me/exports', t), ctx())).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
      expect(await events(owner, 'user.export.requested', a.uid)).toEqual([{ exportRequestId: exportId, userId: a.uid }]);
      const pending = await api.getExport(req('GET', `/me/exports/${exportId}`, t), exportId);
      expect(contractErrors('ExportStatus', pending.body)).toEqual([]);
      expect(pending.body).toMatchObject({ status: 'PENDING' });
      await owner.query(`update profile.dsr set status = 'READY', expires_at = now() + interval '7 days' where request_id = $1`, [exportId]);
      const ready = await api.getExport(req('GET', `/me/exports/${exportId}`, t), exportId);
      expect(contractErrors('ExportStatus', ready.body)).toEqual([]);
      expect(ready.body).toMatchObject({ status: 'READY', downloadUrl: `https://storage.example.invalid/exports/${exportId}?ttl=900` });
      await expect(api.getExport(req('GET', '/me/exports/not-a-ulid', t), 'not-a-ulid')).rejects.toMatchObject({ status: 404 });

      await expect(api.deleteMe(req('DELETE', '/me', t, { confirm: 'delete' }), ctx())).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(api.deleteMe(req('DELETE', '/me', a.token({ authAgeSec: 600 }), { confirm: 'DELETE' }), ctx())).rejects.toMatchObject({
        code: 'REAUTH_REQUIRED',
      });
      await owner.query('insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1)', [a.authId]);
      const erased = await api.deleteMe(req('DELETE', '/me', t, { confirm: 'DELETE' }), ctx());
      expect(erased.status).toBe(202);
      expect(contractErrors('ErasureAccepted', erased.body)).toEqual([]);
      const { erasureRequestId, executeAt } = erased.body as { erasureRequestId: string; executeAt: string };
      expect(Date.parse(executeAt) - NOW_MS).toBeGreaterThan(7 * 86_400_000 - 1000);
      expect((await api.deleteMe(req('DELETE', '/me', t, { confirm: 'DELETE' }), ctx())).body).toEqual(erased.body);
      const auth = await owner.query<{ banned: boolean; sessions: number }>(
        `select banned_until > now() as banned, (select count(*)::int from auth.sessions where user_id = $1) as sessions from auth.users where id = $1`,
        [a.authId],
      );
      expect(auth.rows[0]).toEqual({ banned: true, sessions: 0 });
      expect(await events(owner, 'user.deletion.requested', a.uid)).toEqual([{ userId: a.uid, erasureRequestId, requestedBy: 'self', executeAt }]);
      const status = await api.getErasure(req('GET', `/me/erasure/${erasureRequestId}`, t), erasureRequestId);
      expect(contractErrors('ErasureStatus', status.body)).toEqual([]);
      expect(status.body).toEqual({ erasureRequestId, status: 'GRACE', executeAt });
    } finally {
      await rollback();
    }
  });

  it("isolates students by qm:uid: another user's rows are invisible and cannot be written", async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('profile');
      const api = profileApi(db);
      const a = await signIn(owner, NOW_MS, 'prf08-rls-a');
      const b = await signIn(owner, NOW_MS, 'prf08-rls-b');
      await api.putConsent(req('PUT', '/me/consent', a.token(), CONSENT), ctx());
      const exportId = ((await api.requestExport(req('POST', '/me/exports', a.token()), ctx())).body as { exportRequestId: string }).exportRequestId;
      const erasureId = ((await api.deleteMe(req('DELETE', '/me', a.token(), { confirm: 'DELETE' }), ctx())).body as { erasureRequestId: string })
        .erasureRequestId;

      await expect(api.getExport(req('GET', '', b.token()), exportId)).rejects.toMatchObject({ status: 404 });
      await expect(api.getErasure(req('GET', '', b.token()), erasureId)).rejects.toMatchObject({ status: 404 });
      expect((await api.getConsent(req('GET', '/me/consent', b.token()))).body).toMatchObject({ analytics: false, policyVersion: '' });

      const asB = { kind: 'student', claims: { 'qm:uid': b.uid } } as const;
      const seen = await db.run(asB, (tx) =>
        tx.query<{ n: number }>(
          `select (select count(*) from profile.users where user_id <> '${b.uid}') + (select count(*) from profile.consent_log) + (select count(*) from profile.dsr)
                + (select count(*) from profile.identity_map) + (select count(*) from profile.erased) as n`,
        ),
      );
      expect(Number(seen.rows[0]?.n)).toBe(0);
      await expect(
        db.run(asB, (tx) =>
          tx.query(`insert into profile.consent_log (consent_id, user_id, analytics, device_signals, marketing_email, policy_version, banner_hash)
                    values ('01JTESTPRF08C0NSENT0000001', $1, true, true, true, 'x', 'x')`, [a.uid]),
        ),
      ).rejects.toThrow(/row-level security/);
      const updated = await db.run(asB, (tx) => tx.query(`update profile.users set tier = 'premium' where user_id = $1 returning 1`, [a.uid]));
      expect(updated.rows).toHaveLength(0);
      await expect(db.run({ kind: 'student', claims: {} }, async () => undefined)).rejects.toThrow(/without qm:uid/);
    } finally {
      await rollback();
    }
  });

  it('refuses a still-valid token after erasure was finalised instead of recreating the profile', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = profileApi(dbFor('profile'));
      const a = await signIn(owner, NOW_MS, 'prf08-erased');
      await owner.query('delete from profile.users where user_id = $1', [a.uid]);
      await owner.query(`insert into profile.erased (user_id, erasure_request_id) values ($1, '01JTESTPRF08ERASED00000001')`, [a.uid]);
      await expect(api.getMe(req('GET', '/me', a.token()))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await owner.query('select 1 from profile.users where user_id = $1', [a.uid])).rows).toHaveLength(0);

      // After a real finalisation identity_map is gone too: still 401, never the foreign-key 500.
      await owner.query('delete from profile.identity_map where user_id = $1', [a.uid]);
      await expect(api.getMe(req('GET', '/me', a.token()))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });

      const b = await signIn(owner, NOW_MS, 'prf08-not-erased');
      // An account from before the hook created the row gets it on first use.
      await owner.query('delete from profile.users where user_id = $1', [b.uid]);
      expect((await api.getMe(req('GET', '/me', b.token()))).status).toBe(200);
    } finally {
      await rollback();
    }
  });

  it('answers 503 MAINTENANCE on student routes in maintenance while health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('profile');
      const api = profileApi(db);
      const a = await signIn(owner, NOW_MS, 'prf08-maint');
      await owner.query('delete from profile.maintenance_state');
      await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'profile', { version: 'it-1', modulesInMaintenance: ['profile'] }, '2099-01-01T00:00:00Z'));
      await expect(api.getMe(req('GET', '/me', a.token()))).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      await expect(api.putConsent(req('PUT', '/me/consent', a.token(), CONSENT), ctx())).rejects.toMatchObject({ code: 'MAINTENANCE' });
      const health = await api.health();
      expect(health).toEqual({ status: 200, body: { status: 'ok', module: 'profile', version: 'it' } });
      expect(contractErrors('Health', health.body)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 DEPENDENCY_UNAVAILABLE and a failing export signer surfaces without changing state', async () => {
    const down = createModuleDb('profile', { connectionString: 'postgresql://qm_profile:x@127.0.0.1:1/postgres' });
    try {
      const health = profileHealth({ db: down, configured: () => true, version: 'it' });
      await expect(health()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(profileHealth({ db: down, configured: () => false, version: 'it' })()).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    } finally {
      await down.end();
    }

    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const unavailable = Object.assign(new Error('storage down'), { status: 503 });
      const api = profileApi(dbFor('profile'), async () => Promise.reject(unavailable));
      const a = await signIn(owner, NOW_MS, 'prf08-outage');
      const id = ((await api.requestExport(req('POST', '/me/exports', a.token()), ctx())).body as { exportRequestId: string }).exportRequestId;
      await owner.query(`update profile.dsr set status = 'READY', expires_at = now() + interval '7 days' where request_id = $1`, [id]);
      await expect(api.getExport(req('GET', '', a.token()), id)).rejects.toBe(unavailable);
      expect((await owner.query('select status from profile.dsr where request_id = $1', [id])).rows).toEqual([{ status: 'READY' }]);
      expect((await profileHealth({ db: dbFor('profile'), configured: () => true, version: 'it' })()).status).toBe(200);
    } finally {
      await rollback();
    }
  });
});
