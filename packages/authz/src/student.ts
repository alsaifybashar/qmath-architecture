import { problems } from '@qmath/server';
import { assertAuthenticatedWithin, listClaim, stringClaim } from './claims.js';
import type { Claims } from './claims.js';

export type Tier = 'free' | 'premium';
export type StudentRole = 'student' | 'teacher';

const TIERS: readonly string[] = ['free', 'premium'];
const ROLES: readonly string[] = ['student', 'teacher'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const TENANT = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const RECENT_AUTH_MAX_AGE_SEC = 300;

export interface StudentIdentity {
  /** The `qm:uid` claim (ULID). The only source of the user ID; never `sub` (ADR-0026, ADR-0028). */
  qmathUserId: string;
  tenant: string;
  /** `qm:tier` is a UI hint. Never use it to grant access: check the module's own entitlement copy (api.md §2.1). */
  tier: Tier;
  roles: StudentRole[];
}

/**
 * Identity from verified claims (see `createTokenVerifier`). A token without a valid `qm:uid` or `qm:tenant` is
 * `401 UNAUTHENTICATED`; the user ID is never derived from `sub`. Only tier and roles fall back (ADR-0028).
 */
export function studentFromClaims(claims: Claims): StudentIdentity {
  const qmathUserId = stringClaim(claims, 'qm:uid');
  if (qmathUserId === undefined || !ULID.test(qmathUserId)) throw problems.unauthenticated();
  const tenant = stringClaim(claims, 'qm:tenant');
  if (tenant === undefined || !TENANT.test(tenant)) throw problems.unauthenticated();
  const tierClaim = stringClaim(claims, 'qm:tier');
  const roles = [...new Set(listClaim(claims, 'qm:roles').filter((role): role is StudentRole => ROLES.includes(role)))];
  return {
    qmathUserId,
    tenant,
    tier: tierClaim !== undefined && TIERS.includes(tierClaim) ? (tierClaim as Tier) : 'free',
    roles: roles.length > 0 ? roles : ['student'],
  };
}

/** `student (auth_time ≤ 5 min)`: the last sign-in or MFA verification (`amr`) is recent, else `401 REAUTH_REQUIRED`. */
export function requireRecentAuth(claims: Claims, options: { maxAgeSec?: number; nowMs?: number } = {}): void {
  assertAuthenticatedWithin(claims, options.maxAgeSec ?? RECENT_AUTH_MAX_AGE_SEC, options.nowMs ?? Date.now(), () =>
    problems.reauthRequired(),
  );
}

/** Future `/api/teacher/*` routes (C-01). */
export function requireRole(identity: StudentIdentity, role: StudentRole): void {
  if (!identity.roles.includes(role)) throw problems.forbidden();
}
