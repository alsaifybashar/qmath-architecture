import { hasAdminGroup } from '@qmath/authz';
import type { AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import type { Sql } from '@qmath/events';
import { parseJsonBody, problems, readBody, ulid } from '@qmath/server';
import { z } from 'zod';
import type { UserRouteArgs, WithAdmin } from '../../admin/index.js';
import type { ModuleDb } from '../../db.js';
import { effectiveTier, type Entitlement, type Status } from '../domain/effective-tier.js';
import { emitSubscriptionChanged } from '../events/producers.js';
import { subscription } from '../repo/billing-repo.js';

type SubscriptionState = AdminComponents['schemas']['SubscriptionState'];

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const SYSTEM = { kind: 'system' } as const;
/** Grants ended per job run; the job runs every minute while any is due. */
const BATCH = 200;
const REASON = 'complimentary';
const MAX_MONTHS = 12;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const unixSec = (ms: number) => Math.floor(ms / 1000);

const reason = z.string().min(1).max(500);
const bodySchema = z.strictObject({ until: z.iso.datetime({ offset: true }), reason });
const revokeSchema = z.strictObject({ reason });

function parseBody<T>(schema: z.ZodType<T>, raw: string): T {
  const parsed = schema.safeParse(parseJsonBody(raw));
  if (!parsed.success) throw problems.validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}

/**
 * Serialises entitlement changes of one user (grant, grant end, Stripe processor) until the transaction ends, so the
 * later writer always computes its effective tier from the earlier one's committed result.
 */
export async function lockEntitlement(tx: Sql, userId: string): Promise<void> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('billing.entitlement:' || $1, 0))", [userId]);
}

/** The latest `until` of the user's live grants (neither revoked nor ended). */
export async function grantState(tx: Sql, userId: string): Promise<{ until: Date | undefined }> {
  const { rows } = await tx.query<{ until: Date | null }>(
    'select max(until) as until from billing.complimentary_grants where user_id = $1 and revoked_at is null and ended_at is null',
    [userId],
  );
  return { until: rows[0]?.until ?? undefined };
}

/** The user's effective entitlement from their newest Stripe subscription and their live grants. */
export async function entitlementOf(tx: Sql, userId: string, nowMs: number): Promise<Entitlement & { grantUntil: Date | undefined }> {
  const row = await subscription(tx, userId);
  const stripe: Entitlement | undefined = row && {
    tier: row.tier,
    status: row.status as Status,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
  };
  const { until } = await grantState(tx, userId);
  return { ...effectiveTier(stripe, until, nowMs), grantUntil: until };
}

const tombstoned = async (tx: Sql, userId: string) =>
  (await tx.query('select 1 from billing.tombstones where user_id = $1', [userId])).rows.length > 0;

function assertSuper(admin: AdminIdentity, userId: string): void {
  if (!ULID.test(admin?.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, ['admin-super'])) throw problems.forbidden();
  if (!ULID.test(userId)) throw problems.notFound();
}

const stateOf = (e: Entitlement): SubscriptionState => ({
  tier: e.tier,
  status: e.status,
  currentPeriodEnd: e.currentPeriodEnd && iso(e.currentPeriodEnd),
  cancelAtPeriodEnd: e.cancelAtPeriodEnd,
});

/**
 * `stripeEventCreated` for an admin grant or revoke: now, or one second after the newest event billing already emitted
 * for the user (Stripe, grant, revoke or end), so the consumers' version guard (newer wins, ties by stripeEventId) cannot
 * drop it.
 */
async function nextVersion(tx: Sql, userId: string, nowMs: number): Promise<number> {
  const { rows } = await tx.query<{ last: Date | null }>(
    `select greatest(
        (select max(stripe_event_created) from billing.subscriptions where user_id = $1),
        (select max(greatest(event_created, ended_at, created_at)) from billing.complimentary_grants where user_id = $1)) as last`,
    [userId],
  );
  const last = rows[0]?.last;
  return Math.max(unixSec(nowMs), last ? unixSec(last.getTime()) + 1 : 0);
}

