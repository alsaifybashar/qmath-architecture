import { assertPublishable, type Sql } from '@qmath/events';
import { MaintenanceChecker, createIdempotencyRunner, type HttpResult, type IdempotencyStore } from '@qmath/server';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { ADMIN_ID, NOW, adminClaims, fakeAdminDb } from '../../admin/api/admin.test-helper.js';
import { createWithAdmin } from '../../admin/api/with-admin.js';
import type { ModuleDb } from '../../db.js';
import { fakeDb } from '../../fake-db.test-helper.js';
import { effectiveTier, type Entitlement } from '../domain/effective-tier.js';
import { createBillingAdmin } from '../admin/index.js';
import { createBillingApi } from '../api/handlers.js';
import { createComplimentaryHandler, createComplimentaryRevokeHandler, endComplimentaryGrants, grantComplimentary, revokeComplimentary } from './index.js';

const USER = '01JTESTB07BVSER00000000001';
const KEY = '01JTESTB07BKEY000000000001';
const UNTIL = new Date(NOW + 30 * 86_400_000);
const DAY = 86_400_000;

const paid: Entitlement = { tier: 'premium', status: 'active', currentPeriodEnd: new Date(NOW + DAY), cancelAtPeriodEnd: false };
const canceled: Entitlement = { tier: 'free', status: 'canceled', currentPeriodEnd: new Date(NOW - DAY), cancelAtPeriodEnd: false };

describe('effectiveTier', () => {
  it('is premium while Stripe grants it or a grant is unexpired, else the Stripe state or free', () => {
    expect(effectiveTier(paid, UNTIL, NOW)).toBe(paid);
    expect(effectiveTier(canceled, UNTIL, NOW)).toEqual({ tier: 'premium', status: 'active', currentPeriodEnd: UNTIL, cancelAtPeriodEnd: true });
    expect(effectiveTier(undefined, UNTIL, NOW)).toMatchObject({ tier: 'premium' });
    expect(effectiveTier(canceled, new Date(NOW), NOW)).toBe(canceled);
    expect(effectiveTier(canceled, undefined, NOW)).toBe(canceled);
    expect(effectiveTier(undefined, undefined, NOW)).toEqual({ tier: 'free', status: 'canceled', currentPeriodEnd: null, cancelAtPeriodEnd: false });
  });
});

