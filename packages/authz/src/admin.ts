import { problems } from '@qmath/server';
import { assertAuthenticatedWithin } from './claims.js';
import type { Claims } from './claims.js';
import { studentFromClaims } from './student.js';

/** Admin roles in `admin.admins.roles` (README §5.11, api.md §2.1). */
export const ADMIN_GROUPS = [
  'admin-super',
  'admin-support',
  'admin-finance',
  'cms-editor',
  'cms-reviewer',
  'auditor',
] as const;

/**
 * ADR-0047 retired `grader` with human review of AI grades: it is never recognised, so an admin row holding only
 * `grader` is refused. It stays in the type only until the exams review queue that names it is deleted.
 */
type RetiredAdminGroup = 'grader';

export type AdminGroup = (typeof ADMIN_GROUPS)[number] | RetiredAdminGroup;

export const STEP_UP_MAX_AGE_SEC = 600;

export interface AdminIdentity {
  /** The admin's `qm:uid`; identifies the actor in audit records. */
  adminId: string;
  /** Recognised roles from the `admin.admins` row; unknown names are dropped. */
  groups: AdminGroup[];
}

export interface AdminRequirement {
  groups: readonly AdminGroup[];
  stepUp?: boolean;
  nowMs?: number;
}

function isAdminGroup(value: string): value is (typeof ADMIN_GROUPS)[number] {
  return (ADMIN_GROUPS as readonly string[]).includes(value);
}

/** `admin:<group>`: any listed group grants access, and `admin-super` satisfies every group. */
export function hasAdminGroup(identity: AdminIdentity, allowed: readonly AdminGroup[]): boolean {
  return identity.groups.includes('admin-super') || allowed.some((group) => identity.groups.includes(group));
}

/**
 * The whole admin check (api.md §2.1), in order: a valid `qm:uid`, then an `admin.admins` row with a known role (else
 * `403`, so a student never reaches the MFA flow), then `aal2` (else `401 STEP_UP_REQUIRED`), then a matching role
 * (else `403`), then a TOTP verification within 10 minutes when the route needs step-up. `adminRoles` is the caller's lookup of `admin.admins` by `qm:uid`: `undefined` when there is no row.
 * Roles never come from the token, so a student token cannot pass.
 */
export function authorizeAdmin(
  claims: Claims,
  adminRoles: readonly string[] | undefined,
  requirement: AdminRequirement,
): AdminIdentity {
  const { qmathUserId } = studentFromClaims(claims);
  const identity: AdminIdentity = { adminId: qmathUserId, groups: [...new Set((adminRoles ?? []).filter(isAdminGroup))] };
  if (identity.groups.length === 0) throw problems.forbidden();
  if (claims['aal'] !== 'aal2') throw problems.stepUpRequired();
  if (requirement.groups.length === 0 || !hasAdminGroup(identity, requirement.groups)) throw problems.forbidden();
  if (requirement.stepUp === true) {
    assertAuthenticatedWithin(claims, STEP_UP_MAX_AGE_SEC, requirement.nowMs ?? Date.now(), () => problems.stepUpRequired(), 'totp');
  }
  return identity;
}
