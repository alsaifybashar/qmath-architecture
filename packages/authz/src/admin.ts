import { problems } from '@qmath/shared-lambda';
import type { HttpEvent } from '@qmath/shared-lambda';
import { assertAuthenticatedWithin, claimsFromEvent, listClaim, requireAccessToken, stringClaim } from './claims.js';
import type { Claims } from './claims.js';

/** Admin-pool groups (README §5.11, api.md §2.1). */
export const ADMIN_GROUPS = [
  'admin-super',
  'admin-support',
  'admin-finance',
  'cms-editor',
  'cms-reviewer',
  'auditor',
  'grader',
] as const;

export type AdminGroup = (typeof ADMIN_GROUPS)[number];

export const STEP_UP_MAX_AGE_SEC = 600;

export interface AdminIdentity {
  /** Cognito username from the admin-pool access token; identifies the actor in audit records. */
  adminId: string;
  /** Recognised groups only; unknown group names are dropped. */
  groups: AdminGroup[];
}

function isAdminGroup(value: string): value is AdminGroup {
  return (ADMIN_GROUPS as readonly string[]).includes(value);
}

/**
 * Derives the admin identity from verified admin-pool access-token claims. A student token has neither the groups nor
 * a username claim worth trusting, so it ends up with no groups and every `requireAdminGroup` fails (FR-ADM-01).
 */
export function adminFromClaims(claims: Claims): AdminIdentity {
  requireAccessToken(claims);
  const adminId = stringClaim(claims, 'username') ?? stringClaim(claims, 'cognito:username');
  if (adminId === undefined) throw problems.unauthenticated();
  const groups = [...new Set(listClaim(claims, 'cognito:groups').filter(isAdminGroup))];
  return { adminId, groups };
}

export function adminFromEvent(event: HttpEvent): AdminIdentity {
  return adminFromClaims(claimsFromEvent(event));
}

/** `admin:<group>`: any listed group grants access, and `admin-super` satisfies every group. */
export function hasAdminGroup(identity: AdminIdentity, allowed: readonly AdminGroup[]): boolean {
  return identity.groups.includes('admin-super') || allowed.some((group) => identity.groups.includes(group));
}

export function requireAdminGroup(identity: AdminIdentity, allowed: readonly AdminGroup[]): void {
  if (allowed.length === 0 || !hasAdminGroup(identity, allowed)) throw problems.forbidden();
}

/** `admin:<group>+stepup`: `auth_time` within 10 minutes, otherwise `401 STEP_UP_REQUIRED`. */
export function requireStepUp(claims: Claims, options: { maxAgeSec?: number; nowMs?: number } = {}): void {
  assertAuthenticatedWithin(
    claims,
    options.maxAgeSec ?? STEP_UP_MAX_AGE_SEC,
    options.nowMs ?? Date.now(),
    () => problems.stepUpRequired(),
  );
}

export interface AdminRequirement {
  groups: readonly AdminGroup[];
  stepUp?: boolean;
  nowMs?: number;
}

/** Checks the whole route requirement. Authentication first, then the group, then step-up, so a wrong group never learns about step-up. */
export function authorizeAdmin(claims: Claims, requirement: AdminRequirement): AdminIdentity {
  const identity = adminFromClaims(claims);
  requireAdminGroup(identity, requirement.groups);
  if (requirement.stepUp === true) {
    requireStepUp(claims, requirement.nowMs === undefined ? {} : { nowMs: requirement.nowMs });
  }
  return identity;
}
