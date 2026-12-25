import type { Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';

/**
 * The caller's roles from `admin.admins`, or `undefined` when they have no active row. The row is the only source of
 * roles (never the token), and a disabled admin counts as having none. RLS lets an admin read only their own row.
 */
export async function findActiveAdminRoles(tx: Sql, userId: string): Promise<string[] | undefined> {
  const { rows } = await tx.query<{ roles: string[] }>(
    'select roles from admin.admins where user_id = $1 and disabled_at is null',
    [userId],
  );
  return rows[0]?.roles;
}

/** Whether `userId` is the one admin without `disabled_at`, whatever the roles (ADR-0054). System actor: RLS hides the other rows from most admins. */
export async function isOnlyActiveAdmin(db: ModuleDb, userId: string): Promise<boolean> {
  const { rows } = await db.run({ kind: 'system' }, (tx) =>
    tx.query<{ ok: boolean }>('select count(*) = 1 and count(*) filter (where user_id = $1) = 1 as ok from admin.admins where disabled_at is null', [userId]),
  );
  return rows[0]?.ok === true;
}
