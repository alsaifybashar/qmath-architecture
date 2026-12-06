// Claim extraction still reads API Gateway authorizer claims and Cognito claim names from the AWS design.
// Backlog task PLT-05 rewrites it for Supabase Auth JWTs (the `qm:uid` access-token hook and the
// `admin.admins` role with MFA level `aal2`, ADR-0043). The identity types and `require*` guards stay.
export {
  assertAuthenticatedWithin,
  authTimeClaim,
  claimsFromEvent,
  listClaim,
  requireAccessToken,
  stringClaim,
} from './claims.js';
export type { AuthorizedEvent, Claims } from './claims.js';
export {
  RECENT_AUTH_MAX_AGE_SEC,
  requireRecentAuth,
  requireRole,
  requireScope,
  studentFromClaims,
  studentFromEvent,
} from './student.js';
export type { StudentIdentity, StudentRole, Tier } from './student.js';
export {
  ADMIN_GROUPS,
  STEP_UP_MAX_AGE_SEC,
  adminFromClaims,
  adminFromEvent,
  authorizeAdmin,
  hasAdminGroup,
  requireAdminGroup,
  requireStepUp,
} from './admin.js';
export type { AdminGroup, AdminIdentity, AdminRequirement } from './admin.js';