function memoryStore(): IdempotencyStore {
  const records = new Map<string, Parameters<IdempotencyStore['claim']>[1] & { result?: HttpResult }>();
  return {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
}

const GRANT = '01JTESTB07BGRANT0000000001';

/** The real withAdmin over a fake admin.admins and audit log, with a fake billing database. */
function harness(opts: { roles?: readonly string[] | undefined; claims?: object; stripe?: object; tombstoned?: boolean; live?: Date; last?: Date } = {}) {
  const admin = fakeAdminDb({ roles: 'roles' in opts ? opts.roles && [...opts.roles] : ['admin-super'] });
  let granted: Date | undefined;
  let live = opts.live;
  const billing = fakeDb((text, values) => {
    if (text.includes(') as last')) return [{ last: opts.last ?? null }];
    if (text.includes('insert into billing.complimentary_grants')) granted = values[2] as Date;
    if (text.includes('update billing.complimentary_grants')) {
      const revoked = live ? [{ grant_id: GRANT, until: live }] : [];
      live = undefined;
      return revoked;
    }
    if (text.includes('from billing.complimentary_grants')) return [{ until: granted ?? live ?? null }];
    if (text.includes('from billing.subscriptions')) return opts.stripe ? [opts.stripe] : [];
    if (text.includes('billing.tombstones')) return opts.tombstoned ? [{ '?column?': 1 }] : [];
    return [];
  });
  const withAdmin = createWithAdmin({
    db: admin.db,
    verifyToken: async () => adminClaims({ ...opts.claims }),
    idempotency: createIdempotencyRunner({ store: memoryStore() }),
    now: () => NOW,
  });
  const handler = createComplimentaryHandler(withAdmin, billing.db, () => NOW);
  const revokeHandler = createComplimentaryRevokeHandler(withAdmin, billing.db, () => NOW);
  const call = (body: unknown, { userId = USER, key = KEY as string | null, revoke = false } = {}) => {
    const headers: Record<string, string> = { authorization: 'Bearer t', ...(key === null ? {} : { 'idempotency-key': key }) };
    const request = new Request(`https://admin.test/api/admin/v1/users/${userId}/complimentary${revoke ? '/revoke' : ''}`, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return (revoke ? revokeHandler : handler)(request, { correlationId: '01JTESTB07BC0RRE1AT10N0001', headers }, { params: Promise.resolve({ userId }) }) as Promise<HttpResult>;
  };
  const events = () =>
    billing.calls.filter((c) => c.text.includes('outbox (event_id')).map((c) => assertPublishable('billing', JSON.parse(c.values[3] as string)));
  return { call, events, audits: admin.audits, billing };
}

const body = { until: UNTIL.toISOString(), reason: 'Goodwill after outage ticket 4711' };

describe('POST /api/admin/v1/users/{userId}/complimentary', () => {
  it('grants premium for admin-super with step-up, emits subscription.changed once, and keeps the reason in the audit log only', async () => {
    const h = harness({ stripe: { tier: 'free', status: 'canceled', current_period_end: null, cancel_at_period_end: false } });
    const result = await h.call(body);
    const expected = {
      tier: 'premium',
      status: 'active',
      currentPeriodEnd: UNTIL.toISOString().replace('.000Z', 'Z'),
      cancelAtPeriodEnd: true,
      complimentaryUntil: UNTIL.toISOString().replace('.000Z', 'Z'),
    };
    expect(result).toMatchObject({ status: 200, body: expected, headers: { 'cache-control': 'no-store' } });
    expect(await h.call(body)).toEqual(result);
    await expect(h.call({ ...body, until: new Date(NOW + DAY).toISOString() })).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

    const events = h.events();
    expect(events).toHaveLength(1);
    const grantId = h.billing.calls.find((c) => c.text.includes('insert into billing.complimentary_grants'))?.values[0];
    expect(events[0]?.data).toEqual({
      userId: USER,
      subscriptionId: grantId,
      previousTier: 'free',
      tier: 'premium',
      status: 'active',
      currentPeriodEnd: expected.currentPeriodEnd,
      cancelAtPeriodEnd: true,
      changeReason: 'complimentary',
      stripeEventId: grantId,
      stripeEventCreated: NOW / 1000,
    });
    expect(events[0]?.meta.correlationId).toBe('01JTESTB07BC0RRE1AT10N0001');
    expect(h.billing.calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(h.billing.calls.find((c) => c.text.includes('insert into billing.complimentary_grants'))?.values).toContain(ADMIN_ID);
    expect(JSON.stringify(h.billing.calls)).not.toContain('Goodwill');

    expect(h.audits.map((a) => [a.phase, a.action, a.targetId, a.reason, a.result])).toEqual([
      ['intent', 'user.complimentary', USER, null, null],
      ['outcome', 'user.complimentary', USER, body.reason, 'SUCCESS'],
      ['intent', 'user.complimentary', USER, null, null],
      ['outcome', 'user.complimentary', USER, body.reason, 'SUCCESS'],
      ['intent', 'user.complimentary', USER, null, null],
      ['outcome', 'user.complimentary', USER, body.reason, 'FAILURE'],
    ]);
  });

  it('reports the effective previous tier: a paying user stays premium', async () => {
    const h = harness({ stripe: { tier: 'premium', status: 'active', current_period_end: new Date(NOW + DAY), cancel_at_period_end: false } });
    expect((await h.call(body)).body).toMatchObject({ tier: 'premium', status: 'active', cancelAtPeriodEnd: false });
    expect(h.events()[0]?.data).toMatchObject({ previousTier: 'premium', tier: 'premium' });
  });

  it('refuses students, other admin roles and a stale step-up, before anything is written', async () => {
    for (const [opts, status, code] of [
      [{ roles: undefined }, 403, 'FORBIDDEN'],
      [{ roles: ['admin-finance', 'admin-support'] }, 403, 'FORBIDDEN'],
      [{ claims: { amr: [{ method: 'totp', timestamp: NOW / 1000 - 3600 }] } }, 401, 'STEP_UP_REQUIRED'],
      [{ claims: { aal: 'aal1' } }, 401, 'STEP_UP_REQUIRED'],
    ] as const) {
      const h = harness(opts);
      await expect(h.call(body)).rejects.toMatchObject({ status, code });
      expect(h.billing.calls).toEqual([]);
    }
  });

  it('validates the body, the user ID, the key and the date', async () => {
    const h = harness();
    await expect(h.call(body, { key: null })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    await expect(h.call({ until: body.until })).rejects.toMatchObject({ status: 400 });
    await expect(h.call({ ...body, reason: '' })).rejects.toMatchObject({ status: 400 });
    await expect(h.call({ ...body, tier: 'premium' })).rejects.toMatchObject({ status: 400 });
    await expect(h.call({ ...body, until: 'next week' })).rejects.toMatchObject({ status: 400 });
    await expect(h.call({ ...body, until: new Date(NOW - 1000).toISOString() }, { key: '01JTESTB07BKEY000000000002' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(h.call(body, { userId: 'not-a-ulid' })).rejects.toMatchObject({ status: 404 });
    await expect(harness({ tombstoned: true }).call(body)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(h.events()).toEqual([]);
  });

  it('caps a grant at 12 months ahead', async () => {
    const h = harness();
    const year = new Date(NOW);
    year.setUTCMonth(year.getUTCMonth() + 12);
    await expect(h.call({ ...body, until: new Date(year.getTime() + 1000).toISOString() })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(h.events()).toEqual([]);
    await expect(h.call({ ...body, until: year.toISOString() }, { key: '01JTESTB07BKEY000000000002' })).resolves.toMatchObject({ status: 200 });
  });

  it('the billing port re-checks the role, so a direct call without admin-super is refused', async () => {
    const { db, calls } = fakeDb();
    const finance = { adminId: ADMIN_ID, groups: ['admin-finance'] } as never;
    await expect(grantComplimentary(db, finance, USER, UNTIL, { correlationId: 'c', nowMs: NOW })).rejects.toMatchObject({ status: 403 });
    expect(calls).toEqual([]);
  });
});

describe('POST /api/admin/v1/users/{userId}/complimentary/revoke', () => {
  const revokeBody = { reason: 'Grant was a mistake, ticket 4712' };
  const canceledSub = { tier: 'free', status: 'canceled', current_period_end: null, cancel_at_period_end: false };

  it('ends the live grant, emits the downgrade in the same transaction and keeps the reason in the audit log only', async () => {
    const h = harness({ stripe: canceledSub, live: UNTIL });
    const result = await h.call(revokeBody, { revoke: true });
    expect(result).toMatchObject({ status: 200, body: { tier: 'free', status: 'canceled', currentPeriodEnd: null, cancelAtPeriodEnd: false } });
    expect(result.body).not.toHaveProperty('complimentaryUntil');
    expect(await h.call(revokeBody, { revoke: true })).toEqual(result);

    const update = h.billing.calls.find((c) => c.text.includes('update billing.complimentary_grants'));
    expect(update?.values).toEqual([USER, new Date(NOW), new Date(NOW)]);
    expect(update?.text).toContain('until > $2');
    const events = h.events();
    expect(events).toHaveLength(1);
    expect(events[0]?.data).toEqual({
      userId: USER,
      subscriptionId: GRANT,
      previousTier: 'premium',
      tier: 'free',
      status: 'canceled',
      currentPeriodEnd: new Date(NOW).toISOString().replace('.000Z', 'Z'),
      cancelAtPeriodEnd: false,
      changeReason: 'complimentary',
      stripeEventId: GRANT,
      stripeEventCreated: NOW / 1000,
    });
    expect(events[0]?.meta.correlationId).toBe('01JTESTB07BC0RRE1AT10N0001');
    expect(h.billing.calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(JSON.stringify(h.billing.calls)).not.toContain('ticket 4712');
    expect(h.audits.map((a) => [a.phase, a.action, a.targetId, a.reason, a.result])).toEqual([
      ['intent', 'user.complimentary.revoke', USER, null, null],
      ['outcome', 'user.complimentary.revoke', USER, revokeBody.reason, 'SUCCESS'],
      ['intent', 'user.complimentary.revoke', USER, null, null],
      ['outcome', 'user.complimentary.revoke', USER, revokeBody.reason, 'SUCCESS'],
    ]);
  });

  it('emits a revoke or grant in the same second as an earlier event one second later, so consumers cannot drop it', async () => {
    const revoke = harness({ stripe: canceledSub, live: UNTIL, last: new Date(NOW + 400) });
    await revoke.call(revokeBody, { revoke: true });
    expect(revoke.events()[0]?.data).toMatchObject({ tier: 'free', stripeEventCreated: NOW / 1000 + 1 });
    expect(revoke.billing.calls.find((c) => c.text.includes('update billing.complimentary_grants'))?.values[2]).toEqual(new Date(NOW + 1000));

    const grant = harness({ last: new Date(NOW) });
    await grant.call(body);
    expect(grant.events()[0]?.data).toMatchObject({ tier: 'premium', stripeEventCreated: NOW / 1000 + 1 });
    expect(grant.billing.calls.find((c) => c.text.includes('insert into billing.complimentary_grants'))?.values[5]).toEqual(new Date(NOW + 1000));

    const older = harness({ stripe: canceledSub, live: UNTIL, last: new Date(NOW - 1000) });
    await older.call(revokeBody, { revoke: true });
    expect(older.events()[0]?.data).toMatchObject({ stripeEventCreated: NOW / 1000 });
  });

  it('emits nothing when Stripe keeps the user premium, and needs no Idempotency-Key', async () => {
    const h = harness({ stripe: { tier: 'premium', status: 'active', current_period_end: new Date(NOW + DAY), cancel_at_period_end: false }, live: UNTIL });
    expect((await h.call(revokeBody, { revoke: true, key: null })).body).toMatchObject({ tier: 'premium', status: 'active' });
    expect(h.events()).toEqual([]);
  });

  it('answers 404 without a live grant (none, expired, revoked) or for an erased user, and emits nothing', async () => {
    for (const h of [harness({ stripe: canceledSub }), harness({ live: UNTIL, tombstoned: true })]) {
      await expect(h.call(revokeBody, { revoke: true })).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
      expect(h.events()).toEqual([]);
    }
  });

  it('refuses other admin roles and a stale step-up before anything is written, and validates the body', async () => {
    for (const [opts, status, code] of [
      [{ roles: undefined }, 403, 'FORBIDDEN'],
      [{ roles: ['admin-finance', 'admin-support'] }, 403, 'FORBIDDEN'],
      [{ claims: { amr: [{ method: 'totp', timestamp: NOW / 1000 - 3600 }] } }, 401, 'STEP_UP_REQUIRED'],
    ] as const) {
      const h = harness({ ...opts, live: UNTIL });
      await expect(h.call(revokeBody, { revoke: true })).rejects.toMatchObject({ status, code });
      expect(h.billing.calls).toEqual([]);
    }
    const h = harness({ live: UNTIL });
    for (const bad of [{}, { reason: '' }, { ...revokeBody, until: UNTIL.toISOString() }]) {
      await expect(h.call(bad, { revoke: true, key: null })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    }
    expect(h.billing.calls).toEqual([]);
  });

  it('the billing port re-checks the role', async () => {
    const { db, calls } = fakeDb();
    await expect(revokeComplimentary(db, { adminId: ADMIN_ID, groups: ['admin-finance'] } as never, USER, { correlationId: 'c' })).rejects.toMatchObject({ status: 403 });
    expect(calls).toEqual([]);
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

/** A billing ModuleDb on one connection inside an outer transaction: each run is a savepoint as qm_billing. */
function savepointDb(client: pg.Client): ModuleDb {
  return {
    run: async (actor, fn) => {
      await client.query('savepoint run');
      await client.query('set local role qm_billing');
      await client.query("select set_config('qm.actor', $1, true), set_config('request.jwt.claims', $2, true)", [
        actor.kind === 'system' ? 'system' : '',
        actor.kind === 'student' ? JSON.stringify(actor.claims) : '',
      ]);
      const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
      try {
        const result = await fn(tx);
        await client.query('release savepoint run');
        return result;
      } catch (error) {
        await client.query('rollback to savepoint run');
        throw error;
      } finally {
        await client.query('reset role');
      }
    },
    end: async () => undefined,
  };
}

describe.skipIf(url === undefined)('complimentary grants against Postgres as qm_billing', () => {
  const superAdmin = { adminId: ADMIN_ID, groups: ['admin-super'] } as never;
  const events = async (client: pg.Client, userId: string) =>
    (
      await client.query<{ envelope: unknown }>(
        `select envelope from billing.outbox where detail_type = 'subscription.changed' and envelope -> 'data' ->> 'userId' = $1 order by created_at, event_id`,
        [userId],
      )
    ).rows.map((r) => assertPublishable('billing', r.envelope).data as Record<string, unknown>);

  it('expiry or revocation downgrades only users no Stripe subscription or other grant keeps premium', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('begin');
      const db = savepointDb(client);
      const now = Date.now();
      const [A, B, C, D] = ['01JTESTB07BA00000000000001', '01JTESTB07BB00000000000001', '01JTESTB07BC00000000000001', '01JTESTB07BD00000000000001'];
      await client.query(
        `insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, current_period_end, stripe_event_created)
         values ('01JTESTB07BS00000000000001', $1, 'sub_TestB07', 'premium', 'active', now() + interval '30 days', now())`,
        [B],
      );
      for (const user of [A, B, C, D]) await grantComplimentary(db, superAdmin, user, new Date(now + 60_000), { correlationId: 'it', nowMs: now });
      await grantComplimentary(db, superAdmin, C, new Date(now + 10 * DAY), { correlationId: 'it', nowMs: now });
      await client.query('insert into billing.tombstones (user_id) values ($1)', [D]);
      expect((await events(client, A))[0]).toMatchObject({ previousTier: 'free', tier: 'premium', changeReason: 'complimentary' });
      expect((await events(client, B))[0]).toMatchObject({ previousTier: 'premium', tier: 'premium' });

      // Nothing is due yet; then the short grants expire. C keeps a live grant, B keeps paying, D is erased.
      expect(await endComplimentaryGrants(db, now)).toEqual({ ended: 0, downgraded: 0 });
      expect(await endComplimentaryGrants(db, now + 120_000)).toEqual({ ended: 4, downgraded: 1 });
      expect((await events(client, A)).at(-1)).toMatchObject({ previousTier: 'premium', tier: 'free', status: 'canceled', cancelAtPeriodEnd: false });
      expect(await events(client, B)).toHaveLength(1);
      expect(await events(client, C)).toHaveLength(2);
      expect(await events(client, D)).toHaveLength(1);
      expect(await endComplimentaryGrants(db, now + 180_000)).toEqual({ ended: 0, downgraded: 0 });

      // Revoking C's remaining grant ends it on the next run.
      await client.query('update billing.complimentary_grants set revoked_at = now() where user_id = $1 and ended_at is null', [C]);
      expect(await endComplimentaryGrants(db, now + 180_000)).toEqual({ ended: 1, downgraded: 1 });
      expect((await events(client, C)).at(-1)).toMatchObject({ tier: 'free' });

      // An admin revoke ends the grant and emits the downgrade at once, one second after a grant from the same second, so
      // consumers' version guard keeps the revoke; a second revoke finds nothing live.
      const E = '01JTESTB07BE00000000000001';
      await grantComplimentary(db, superAdmin, E, new Date(now + 10 * DAY), { correlationId: 'it', nowMs: now });
      expect(await revokeComplimentary(db, superAdmin, E, { correlationId: 'it', nowMs: now })).toMatchObject({ tier: 'free' });
      const [granted, revoked] = await events(client, E);
      expect(revoked).toMatchObject({ previousTier: 'premium', tier: 'free', changeReason: 'complimentary' });
      expect(revoked?.['stripeEventCreated']).toBe(Number(granted?.['stripeEventCreated']) + 1);
      await expect(revokeComplimentary(db, superAdmin, E, { correlationId: 'it', nowMs: now + 2000 })).rejects.toMatchObject({ status: 404 });
      expect(await endComplimentaryGrants(db, now + 3000)).toEqual({ ended: 0, downgraded: 0 });

      // RLS: a student transaction sees only their own grant.
      await client.query('set local role qm_billing');
      await client.query("select set_config('qm.actor', '', true), set_config('request.jwt.claims', $1, true)", [JSON.stringify({ 'qm:uid': A })]);
      expect((await client.query('select array_agg(distinct user_id) as u from billing.complimentary_grants')).rows[0]).toEqual({ u: [A] });
      await client.query('reset role');
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });

  it('the student subscription read and the admin billing view answer the effective tier', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query('begin');
      const db = savepointDb(client);
      const now = Date.now();
      const users = {
        grantOnly: '01JTESTB07RA00000000000001',
        canceledDuringGrant: '01JTESTB07RB00000000000001',
        paidWithGrant: '01JTESTB07RC00000000000001',
        expired: '01JTESTB07RD00000000000001',
        revoked: '01JTESTB07RE00000000000001',
      };
      const sub = (user: string, n: number, tier: string, status: string) =>
        client.query(
          `insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, current_period_end, stripe_event_created)
           values ($1, $2, $3, $4, $5, '2027-06-01T00:00:00Z', now())`,
          [`01JTESTB07RS0000000000000${n}`, user, `sub_TestR${n}`, tier, status],
        );
      await sub(users.canceledDuringGrant, 1, 'free', 'canceled');
      await sub(users.paidWithGrant, 2, 'premium', 'active');
      const until = '2099-01-01T00:00:00Z';
      const grant = (n: number, user: string, end: string, created: string, revoked: string | null) =>
        client.query(
          `insert into billing.complimentary_grants (grant_id, user_id, until, granted_by, created_at, revoked_at) values ($1, $2, $3, $4, $5, $6)`,
          [`01JTESTB07RG0000000000000${n}`, user, end, ADMIN_ID, created, revoked],
        );
      await grant(1, users.grantOnly, until, '2026-01-01T00:00:00Z', null);
      await grant(2, users.canceledDuringGrant, until, '2026-01-01T00:00:00Z', null);
      await grant(3, users.paidWithGrant, until, '2026-01-01T00:00:00Z', null);
      await grant(4, users.expired, '2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z', null);
      await grant(5, users.revoked, until, '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z');

      const read = async (userId: string) => {
        const api = createBillingApi({
          db,
          maintenance: new MaintenanceChecker({ module: 'billing', load: async () => ({ enabled: false, until: null }) }),
          idempotency: (async () => undefined) as never,
          verifyToken: async () => ({ 'qm:uid': userId, 'qm:tenant': 'b2c', role: 'authenticated' }),
          accessToken: async () => 'jwt',
          stripe: {} as never,
          plans: () => [],
          configured: () => true,
          version: 'it',
          now: () => now,
        });
        const request = new Request('https://qmath.test/api/billing/v1/subscription');
        return (await api.getSubscription(request, { correlationId: 'it', headers: {} }, undefined)).body;
      };
      const comp = { tier: 'premium', status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z', cancelAtPeriodEnd: true, complimentaryUntil: '2099-01-01T00:00:00.000Z' };
      const none = { tier: 'free', status: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false, complimentaryUntil: null };
      expect(await read(users.grantOnly)).toEqual(comp);
      expect(await read(users.canceledDuringGrant)).toEqual(comp);
      expect(await read(users.paidWithGrant)).toEqual({
        tier: 'premium',
        status: 'active',
        currentPeriodEnd: '2027-06-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
        complimentaryUntil: comp.complimentaryUntil,
      });
      expect(await read(users.expired)).toEqual(none);
      expect(await read(users.revoked)).toEqual(none);

      const admin = createBillingAdmin({ db, stripe: {} as never, now: () => now });
      const finance = { adminId: ADMIN_ID, groups: ['admin-finance'] } as never;
      expect((await admin.getUserBilling(finance, users.canceledDuringGrant)).subscription).toEqual(comp);
      const { complimentaryUntil: _, ...noneState } = none;
      expect((await admin.getUserBilling(finance, users.revoked)).subscription).toEqual(noneState);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
