import type { Sql } from '@qmath/events';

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
