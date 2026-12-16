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

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const unixSec = (ms: number) => Math.floor(ms / 1000);

const bodySchema = z.strictObject({ until: z.iso.datetime({ offset: true }), reason: z.string().min(1).max(500) });

/**
 * Serialises entitlement changes of one user (grant, grant end, Stripe processor) until the transaction ends, so the
 * later writer always computes its effective tier from the earlier one's committed result.
 */
export async function lockEntitlement(tx: Sql, userId: string): Promise<void> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('billing.entitlement:' || $1, 0))", [userId]);
}

/** The user's live grants (neither revoked nor ended): the latest `until`, and when any grant last changed (Unix s). */
export async function grantState(tx: Sql, userId: string): Promise<{ until: Date | undefined; changedSec: number }> {
  const { rows } = await tx.query<{ until: Date | null; changed: string | null }>(
    `select max(until) filter (where revoked_at is null and ended_at is null) as until,
            extract(epoch from max(greatest(created_at, revoked_at, ended_at)))::bigint::text as changed
       from billing.complimentary_grants where user_id = $1`,
    [userId],
  );
  return { until: rows[0]?.until ?? undefined, changedSec: Number(rows[0]?.changed ?? 0) };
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

/**
 * Grants premium until `until` (api.md §4.11, admin-super only) and emits `subscription.changed` with changeReason
 * `complimentary` in the same transaction (events.md §4). The admin's reason never reaches billing: it is audit-only.
 */
export async function grantComplimentary(
  db: ModuleDb,
  admin: AdminIdentity,
  userId: string,
  until: Date,
  ctx: { correlationId: string; nowMs?: number },
): Promise<SubscriptionState> {
  if (!ULID.test(admin?.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, ['admin-super'])) throw problems.forbidden();
  if (!ULID.test(userId)) throw problems.notFound();
  const nowMs = ctx.nowMs ?? Date.now();
  if (until.getTime() <= nowMs) throw problems.validationFailed([{ path: 'until', message: 'Must be in the future' }]);

  return db.run(SYSTEM, async (tx) => {
    await lockEntitlement(tx, userId);
    if (await tombstoned(tx, userId)) throw problems.notFound();
    const before = await entitlementOf(tx, userId, nowMs);
    const grantId = ulid(nowMs);
    await tx.query(
      'insert into billing.complimentary_grants (grant_id, user_id, until, granted_by, created_at) values ($1, $2, $3, $4, $5)',
      [grantId, userId, until, admin.adminId, new Date(nowMs)],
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
        stripeEventCreated: unixSec(nowMs),
      },
      { correlationId: ctx.correlationId },
    );
    const after = await entitlementOf(tx, userId, nowMs);
    return {
      tier: after.tier,
      status: after.status,
      currentPeriodEnd: after.currentPeriodEnd && iso(after.currentPeriodEnd),
      cancelAtPeriodEnd: after.cancelAtPeriodEnd,
      complimentaryUntil: iso(after.grantUntil ?? until),
    };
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
          stripeEventCreated: unixSec(nowMs),
        },
        { correlationId: ulid(nowMs) },
      );
      downgraded += 1;
    }
    return { ended: rows.length, downgraded };
  });
}

async function userIdOf(_request: Request, { params }: UserRouteArgs): Promise<{ type: string; id: string }> {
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
      const parsed = bodySchema.safeParse(parseJsonBody(raw));
      if (!parsed.success) throw problems.validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      ctx.audit.reason = parsed.data.reason;
      return ctx.idempotent(`${userId}\n${raw}`, async () => ({
        status: 200,
        body: await grantComplimentary(db, ctx.admin, userId, new Date(parsed.data.until), { correlationId: ctx.correlationId, nowMs: now() }),
      }));
    },
  );
}
