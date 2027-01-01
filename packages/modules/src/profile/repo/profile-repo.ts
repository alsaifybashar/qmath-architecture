import { GDPR_PARTICIPANT_MODULES } from '@qmath/contracts/events';
import { buildEnvelope, writeOutbox, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { ERASURE_GRACE_DAYS, EVENT_FIELDS, type ConsentUpdate, type ProfileUpdate, type StudentDetails } from '../domain/schemas.js';

export interface ConsentState {
  analytics: boolean;
  deviceSignals: boolean;
  marketingEmail: boolean;
  policyVersion: string;
  updatedAt?: string;
}

export interface Profile extends Partial<StudentDetails> {
  userId: string;
  displayName: string;
  locale: 'en' | 'sv';
  timezone: string;
  theme: 'light' | 'dark' | 'system';
  tier: 'free' | 'premium';
  consent: ConsentState;
  createdAt: string;
}

export interface DsrRow {
  request_id: string;
  kind: 'export' | 'erasure';
  status: string;
  execute_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

/** RFC 3339 UTC without milliseconds, as event timestamps are. */
export const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const NO_CONSENT: ConsentState = { analytics: false, deviceSignals: false, marketingEmail: false, policyVersion: '' };

/**
 * The access-token hook creates the profile row at first sign-in; accounts from before it did get theirs here. Returns false for a user
 * whose erasure was finalised: a still-valid access token must not bring the profile back. profile.erased is system-only
 * under RLS, so the check goes through profile.caller_erased(), which answers for the token's own qm:uid.
 */
export async function ensureUser(tx: Sql, userId: string, tenant: string): Promise<boolean> {
  const { rows } = await tx.query<{ erased: boolean }>(
    `with erased as (select profile.caller_erased() as erased),
     ins as (
       insert into profile.users (user_id, tenant_id)
       select $1, $2 from erased where not erased
       on conflict (user_id) do nothing returning 1)
     select erased from erased`,
    [userId, tenant],
  );
  return rows[0]?.erased !== true;
}

export async function readConsent(tx: Sql, userId: string): Promise<ConsentState> {
  const { rows } = await tx.query<{ analytics: boolean; device_signals: boolean; marketing_email: boolean; policy_version: string; created_at: Date }>(
    `select analytics, device_signals, marketing_email, policy_version, created_at from profile.consent_log
     where user_id = $1 order by created_at desc, consent_id desc limit 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return NO_CONSENT;
  return {
    analytics: row.analytics,
    deviceSignals: row.device_signals,
    marketingEmail: row.marketing_email,
    policyVersion: row.policy_version,
    updatedAt: iso(row.created_at),
  };
}

export async function readProfile(tx: Sql, userId: string): Promise<Profile> {
  const { rows } = await tx.query<{
    display_name: string | null;
    details: Partial<StudentDetails>;
    locale: Profile['locale'];
    timezone: string;
    theme: Profile['theme'];
    tier: Profile['tier'];
    created_at: Date;
  }>(
    // As JSON, so that the date stays a date: the driver would make it a local midnight.
    `select display_name, locale, timezone, theme, tier, created_at,
            jsonb_strip_nulls(jsonb_build_object('firstName', first_name, 'lastName', last_name, 'dateOfBirth', date_of_birth,
              'university', university, 'studyYear', study_year, 'program', program)) as details
       from profile.users where user_id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new Error('profile row missing after ensureUser');
  return {
    userId,
    displayName: row.display_name ?? '',
    ...row.details,
    locale: row.locale,
    timezone: row.timezone,
    theme: row.theme,
    tier: row.tier,
    consent: await readConsent(tx, userId),
    createdAt: iso(row.created_at),
  };
}

export async function updateProfile(tx: Sql, userId: string, update: ProfileUpdate, correlationId: string): Promise<void> {
  await tx.query(
    `update profile.users set display_name = coalesce($2, display_name), locale = coalesce($3, locale),
       timezone = coalesce($4, timezone), theme = coalesce($5, theme), first_name = coalesce($6, first_name),
       last_name = coalesce($7, last_name), date_of_birth = coalesce($8::date, date_of_birth),
       university = coalesce($9, university), study_year = coalesce($10::smallint, study_year),
       program = coalesce($11, program), updated_at = now()
     where user_id = $1`,
    [
      userId, update.displayName ?? null, update.locale ?? null, update.timezone ?? null, update.theme ?? null,
      update.firstName ?? null, update.lastName ?? null, update.dateOfBirth ?? null,
      update.university ?? null, update.studyYear ?? null, update.program ?? null,
    ],
  );
  const changed = EVENT_FIELDS.filter((field) => update[field] !== undefined);
  if (changed.length > 0) {
    await writeOutbox(tx, 'profile', buildEnvelope('profile', 'user.updated', { userId, changed }, { correlationId }));
  }
}

export async function appendConsent(tx: Sql, userId: string, tenant: string, consent: ConsentUpdate, correlationId: string): Promise<void> {
  await tx.query(
    `insert into profile.consent_log (consent_id, user_id, tenant_id, analytics, device_signals, marketing_email, policy_version, banner_hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ulid(), userId, tenant, consent.analytics, consent.deviceSignals, consent.marketingEmail, consent.policyVersion, consent.bannerHash],
  );
  const { analytics, deviceSignals, marketingEmail, policyVersion } = consent;
  await writeOutbox(
    tx,
    'profile',
    buildEnvelope('profile', 'user.consent.changed', { userId, analytics, deviceSignals, marketingEmail, policyVersion }, { correlationId }),
  );
}

export async function findDsr(tx: Sql, kind: DsrRow['kind'], requestId: string): Promise<DsrRow | undefined> {
  const { rows } = await tx.query<DsrRow>(
    'select request_id, kind, status, execute_at, expires_at, created_at from profile.dsr where request_id = $1 and kind = $2',
    [requestId, kind],
  );
  return rows[0];
}

/** One page of the user's exports, newest first (ULIDs sort by time), after the `after` request ID. */
export async function listExports(tx: Sql, userId: string, after: string | undefined, take: number): Promise<DsrRow[]> {
  const { rows } = await tx.query<DsrRow>(
    `select request_id, kind, status, execute_at, expires_at, created_at from profile.dsr
      where user_id = $1 and kind = 'export' and ($2::text is null or request_id < $2)
      order by request_id desc limit $3`,
    [userId, after ?? null, take],
  );
  return rows;
}

/** Serialises one user's export and erasure requests, so a double-click cannot create two trackers and two events. */
async function activeDsr(tx: Sql, userId: string, kind: DsrRow['kind'], statuses: string[]): Promise<DsrRow | undefined> {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended('profile-dsr:' || $1, 0))`, [userId]);
  const { rows } = await tx.query<DsrRow>(
    `select request_id, kind, status, execute_at, expires_at, created_at from profile.dsr
     where user_id = $1 and kind = $2 and status = any($3) order by created_at desc limit 1`,
    [userId, kind, statuses],
  );
  return rows[0];
}

/** One export at a time: returns undefined when one is already pending or processing. */
export async function requestExport(tx: Sql, userId: string, tenant: string, correlationId: string): Promise<string | undefined> {
  if (await activeDsr(tx, userId, 'export', ['PENDING', 'PROCESSING'])) return undefined;
  const requestId = ulid();
  await tx.query(
    `insert into profile.dsr (request_id, user_id, tenant_id, kind, status, requested_by, participants)
     values ($1, $2, $3, 'export', 'PENDING', 'student', $4)`,
    [requestId, userId, tenant, [...GDPR_PARTICIPANT_MODULES]],
  );
  await writeOutbox(tx, 'profile', buildEnvelope('profile', 'user.export.requested', { exportRequestId: requestId, userId }, { correlationId }));
  return requestId;
}

/**
 * Schedules self-service erasure: the tracker and the critical user.deletion.requested event commit together
 * (ADR-0010). A request already in grace or in progress is returned instead of a second one.
 */
export async function requestErasure(
  tx: Sql,
  userId: string,
  tenant: string,
  correlationId: string,
  now: Date,
): Promise<{ erasureRequestId: string; executeAt: string }> {
  const existing = await activeDsr(tx, userId, 'erasure', ['GRACE', 'IN_PROGRESS']);
  if (existing?.execute_at) return { erasureRequestId: existing.request_id, executeAt: iso(existing.execute_at) };
  const requestId = ulid();
  const executeAt = new Date(now.getTime() + ERASURE_GRACE_DAYS * 86_400_000);
  executeAt.setUTCMilliseconds(0);
  await tx.query(
    `insert into profile.dsr (request_id, user_id, tenant_id, kind, status, requested_by, execute_at, participants)
     values ($1, $2, $3, 'erasure', 'GRACE', 'student', $4, $5)`,
    [requestId, userId, tenant, executeAt, [...GDPR_PARTICIPANT_MODULES]],
  );
  // Disables the account now (events.md §6.1 step 1); access tokens already issued expire within 1 h.
  await tx.query('select profile.ban_for_erasure($1)', [userId]);
  await writeOutbox(
    tx,
    'profile',
    buildEnvelope(
      'profile',
      'user.deletion.requested',
      { userId, erasureRequestId: requestId, requestedBy: 'self', executeAt: iso(executeAt) },
      { correlationId },
    ),
  );
  return { erasureRequestId: requestId, executeAt: iso(executeAt) };
}
