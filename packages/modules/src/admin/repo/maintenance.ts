import type { Sql } from '@qmath/events';
import type { MaintenanceChange, MaintenanceRow } from '../domain/maintenance.js';

const COLUMNS = 'module, enabled, until, message_en, message_sv, version, updated_at';

export async function listMaintenance(tx: Sql): Promise<MaintenanceRow[]> {
  const { rows } = await tx.query<MaintenanceRow>(`select ${COLUMNS} from admin.maintenance order by module`);
  return rows;
}

export async function getMaintenance(tx: Sql, module: string): Promise<MaintenanceRow | undefined> {
  const { rows } = await tx.query<MaintenanceRow>(`select ${COLUMNS} from admin.maintenance where module = $1`, [module]);
  return rows[0];
}

/** First write for a module. A concurrent first write makes it match no row, which the caller reports as 409. */
export async function insertMaintenance(
  tx: Sql,
  input: { maintenanceId: string; module: string; change: MaintenanceChange; updatedBy: string },
): Promise<MaintenanceRow | undefined> {
  const { change } = input;
  const { rows } = await tx.query<MaintenanceRow>(
    `insert into admin.maintenance (maintenance_id, module, enabled, until, message_en, message_sv, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (module) do nothing returning ${COLUMNS}`,
    [input.maintenanceId, input.module, change.enabled, change.until, change.messageEn, change.messageSv, input.updatedBy],
  );
  return rows[0];
}

export async function updateMaintenanceIfVersion(
  tx: Sql,
  input: { module: string; expectedVersion: number; change: MaintenanceChange; updatedBy: string },
): Promise<MaintenanceRow | undefined> {
  const { change } = input;
  const { rows } = await tx.query<MaintenanceRow>(
    `update admin.maintenance
     set enabled = $3, until = $4, message_en = $5, message_sv = $6, version = version + 1, updated_by = $7, updated_at = now()
     where module = $1 and version = $2 returning ${COLUMNS}`,
    [input.module, input.expectedVersion, change.enabled, change.until, change.messageEn, change.messageSv, input.updatedBy],
  );
  return rows[0];
}

/** The full set that `config.deployed` carries (events.md §4), read in the transaction that changed it. */
export async function modulesInMaintenance(tx: Sql): Promise<string[]> {
  const { rows } = await tx.query<{ module: string }>('select module from admin.maintenance where enabled order by module');
  return rows.map((row) => row.module);
}

/** Serializes every config change, so each event's set and version are read after the previous change committed. */
export async function lockConfig(tx: Sql): Promise<void> {
  await tx.query("select pg_advisory_xact_lock(hashtext('admin.config'))");
}

/**
 * One counter across flags and maintenance (every change adds exactly 1 to the sum of both version columns), and the
 * event time. Read under the config lock from the database clock, so event times follow the order of the changes even
 * across function instances; modules keep the newest event by this time.
 */
export async function configVersion(tx: Sql): Promise<{ version: number; at: Date }> {
  const { rows } = await tx.query<{ version: string | number; at: Date | string }>(
    `select (select coalesce(sum(version), 0) from admin.flags) + (select coalesce(sum(version), 0) from admin.maintenance) as version,
            clock_timestamp() as at`,
  );
  return { version: Number(rows[0]?.version ?? 0), at: new Date(rows[0]?.at ?? 0) };
}
