import { createHealthService } from '../domain/health.js';
import type { HealthPorts } from '../domain/ports/index.js';
import { createAdminHandlers } from './handlers.js';
import { createWithAdmin } from './with-admin.js';
import type { WithAdminDeps } from './with-admin.js';

export interface AdminApiDeps extends WithAdminDeps {
  healthPorts: HealthPorts;
}

/** Everything the admin app wires once: the `withAdmin` wrapper for later routes and the handlers of this task. */
export function createAdminApi(deps: AdminApiDeps) {
  const { healthPorts, ...rest } = deps;
  const withAdmin = createWithAdmin(rest);
  const health = createHealthService(healthPorts, rest.now === undefined ? {} : { now: rest.now });
  return { withAdmin, ...createAdminHandlers(withAdmin, health) };
}

export type { AdminContext, AdminRouteSpec, RequestContext, WithAdmin, WithAdminDeps } from './with-admin.js';
export { createWithAdmin } from './with-admin.js';
export type { JobRouteArgs } from './handlers.js';
