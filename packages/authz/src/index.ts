export {
  assertAuthenticatedWithin,
  authTimeClaim,
  claimsFromEvent,
  listClaim,
  requireAccessToken,
  stringClaim,
} from './claims.js';
export type { Claims } from './claims.js';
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
