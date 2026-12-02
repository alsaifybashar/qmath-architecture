import { problems } from '@qmath/shared-lambda';
import type { HttpEvent } from '@qmath/shared-lambda';
import {
  assertAuthenticatedWithin,
  authTimeClaim,
  claimsFromEvent,
  listClaim,
  requireAccessToken,
  stringClaim,
} from './claims.js';
import type { Claims } from './claims.js';

export type Tier = 'free' | 'premium';
export type StudentRole = 'student' | 'teacher';

const TIERS: readonly string[] = ['free', 'premium'];
const ROLES: readonly string[] = ['student', 'teacher'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const TENANT = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const RECENT_AUTH_MAX_AGE_SEC = 300;

export interface StudentIdentity {
  /** The `qm:uid` claim (ULID). The only source of the user ID; never the Cognito `sub` (ADR-0026, ADR-0028). */
  qmathUserId: string;
  /** `qm:tenant`; part of the partition key `T#{tenant}#U#{qmathUserId}`. */
  tenant: string;
  /**
   * `qm:tier`, a UI hint at most 15 minutes stale. Never use it to grant access: check the module's own entitlement
   * copy (api.md §2.1, ADR-0008).
   */
  tier: Tier;
  roles: StudentRole[];
  /** OAuth scopes, for example `qmath.api/profile.read`. */
  scopes: string[];
  /** `auth_time` in epoch seconds, when the token carries it. */
  authTime?: number;
}

/**
 * Derives the student identity from verified access-token claims. A token without a valid `qm:uid` or `qm:tenant` is
 * `401 UNAUTHENTICATED`, so the user ID is never guessed from `sub`. Only the tier (to `free`) and roles (to `student`)
 * fall back when absent or unrecognised, matching the pre-token trigger (ADR-0028).
 */
export function studentFromClaims(claims: Claims): StudentIdentity {
  requireAccessToken(claims);
  const qmathUserId = stringClaim(claims, 'qm:uid');
  if (qmathUserId === undefined || !ULID.test(qmathUserId)) throw problems.unauthenticated();
  const tenant = stringClaim(claims, 'qm:tenant');
  if (tenant === undefined || !TENANT.test(tenant)) throw problems.unauthenticated();

  const tierClaim = stringClaim(claims, 'qm:tier');
  const tier: Tier = tierClaim !== undefined && TIERS.includes(tierClaim) ? (tierClaim as Tier) : 'free';
  const roles = [...new Set(listClaim(claims, 'qm:roles').filter((role): role is StudentRole => ROLES.includes(role)))];
  const identity: StudentIdentity = {
    qmathUserId,
    tenant,
    tier,
    roles: roles.length > 0 ? roles : ['student'],
    scopes: listClaim(claims, 'scope'),
  };
  const authTime = authTimeClaim(claims);
  if (authTime !== undefined) identity.authTime = authTime;
  return identity;
}

export function studentFromEvent(event: HttpEvent): StudentIdentity {
  return studentFromClaims(claimsFromEvent(event));
}

/** `student (auth_time ≤ 5 min)` routes: otherwise `401 REAUTH_REQUIRED` (api.md §2.1). */
export function requireRecentAuth(
  claims: Claims,
  options: { maxAgeSec?: number; nowMs?: number } = {},
): void {
  assertAuthenticatedWithin(
    claims,
    options.maxAgeSec ?? RECENT_AUTH_MAX_AGE_SEC,
    options.nowMs ?? Date.now(),
    () => problems.reauthRequired(),
  );
}

/** Future `/api/teacher/*` routes (C-01). */
export function requireRole(identity: StudentIdentity, role: StudentRole): void {
  if (!identity.roles.includes(role)) throw problems.forbidden();
}

export function requireScope(identity: StudentIdentity, scope: string): void {
  if (!identity.scopes.includes(scope)) throw problems.forbidden();
}
