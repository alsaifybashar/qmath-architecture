import { createHealthService } from '../domain/health.js';
import { unavailableAiSpend } from '../domain/ports/index.js';
import type { AiSpendPort, HealthPorts } from '../domain/ports/index.js';
import type { PublishClientConfig } from '../client-config/index.js';
import { createConfigHandlers } from './config-handlers.js';
import { createAdminHandlers } from './handlers.js';
import { createGdprHandlers } from './gdpr-handlers.js';
import { createUserHandlers, unavailableUserSupport } from './user-handlers.js';
import type { ProfileAdminPort } from '../../profile/admin/index.js';
import { createWithAdmin } from './with-admin.js';
import type { WithAdminDeps } from './with-admin.js';

export interface AdminApiDeps extends WithAdminDeps {
  healthPorts: HealthPorts;
  /** Defaults to a port that answers 503 DEPENDENCY_UNAVAILABLE until the tutor module implements it. */
  aiSpend?: AiSpendPort;
  publishClientConfig?: PublishClientConfig;
  /** Profile's admin port (PRF-05). Defaults to 503 DEPENDENCY_UNAVAILABLE until the app wires it. */
  userSupport?: ProfileAdminPort;
}

/** Everything the admin app wires once: the `withAdmin` wrapper for later routes and the handlers of each task. */
export function createAdminApi(deps: AdminApiDeps) {
  const { healthPorts, aiSpend = unavailableAiSpend, publishClientConfig, userSupport = unavailableUserSupport, ...rest } = deps;
  const withAdmin = createWithAdmin(rest);
  const health = createHealthService(healthPorts, rest.now === undefined ? {} : { now: rest.now });
  const clock = { ...(rest.now === undefined ? {} : { now: rest.now }), ...(rest.newId === undefined ? {} : { newId: rest.newId }) };
  return {
    withAdmin,
    ...createAdminHandlers(withAdmin, health),
    ...createUserHandlers(withAdmin, userSupport, rest.newId),
    ...createGdprHandlers(withAdmin, userSupport, rest.newId),
    ...createConfigHandlers(withAdmin, { aiSpend, ...clock, ...(publishClientConfig === undefined ? {} : { publishClientConfig }) }),
  };
}

export type { AdminContext, AdminRouteSpec, RequestContext, WithAdmin, WithAdminDeps } from './with-admin.js';
export { createWithAdmin } from './with-admin.js';
export type { JobRouteArgs } from './handlers.js';
export type { UserRouteArgs } from './user-handlers.js';
export type { GdprRouteArgs } from './gdpr-handlers.js';
export type { FlagRouteArgs, MaintenanceRouteArgs } from './config-handlers.js';
