import { buildEnvelope } from '@qmath/events';
import type { EventEnvelope } from '@qmath/events';
import { MODULES } from '../../index.js';
import type { ModuleKey } from '../../index.js';

export type ConfigProfile = 'feature-flags' | 'maintenance';

export interface ConfigDeployedInput {
  profile: ConfigProfile;
  /** Monotonic across flags and maintenance: the sum of both version columns after the change. */
  version: number;
  /** The full set of modules in maintenance after the change (events.md §4), in module order. */
  modulesInMaintenance: readonly string[];
  correlationId: string;
  eventId?: string;
  occurredAt?: Date;
}

/**
 * The `config.deployed` envelope (events.md §4). The data holds a profile name, a version counter and module names;
 * flag keys, messages and admin IDs stay out of it.
 */
export function configDeployedEnvelope(input: ConfigDeployedInput): EventEnvelope<'config.deployed'> {
  const inMaintenance = new Set(input.modulesInMaintenance);
  const modulesInMaintenance: ModuleKey[] = MODULES.filter((module) => inMaintenance.has(module));
  return buildEnvelope(
    'admin',
    'config.deployed',
    { profile: input.profile, version: String(input.version), modulesInMaintenance },
    {
      correlationId: input.correlationId,
      ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
      ...(input.occurredAt === undefined ? {} : { occurredAt: input.occurredAt }),
    },
  );
}
