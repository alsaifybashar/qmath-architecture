import type { Sql } from '@qmath/events';
import type { CursorKey } from '@qmath/server';
import type { InboxRow, Preferences, PreferencesRow } from '../domain/notifications.js';

const LIVE = 'user_id = $1 and expires_at > now()';

/** Newest first by ULID. RLS limits the rows to the caller's own; the owner filter keeps a forged cursor inside them too. */
export async function inbox(tx: Sql, userId: string, cursor: CursorKey | undefined, limit: number): Promise<InboxRow[]> {
  const { rows } = await tx.query<InboxRow>(
    `select notification_id, kind, title, body, link, read_at, created_at from notifications.inbox
      where ${LIVE} and ($2::text is null or notification_id < $2) order by notification_id desc limit $3`,
    [userId, typeof cursor?.['id'] === 'string' ? cursor['id'] : null, limit + 1],
  );
  return rows;
}

export async function unreadCount(tx: Sql, userId: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>(
    `select count(*)::int as n from notifications.inbox where ${LIVE} and read_at is null`,
    [userId],
  );
  return rows[0]?.n ?? 0;
}

/** False when the notification is not the caller's (or gone). Reading twice keeps the first read time. */
export async function markRead(tx: Sql, userId: string, notificationId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `update notifications.inbox set read_at = coalesce(read_at, now()) where ${LIVE} and notification_id = $2 returning 1`,
    [userId, notificationId],
  );
  return rows.length > 0;
}

export async function markAllRead(tx: Sql, userId: string): Promise<void> {
  await tx.query(`update notifications.inbox set read_at = now() where ${LIVE} and read_at is null`, [userId]);
}

export async function preferences(tx: Sql, userId: string): Promise<PreferencesRow | undefined> {
  const { rows } = await tx.query<PreferencesRow>(
    'select reminders, digest, achievements, exam_results, billing, product from notifications.preferences where user_id = $1',
    [userId],
  );
  return rows[0];
}

export async function savePreferences(tx: Sql, userId: string, tenantId: string, p: Preferences): Promise<void> {
  await tx.query(
    `insert into notifications.preferences (user_id, tenant_id, reminders, digest, achievements, exam_results, billing, product)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (user_id) do update set reminders = excluded.reminders, digest = excluded.digest, achievements = excluded.achievements,
       exam_results = excluded.exam_results, billing = excluded.billing, product = excluded.product`,
    [userId, tenantId, p.reminders, p.digest, p.achievements, p.examResults, p.billing, p.product],
  );
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from notifications.inbox limit 1');
}
