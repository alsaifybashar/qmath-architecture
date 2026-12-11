import type { Sql } from '@qmath/events';
import type { MaintenanceSource } from '@qmath/server';
import type { ModuleDb } from './db.js';
import type { ModuleKey } from './index.js';

/** The `config.deployed` fields a module needs (events.md §4). */
export interface ConfigDeployed {
  version: string;
  modulesInMaintenance: readonly string[];
}

/**
 * Consumer side: stores this module's maintenance state from a `config.deployed` event. Every event carries the full
 * set, so the newest `occurredAt` wins and an older, redelivered event changes nothing.
 */
export async function applyConfigDeployed(tx: Sql, module: ModuleKey, data: ConfigDeployed, occurredAt: string): Promise<void> {
  await tx.query(
    `insert into "${module}".maintenance_state (module, enabled, version, event_time)
     values ($1, $2, $3, $4)
     on conflict (module) do update
       set enabled = excluded.enabled, version = excluded.version,
           event_time = excluded.event_time, updated_at = now()
       where "${module}".maintenance_state.event_time < excluded.event_time`,
    [module, data.modulesInMaintenance.includes(module), data.version, occurredAt],
  );
}

/**
 * Route side: the `MaintenanceSource` for `MaintenanceChecker`, reading the module's own copy.
 * shortcut: config.deployed carries no end time, so Retry-After is the checker's default; add one with a schemaVersion bump.
 */
export function maintenanceSource(db: ModuleDb, module: ModuleKey): MaintenanceSource {
  return () =>
    db.run({ kind: 'system' }, async (tx) => {
      const { rows } = await tx.query<{ enabled: boolean }>(`select enabled from "${module}".maintenance_state where module = $1`, [module]);
      const row = rows[0];
      return row ? { enabled: row.enabled, until: null } : undefined;
    });
}
