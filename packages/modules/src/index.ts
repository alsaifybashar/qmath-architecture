export const MODULES = [
  'profile',
  'content',
  'exams',
  'tutor',
  'analytics',
  'adaptive',
  'planner',
  'notifications',
  'gamification',
  'billing',
  'admin',
] as const;

export type ModuleKey = (typeof MODULES)[number];

export { createModuleDb } from './db.js';
export type { Actor, ModuleDb, ModuleDbOptions } from './db.js';
export { eraseIdempotencyKeys, pgIdempotencyStore, userIdOfScopedKey } from './idempotency.js';
export { applyConfigDeployed, maintenanceSource } from './maintenance.js';
export type { ConfigDeployed } from './maintenance.js';