/** The downgrade `subscription.changed` for a user whose last premium-granting grant has ended. */
async function emitGrantEnded(
  tx: Sql,
  userId: string,
  grant: { grant_id: string; until: Date },
  after: Entitlement,
  ctx: { nowMs: number; version: number; correlationId: string },
) {
  const now = new Date(ctx.nowMs);
  await emitSubscriptionChanged(
    tx,
    {
      userId,
      subscriptionId: grant.grant_id,
      previousTier: 'premium',
      tier: after.tier,
      status: after.status,
      currentPeriodEnd: iso(after.currentPeriodEnd ?? (grant.until < now ? grant.until : now)),
      cancelAtPeriodEnd: after.cancelAtPeriodEnd,
      changeReason: REASON,
      stripeEventId: grant.grant_id,
      stripeEventCreated: ctx.version,
    },
    { correlationId: ctx.correlationId },
  );
}

/**
 * Grants premium until `until`, at most 12 months ahead (api.md §4.11, admin-super only), and emits `subscription.changed`
 * with changeReason `complimentary` in the same transaction (events.md §4). The admin's reason never reaches billing: it
 * is audit-only.
 */
export async function grantComplimentary(
  db: ModuleDb,
  admin: AdminIdentity,
  userId: string,
  until: Date,
  ctx: { correlationId: string; nowMs?: number },
): Promise<SubscriptionState> {
  assertSuper(admin, userId);
  const nowMs = ctx.nowMs ?? Date.now();
  if (until.getTime() <= nowMs) throw problems.validationFailed([{ path: 'until', message: 'Must be in the future' }]);
  const max = new Date(nowMs);
  max.setUTCMonth(max.getUTCMonth() + MAX_MONTHS);
  if (until > max) throw problems.validationFailed([{ path: 'until', message: `At most ${MAX_MONTHS} months ahead` }]);

  return db.run(SYSTEM, async (tx) => {
    await lockEntitlement(tx, userId);
    if (await tombstoned(tx, userId)) throw problems.notFound();
    const before = await entitlementOf(tx, userId, nowMs);
    const grantId = ulid(nowMs);
    const version = await nextVersion(tx, userId, nowMs);
    await tx.query(
      'insert into billing.complimentary_grants (grant_id, user_id, until, granted_by, created_at, event_created) values ($1, $2, $3, $4, $5, $6)',
      [grantId, userId, until, admin.adminId, new Date(nowMs), new Date(version * 1000)],
    );
    await emitSubscriptionChanged(
      tx,
      {
        userId,
        subscriptionId: grantId,
        previousTier: before.tier,
        tier: 'premium',
        status: 'active',
        currentPeriodEnd: iso(until),
        cancelAtPeriodEnd: true,
        changeReason: REASON,
        stripeEventId: grantId,
        stripeEventCreated: version,
      },
      { correlationId: ctx.correlationId },
    );
    const after = await entitlementOf(tx, userId, nowMs);
    return { ...stateOf(after), complimentaryUntil: iso(after.grantUntil ?? until) };
  });
}

/**
 * Revokes every live grant of the user (api.md §4.11, admin-super only). In the same transaction it ends them and, when no
 * Stripe subscription keeps the user premium, emits the downgrade `subscription.changed` (events.md §4), so the
 * `billing-complimentary` job has nothing left to do. 404 when the user has no live grant (none, expired or revoked).
 */
export async function revokeComplimentary(
  db: ModuleDb,
  admin: AdminIdentity,
  userId: string,
  ctx: { correlationId: string; nowMs?: number },
): Promise<SubscriptionState> {
  assertSuper(admin, userId);
  const nowMs = ctx.nowMs ?? Date.now();
  return db.run(SYSTEM, async (tx) => {
    await lockEntitlement(tx, userId);
    if (await tombstoned(tx, userId)) throw problems.notFound();
    const version = await nextVersion(tx, userId, nowMs);
    const { rows } = await tx.query<{ grant_id: string; until: Date }>(
      `update billing.complimentary_grants set revoked_at = $2, ended_at = $2, event_created = $3
        where user_id = $1 and revoked_at is null and ended_at is null and until > $2
        returning grant_id, until`,
      [userId, new Date(nowMs), new Date(version * 1000)],
    );
    const latest = rows.reduce<(typeof rows)[number] | undefined>((a, r) => (a && a.until >= r.until ? a : r), undefined);
    if (latest === undefined) throw problems.notFound({ detail: 'No live complimentary grant' });
    const after = await entitlementOf(tx, userId, nowMs);
    if (after.tier !== 'premium') await emitGrantEnded(tx, userId, latest, after, { nowMs, version, correlationId: ctx.correlationId });
    return stateOf(after);
  });
}

