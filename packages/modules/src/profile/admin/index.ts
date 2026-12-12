import { GDPR_PARTICIPANT_MODULES } from '@qmath/contracts/events';
import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import { buildEnvelope, writeOutbox, type Sql } from '@qmath/events';
import { problems, ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { iso } from '../repo/profile-repo.js';

export type AdminUserStatus = 'active' | 'suspended' | 'erasure_pending';

export interface AdminUserSummary {
  userId: string;
  tier: 'free' | 'premium';
  status: AdminUserStatus;
}

export interface AdminUserOverview extends AdminUserSummary {
  locale: 'en' | 'sv';
  createdAt: string;
  lastActiveAt: string;
}

/** What the admin route passes on: the request's correlation ID, so events and audit rows join up. */
export interface AdminCallContext {
  correlationId: string;
}

/**
 * Profile operations for the admin app (api.md §4.11), called only by admin route handlers inside `withAdmin`, which has
 * already verified the token, `aal2`, step-up and written the intent audit row. Each operation checks the role again,
 * so a student identity (no admin groups) is refused here too. Stripe-customer search belongs to billing.
 */
export interface ProfileAdminPort {
  searchUsers(admin: AdminIdentity, q: string): Promise<AdminUserSummary[]>;
  getUser(admin: AdminIdentity, userId: string): Promise<AdminUserOverview>;
  suspendUser(admin: AdminIdentity, userId: string, ctx: AdminCallContext): Promise<AdminUserOverview>;
  reinstateUser(admin: AdminIdentity, userId: string, ctx: AdminCallContext): Promise<AdminUserOverview>;
  /** GDPR export on the user's behalf. 429, as on the student route, while one is pending or processing. */
  requestExport(admin: AdminIdentity, userId: string, ctx: AdminCallContext): Promise<{ exportRequestId: string }>;
}

const SUPPORT: readonly AdminGroup[] = ['admin-support'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
// Events carry no free text (README §2); the operator's reason stays in the audit row.
const REASON_CODE = 'admin_action';

function assertAdmin(admin: AdminIdentity, groups: readonly AdminGroup[]): void {
  if (!ULID.test(admin.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, groups)) throw problems.forbidden();
}

function assertUserId(userId: string): void {
  if (!ULID.test(userId)) throw problems.notFound();
}

interface UserRow {
  user_id: string;
  tier: AdminUserSummary['tier'];
  status: 'active' | 'suspended';
  locale: AdminUserOverview['locale'];
  created_at: Date;
  last_active_at: Date;
  erasure_pending: boolean;
}

// The lock the student export and erasure routes take, so a state check cannot race a new tracker or ban.
const lockUser = (tx: Sql, userId: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('profile-dsr:' || $1, 0))`, [userId]);

async function findUser(tx: Sql, userId: string): Promise<UserRow | undefined> {
  const { rows } = await tx.query<UserRow>(
    `select u.user_id, u.tier, u.status, u.locale, u.created_at, u.last_active_at,
       exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure'
               and d.status in ('GRACE', 'IN_PROGRESS')) as erasure_pending
     from profile.users u where u.user_id = $1`,
    [userId],
  );
  return rows[0];
}

const summary = (row: UserRow): AdminUserSummary => ({
  userId: row.user_id,
  tier: row.tier,
  status: row.erasure_pending ? 'erasure_pending' : row.status,
});

const overview = (row: UserRow): AdminUserOverview => ({
  ...summary(row),
  locale: row.locale,
  createdAt: iso(row.created_at),
  lastActiveAt: iso(row.last_active_at),
});

export function createProfileAdmin(db: ModuleDb): ProfileAdminPort {
  const system = <T>(fn: (tx: Sql) => Promise<T>) => db.run({ kind: 'system' }, fn);

  async function moderate(admin: AdminIdentity, userId: string, to: 'active' | 'suspended', ctx: AdminCallContext) {
    assertAdmin(admin, SUPPORT);
    assertUserId(userId);
    return system(async (tx) => {
      await lockUser(tx, userId);
      const row = await findUser(tx, userId);
      if (!row) throw problems.notFound();
      if (row.erasure_pending) throw problems.conflict({ detail: 'An erasure is pending for this user.' });
      if (row.status === to) return overview(row);
      await tx.query('update profile.users set status = $2, updated_at = now() where user_id = $1', [userId, to]);
      await tx.query('select profile.apply_suspension($1)', [userId]);
      const type = to === 'suspended' ? 'user.suspended' : 'user.reinstated';
      await writeOutbox(
        tx,
        'profile',
        buildEnvelope('profile', type, { userId, reasonCode: REASON_CODE, actor: admin.adminId }, { correlationId: ctx.correlationId }),
      );
      return overview({ ...row, status: to });
    });
  }

  return {
    async searchUsers(admin, q) {
      assertAdmin(admin, SUPPORT);
      const query = q.trim();
      if (!ULID.test(query) && !EMAIL.test(query)) return [];
      return system(async (tx) => {
        let userId: string | null = query;
        if (!ULID.test(query)) {
          const { rows } = await tx.query<{ user_id: string | null }>('select profile.admin_user_by_email($1) as user_id', [query]);
          userId = rows[0]?.user_id ?? null;
        }
        const row = userId === null ? undefined : await findUser(tx, userId);
        return row ? [summary(row)] : [];
      });
    },

    async getUser(admin, userId) {
      assertAdmin(admin, SUPPORT);
      assertUserId(userId);
      const row = await system((tx) => findUser(tx, userId));
      if (!row) throw problems.notFound();
      return overview(row);
    },

    suspendUser: (admin, userId, ctx) => moderate(admin, userId, 'suspended', ctx),
    reinstateUser: (admin, userId, ctx) => moderate(admin, userId, 'active', ctx),

    async requestExport(admin, userId, ctx) {
      assertAdmin(admin, SUPPORT);
      assertUserId(userId);
      return system(async (tx) => {
        await lockUser(tx, userId);
        const { rows } = await tx.query<{ tenant_id: string }>('select tenant_id from profile.users where user_id = $1', [userId]);
        const tenant = rows[0]?.tenant_id;
        if (tenant === undefined) throw problems.notFound();
        const active = await tx.query(
          `select 1 from profile.dsr where user_id = $1 and kind = 'export' and status in ('PENDING', 'PROCESSING') limit 1`,
          [userId],
        );
        if (active.rows.length > 0) throw problems.rateLimited(60, { detail: 'An export is already in progress for this user.' });
        const exportRequestId = ulid();
        await tx.query(
          `insert into profile.dsr (request_id, user_id, tenant_id, kind, status, requested_by, participants)
           values ($1, $2, $3, 'export', 'PENDING', 'admin', $4)`,
          [exportRequestId, userId, tenant, [...GDPR_PARTICIPANT_MODULES]],
        );
        await writeOutbox(
          tx,
          'profile',
          buildEnvelope('profile', 'user.export.requested', { exportRequestId, userId }, { correlationId: ctx.correlationId }),
        );
        return { exportRequestId };
      });
    },
  };
}
