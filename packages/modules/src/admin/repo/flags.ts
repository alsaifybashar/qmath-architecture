import type { Sql } from '@qmath/events';
import type { FlagRow } from '../domain/flags.js';

const COLUMNS = 'flag_id, key, enabled, version, updated_at';

export async function listFlags(tx: Sql): Promise<FlagRow[]> {
  const { rows } = await tx.query<FlagRow>(`select ${COLUMNS} from admin.flags order by key`);
  return rows;
}

export async function getFlag(tx: Sql, key: string): Promise<FlagRow | undefined> {
  const { rows } = await tx.query<FlagRow>(`select ${COLUMNS} from admin.flags where key = $1`, [key]);
  return rows[0];
}

/** Conditional on the version that was read: a concurrent change makes it match no row, which the caller reports as 409. */
export async function setFlagIfVersion(
  tx: Sql,
  input: { flagId: string; expectedVersion: number; enabled: boolean; updatedBy: string },
): Promise<FlagRow | undefined> {
  const { rows } = await tx.query<FlagRow>(
    `update admin.flags set enabled = $3, version = version + 1, updated_by = $4, updated_at = now()
     where flag_id = $1 and version = $2 returning ${COLUMNS}`,
    [input.flagId, input.expectedVersion, input.enabled, input.updatedBy],
  );
  return rows[0];
}
