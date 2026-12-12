import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ItemCreate, Reminder, ReminderRow } from '../domain/planner.js';

export interface ItemRow {
  item_id: string;
  type: 'task' | 'deadline' | 'examDate' | 'studySession';
  title: string;
  due_at: Date | string;
  course_id: string | null;
  completed_at: Date | string | null;
  reminders: { offsetMin: number; channels: string[] }[];
}

/** shortcut: the list has no pagination in the contract, so it is capped; add a cursor in /v2 if students hit the cap. */
export const LIST_CAP = 500;

const ITEM = `i.item_id, i.type, i.title, i.due_at, i.course_id, i.completed_at,
  coalesce((select json_agg(json_build_object('offsetMin', r.offset_min, 'channels', r.channels) order by r.offset_min, r.reminder_id)
              from planner.reminders r where r.item_id = i.item_id and r.user_id = i.user_id), '[]'::json) as reminders`;

export async function listItems(
  tx: Sql,
  userId: string,
  filter: { from?: string | undefined; to?: string | undefined; type?: string | undefined },
): Promise<ItemRow[]> {
  const { rows } = await tx.query<ItemRow>(
    `select ${ITEM} from planner.items i
      where i.user_id = $1 and ($2::timestamptz is null or i.due_at >= $2) and ($3::timestamptz is null or i.due_at < $3)
        and ($4::text is null or i.type = $4)
      order by i.due_at, i.item_id limit $5`,
    [userId, filter.from ?? null, filter.to ?? null, filter.type ?? null, LIST_CAP],
  );
  return rows;
}

export async function item(tx: Sql, userId: string, itemId: string): Promise<ItemRow | undefined> {
  const { rows } = await tx.query<ItemRow>(`select ${ITEM} from planner.items i where i.user_id = $1 and i.item_id = $2`, [userId, itemId]);
  return rows[0];
}

export async function insertItem(tx: Sql, input: ItemCreate & { itemId: string; userId: string; tenantId: string }): Promise<void> {
  await tx.query(
    `insert into planner.items (item_id, user_id, tenant_id, type, title, due_at, course_id) values ($1, $2, $3, $4, $5, $6, $7)`,
    [input.itemId, input.userId, input.tenantId, input.type, input.title, input.dueAt, input.courseId ?? null],
  );
}

/** False when the caller has no such item. */
export async function updateItem(
  tx: Sql,
  userId: string,
  itemId: string,
  update: { title?: string | undefined; dueAt?: string | undefined; courseId?: string | undefined },
): Promise<{ due_at: Date | string; tenant_id: string } | undefined> {
  const { rows } = await tx.query<{ due_at: Date | string; tenant_id: string }>(
    `update planner.items set title = coalesce($3, title), due_at = coalesce($4::timestamptz, due_at), course_id = coalesce($5, course_id)
      where user_id = $1 and item_id = $2 returning due_at, tenant_id`,
    [userId, itemId, update.title ?? null, update.dueAt ?? null, update.courseId ?? null],
  );
  return rows[0];
}

export async function reminderOffsets(tx: Sql, userId: string, itemId: string): Promise<Reminder[]> {
  const { rows } = await tx.query<Reminder>(
    `select offset_min as "offsetMin", channels from planner.reminders where user_id = $1 and item_id = $2 order by offset_min, reminder_id`,
    [userId, itemId],
  );
  return rows;
}

/** Replaces the item's reminders. A completed item's reminders are stored as fired, so they never go out. */
export async function replaceReminders(
  tx: Sql,
  ids: { userId: string; tenantId: string; itemId: string },
  reminders: readonly ReminderRow[],
): Promise<void> {
  await tx.query('delete from planner.reminders where user_id = $1 and item_id = $2', [ids.userId, ids.itemId]);
  if (reminders.length === 0) return;
  await tx.query(
    `insert into planner.reminders (reminder_id, item_id, user_id, tenant_id, offset_min, channels, due_at, fired_at)
     select r.reminder_id, $1, $2, $3, r.offset_min, r.channels, r.due_at,
            coalesce(r.fired_at, (select i.completed_at from planner.items i where i.item_id = $1 and i.user_id = $2))
       from jsonb_to_recordset($4::jsonb) as r(reminder_id text, offset_min integer, channels text[], due_at timestamptz, fired_at timestamptz)`,
    [
      ids.itemId,
      ids.userId,
      ids.tenantId,
      JSON.stringify(
        reminders.map((r) => ({ reminder_id: ulid(), offset_min: r.offsetMin, channels: r.channels, due_at: r.dueAt, fired_at: r.firedAt })),
      ),
    ],
  );
}

/** Reminders cascade with the item. False when the caller has no such item. */
export async function deleteItem(tx: Sql, userId: string, itemId: string): Promise<boolean> {
  const { rows } = await tx.query('delete from planner.items where user_id = $1 and item_id = $2 returning 1', [userId, itemId]);
  return rows.length > 0;
}

/**
 * Completes an open item and writes planner.item.completed in the same transaction. Completing it again changes
 * nothing and emits nothing. False when the caller has no such item.
 */
export async function completeItem(tx: Sql, userId: string, itemId: string, correlationId: string): Promise<boolean> {
  const { rows } = await tx.query<{ type: string; completed_at: Date | string }>(
    `update planner.items set completed_at = now() where user_id = $1 and item_id = $2 and completed_at is null
      returning type, completed_at`,
    [userId, itemId],
  );
  const done = rows[0];
  if (done) {
    await tx.query('update planner.reminders set fired_at = now() where user_id = $1 and item_id = $2 and fired_at is null', [userId, itemId]);
    const completedAt = new Date(done.completed_at).toISOString().replace(/\.\d{3}Z$/, 'Z');
    await writeOutbox(
      tx,
      'planner',
      buildEnvelope('planner', 'planner.item.completed', { userId, itemId, itemType: done.type, completedAt }, { correlationId }),
    );
    return true;
  }
  return (await item(tx, userId, itemId)) !== undefined;
}

export async function habitDays(tx: Sql, userId: string, since: string): Promise<string[]> {
  const { rows } = await tx.query<{ day: string }>(
    `select to_char(day, 'YYYY-MM-DD') as day from planner.habit_days where user_id = $1 and day >= $2::date`,
    [userId, since],
  );
  return rows.map((r) => r.day);
}

export async function streak(
  tx: Sql,
  userId: string,
): Promise<{ current_days: number; longest_days: number; last_active_day: string | null } | undefined> {
  const { rows } = await tx.query<{ current_days: number; longest_days: number; last_active_day: string | null }>(
    `select current_days, longest_days, to_char(last_active_day, 'YYYY-MM-DD') as last_active_day from planner.streaks where user_id = $1`,
    [userId],
  );
  return rows[0];
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from planner.items limit 1');
}
