import type { PrivacyErasureResult, PrivacyParticipant, Sql } from '@qmath/events';

/**
 * Profile's side of GDPR export and erasure (events.md §6, ADR-0019). Profile is the orchestrator, not a
 * `GdprParticipantModule`, so it has the participant's shape under its own module name. It emits no `gdpr.*` event:
 * its completion event is `user.erasure.finalized`, written by `finalizeErasure` after the ledger. Both run as the
 * system actor, which RLS does not restrict, so `userId` must come from the `profile.dsr` tracker, never from a request.
 */
export type ProfilePrivacy = Omit<PrivacyParticipant, 'module'> & { readonly module: 'profile' };

const count = async (tx: Sql, sql: string, userId: string): Promise<number> =>
  Number((await tx.query<{ n: number }>(sql, [userId])).rows[0]?.n ?? 0);

export const profilePrivacy: ProfilePrivacy = {
  module: 'profile',

  /** Every profile row class that names the user. The outbox is not readable by the module role and holds IDs only. */
  async export(tx, userId) {
    const one = async (sql: string) => (await tx.query(sql, [userId])).rows;
    const identity = await one('select user_id, tenant_id, auth_user_id, created_at from profile.identity_map where user_id = $1');
    const user = await one(
      `select user_id, tenant_id, display_name, first_name, last_name, date_of_birth::text as date_of_birth, university,
              study_year, program, locale, timezone, theme, tier, tier_changed_at, status, last_active_at,
              inactivity_warned_at, created_at, updated_at
         from profile.users where user_id = $1`,
    );
    const consentLog = await one(
      `select consent_id, analytics, device_signals, marketing_email, policy_version, banner_hash, created_at
         from profile.consent_log where user_id = $1 order by created_at, consent_id`,
    );
    const requests = await one(
      `select request_id, kind, status, requested_by, execute_at, expires_at, created_at, updated_at
         from profile.dsr where user_id = $1 order by created_at, request_id`,
    );
    const idempotencyKeys = await one(
      'select scoped_key, status, result, created_at, expires_at from profile.idempotency_keys where user_id = $1 order by created_at',
    );
    return { module: 'profile', identity: identity[0] ?? null, user: user[0] ?? null, consentLog, requests, idempotencyKeys };
  },

  /**
   * Deletes the user's profile rows through `profile.erase_user_rows`, which refuses unless the erasure is IN_PROGRESS
   * and every participant has acknowledged it, then the outbox rows naming the user. Idempotent: a repeat deletes
   * nothing. Without an erasure in progress it deletes nothing, and refuses if the account still exists. The identity
   * mapping, auth user and tombstone go later, in `profile.complete_erasure`, after the ledger write.
   */
  async erase(tx, userId): Promise<PrivacyErasureResult> {
    const { rows } = await tx.query<{ request_id: string }>(
      `select request_id from profile.dsr where user_id = $1 and kind = 'erasure' and status = 'IN_PROGRESS'
        order by created_at desc limit 1`,
      [userId],
    );
    const requestId = rows[0]?.request_id;
    if (!requestId) {
      const live = await count(
        tx,
        'select (select count(*) from profile.users where user_id = $1) + (select count(*) from profile.identity_map where user_id = $1) as n',
        userId,
      );
      if (live > 0) throw new Error('profile erasure refused: no erasure in progress for this user');
      return { deletedCounts: {} };
    }
    const erased = await tx.query<{ counts: Record<string, number> }>('select profile.erase_user_rows($1) as counts', [requestId]);
    const outbox = await count(tx, 'select profile.erase_outbox($1) as n', userId);
    return { deletedCounts: { ...erased.rows[0]?.counts, outbox } };
  },
};
