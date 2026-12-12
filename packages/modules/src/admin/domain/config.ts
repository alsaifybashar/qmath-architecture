import { writeOutbox } from '@qmath/events';
import type { Sql } from '@qmath/events';
import { problems } from '@qmath/server';
import type { ModuleKey } from '../../index.js';
import { buildClientConfig } from '../client-config/index.js';
import type { ClientConfig } from '../client-config/index.js';
import { getFlag, listFlags, setFlagIfVersion } from '../repo/flags.js';
import {
  configVersion,
  getMaintenance,
  insertMaintenance,
  listMaintenance,
  lockConfig,
  modulesInMaintenance,
  updateMaintenanceIfVersion,
} from '../repo/maintenance.js';
import { configDeployedEnvelope } from './config-deployed.js';
import type { ConfigProfile } from './config-deployed.js';
import { toFlag } from './flags.js';
import type { Flag } from './flags.js';
import { toMaintenanceState } from './maintenance.js';
import type { MaintenanceChange, MaintenanceState } from './maintenance.js';

export interface ConfigContext {
  adminId: string;
  correlationId: string;
  newId: () => string;
  now: () => number;
}

/** Config-only audit diff: values of the changed settings and the new version, no free text or personal data. */
export type ConfigDiff = Record<string, unknown>;

/**
 * The event goes into the outbox on the same transaction as the change, so both commit or neither does (ADR-0010).
 * Callers hold the config lock, so the set and the version read here include every earlier change. The client config
 * is derived from the same locked state, so the student shell and `config.deployed` cannot drift.
 */
async function deploy(tx: Sql, ctx: ConfigContext, profile: ConfigProfile): Promise<ClientConfig> {
  const { version, at } = await configVersion(tx);
  await writeOutbox(
    tx,
    'admin',
    configDeployedEnvelope({
      profile,
      version,
      modulesInMaintenance: await modulesInMaintenance(tx),
      correlationId: ctx.correlationId,
      eventId: ctx.newId(),
      occurredAt: at,
    }),
  );
  return buildClientConfig(await listFlags(tx), await listMaintenance(tx));
}

/**
 * Sets an existing flag: 404 when there is none, 409 when it changed since it was read, then `config.deployed`.
 * Run it inside `ctx.run` so the update and the outbox row share one transaction.
 */
export async function setFlag(tx: Sql, ctx: ConfigContext, key: string, enabled: boolean): Promise<{ flag: Flag; diff: ConfigDiff; clientConfig: ClientConfig }> {
  await lockConfig(tx);
  const current = await getFlag(tx, key);
  if (current === undefined) throw problems.notFound({ detail: 'No such flag' });
  const updated = await setFlagIfVersion(tx, { flagId: current.flag_id, expectedVersion: current.version, enabled, updatedBy: ctx.adminId });
  if (updated === undefined) throw problems.conflict({ detail: 'The flag was changed by someone else; retry' });
  const clientConfig = await deploy(tx, ctx, 'feature-flags');
  return { flag: toFlag(updated), diff: { enabled: { from: current.enabled, to: updated.enabled }, version: updated.version }, clientConfig };
}

/** Writes `admin.maintenance` for a module (the first write creates its row) and emits `config.deployed` with the full set. */
export async function setMaintenance(
  tx: Sql,
  ctx: ConfigContext,
  module: ModuleKey,
  change: MaintenanceChange,
): Promise<{ state: MaintenanceState; diff: ConfigDiff; clientConfig: ClientConfig }> {
  await lockConfig(tx);
  const current = await getMaintenance(tx, module);
  const written =
    current === undefined
      ? await insertMaintenance(tx, { maintenanceId: ctx.newId(), module, change, updatedBy: ctx.adminId })
      : await updateMaintenanceIfVersion(tx, { module, expectedVersion: current.version, change, updatedBy: ctx.adminId });
  if (written === undefined) throw problems.conflict({ detail: 'Maintenance for this module was changed by someone else; retry' });
  const clientConfig = await deploy(tx, ctx, 'maintenance');
  return {
    clientConfig,
    state: toMaintenanceState(written),
    diff: {
      enabled: { from: current?.enabled ?? false, to: written.enabled },
      until: { from: current?.until === undefined || current.until === null ? null : new Date(current.until).toISOString(), to: change.until },
      messageChanged: (current?.message_en ?? null) !== change.messageEn || (current?.message_sv ?? null) !== change.messageSv,
      version: written.version,
    },
  };
}