/**
 * `billing-complimentary` job: ends grants that expired or were revoked. A user left without premium (no other live
 * grant, no premium Stripe subscription) gets one `subscription.changed` downgrade per run; a tombstoned user gets none.
 */
export async function endComplimentaryGrants(db: ModuleDb, nowMs = Date.now()): Promise<{ ended: number; downgraded: number }> {
  return db.run(SYSTEM, async (tx) => {
    const now = new Date(nowMs);
    const { rows } = await tx.query<{ grant_id: string; user_id: string; until: Date }>(
      `update billing.complimentary_grants set ended_at = $1
        where grant_id in (select grant_id from billing.complimentary_grants
                            where ended_at is null and (revoked_at is not null or until <= $1)
                            order by until limit $2 for update skip locked)
        returning grant_id, user_id, until`,
      [now, BATCH],
    );
    const latest = new Map<string, { grant_id: string; until: Date }>();
    for (const r of rows) if ((latest.get(r.user_id)?.until ?? 0) < r.until) latest.set(r.user_id, r);

    let downgraded = 0;
    for (const [userId, grant] of latest) {
      await lockEntitlement(tx, userId);
      if (await tombstoned(tx, userId)) continue;
      const after = await entitlementOf(tx, userId, nowMs);
      if (after.tier === 'premium') continue;
      await emitGrantEnded(tx, userId, grant, after, { nowMs, version: unixSec(nowMs), correlationId: ulid(nowMs) });
      downgraded += 1;
    }
    return { ended: rows.length, downgraded };
  });
}

export async function userIdOf(_request: Request, { params }: UserRouteArgs): Promise<{ type: string; id: string }> {
  const { userId } = await params;
  if (!ULID.test(userId)) throw problems.notFound();
  return { type: 'user', id: userId };
}

/**
 * `POST /api/admin/v1/users/{userId}/complimentary` (admin.yaml grantComplimentary): admin:admin-super+stepup,
 * Idempotency-Key required. `withAdmin` audits it; the reason goes to the audit row only.
 */
export function createComplimentaryHandler(withAdmin: WithAdmin, db: ModuleDb, now: () => number = Date.now) {
  return withAdmin(
    { groups: ['admin-super'], stepUp: true, action: 'user.complimentary', target: userIdOf },
    async (ctx, args: UserRouteArgs) => {
      const { id: userId } = await userIdOf(ctx.request, args);
      const raw = await readBody(ctx.request);
      const body = parseBody(bodySchema, raw);
      ctx.audit.reason = body.reason;
      return ctx.idempotent(`${userId}\n${raw}`, async () => ({
        status: 200,
        body: await grantComplimentary(db, ctx.admin, userId, new Date(body.until), { correlationId: ctx.correlationId, nowMs: now() }),
      }));
    },
  );
}

/**
 * `POST /api/admin/v1/users/{userId}/complimentary/revoke` (admin.yaml revokeComplimentary): admin:admin-super+stepup,
 * Idempotency-Key optional. `withAdmin` audits it; the reason goes to the audit row only.
 */
export function createComplimentaryRevokeHandler(withAdmin: WithAdmin, db: ModuleDb, now: () => number = Date.now) {
  return withAdmin(
    { groups: ['admin-super'], stepUp: true, action: 'user.complimentary.revoke', target: userIdOf },
    async (ctx, args: UserRouteArgs) => {
      const { id: userId } = await userIdOf(ctx.request, args);
      const raw = await readBody(ctx.request);
      ctx.audit.reason = parseBody(revokeSchema, raw).reason;
      return ctx.idempotent(
        `${userId}\n${raw}`,
        async () => ({ status: 200, body: await revokeComplimentary(db, ctx.admin, userId, { correlationId: ctx.correlationId, nowMs: now() }) }),
        { required: false },
      );
    },
  );
}
