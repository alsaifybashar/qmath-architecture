import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { stockholmDate } from '../domain/planner.js';

/** Rows fired per run. The job runs every minute; a backlog drains over the next runs. */
const BATCH = 500;
/** A reminder more than this late (the job was down) is marked fired without notifying: it would only be noise. */
const STALE_MS = 24 * 3_600_000;
/** Local hour of `planner-daily-digest` (README §7: 06:30 Europe/Stockholm). */
const DIGEST_HOUR = 6;
const TITLE_MAX = 120;

// shortcut: planner has no copy of the student's locale (user.updated names changed fields, not values); notifications
// renders email in the recipient's locale at send time, so this field is informational.
const LOCALE = 'sv';

const iso = (value: Date | string) => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

interface DueRow {
  reminder_id: string;
  user_id: string;
  item_id: string;
  channels: ('email' | 'inapp')[];
  due_at: Date | string;
  item_type: string;
  title: string;
  item_due_at: Date | string;
}

export interface JobResult {
  emitted: number;
  skipped: number;
}

/**
 * `planner-reminders`, every minute (README §5.7, §7). In one transaction, as the system actor: marks every due
 * reminder fired and writes `planner.reminder.due` to the outbox for each, so an event goes out exactly when its row is
 * marked. `skip locked` lets an overlapping run take other rows; a crash rolls both back for the next run. Reminders
 * of a student paused for erasure (planner.reminder_pauses) stay unfired, and fire after a cancellation if still due.
 */
export async function runReminders(db: ModuleDb, nowMs = Date.now()): Promise<JobResult> {
  return db.run({ kind: 'system' }, async (tx) => {
    const { rows } = await tx.query<DueRow>(
      `with due as (
         select reminder_id from planner.reminders
          where fired_at is null and due_at <= $1
            and not exists (select 1 from planner.tombstones t where t.user_id = planner.reminders.user_id)
            and not exists (select 1 from planner.reminder_pauses p where p.user_id = planner.reminders.user_id and not p.cancelled)
          order by due_at limit $2 for update skip locked
       )
       update planner.reminders r set fired_at = $1
         from due, planner.items i
        where r.reminder_id = due.reminder_id and i.item_id = r.item_id and i.user_id = r.user_id
       returning r.reminder_id, r.user_id, r.item_id, r.channels, r.due_at, i.type as item_type, i.title, i.due_at as item_due_at`,
      [new Date(nowMs), BATCH],
    );
    const correlationId = ulid(nowMs);
    let emitted = 0;
    for (const r of rows) {
      if (nowMs - new Date(r.due_at).getTime() > STALE_MS) continue;
      await emit(tx, correlationId, {
        userId: r.user_id,
        itemId: r.item_id,
        reminderId: r.reminder_id,
        kind: 'item',
        itemType: r.item_type,
        title: r.title,
        dueAt: iso(r.item_due_at),
        channels: r.channels,
      });
      emitted += 1;
    }
    return { emitted, skipped: rows.length - emitted };
  });
}

/**
 * `planner-daily-digest` (README §7): scheduled hourly in UTC, acts only in the 06:00 Europe/Stockholm hour. One
 * `planner.reminder.due` (kind `digest`) per student with open items due today, naming the earliest. Its reminderId is
 * `digest:<date>`, and notifications (NTF-03) dedupes on it,
 * so a second run the same day notifies nobody.
 */
export async function runDailyDigest(db: ModuleDb, nowMs = Date.now()): Promise<JobResult> {
  const hour = Number(new Date(nowMs).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }));
  if (hour !== DIGEST_HOUR) return { emitted: 0, skipped: 0 };
  const today = stockholmDate(nowMs);
  return db.run({ kind: 'system' }, async (tx) => {
    const { rows } = await tx.query<{ user_id: string; item_id: string; type: string; title: string; due_at: Date | string }>(
      `select distinct on (user_id) user_id, item_id, type, title, due_at from planner.items
        where completed_at is null and (due_at at time zone 'Europe/Stockholm')::date = $1::date
          and not exists (select 1 from planner.tombstones t where t.user_id = planner.items.user_id)
          and not exists (select 1 from planner.reminder_pauses p where p.user_id = planner.items.user_id and not p.cancelled)
        order by user_id, due_at, item_id`,
      [today],
    );
    const correlationId = ulid(nowMs);
    for (const r of rows) {
      await emit(tx, correlationId, {
        userId: r.user_id,
        itemId: r.item_id,
        reminderId: `digest:${today}`,
        kind: 'digest',
        itemType: r.type,
        title: r.title,
        dueAt: iso(r.due_at),
        channels: ['inapp', 'email'],
      });
    }
    return { emitted: rows.length, skipped: 0 };
  });
}

interface Due {
  userId: string;
  itemId: string;
  reminderId: string;
  kind: 'item' | 'digest';
  itemType: string;
  title: string;
  dueAt: string;
  channels: ('email' | 'inapp')[];
}

function emit(tx: Sql, correlationId: string, due: Due): Promise<string> {
  // events.md §4: the title is the only user text on the bus, cut to 120 UTF-16 units without splitting a character.
  let title = '';
  for (const ch of due.title) {
    if (title.length + ch.length > TITLE_MAX) break;
    title += ch;
  }
  return writeOutbox(tx, 'planner', buildEnvelope('planner', 'planner.reminder.due', { ...due, title, locale: LOCALE }, { correlationId }));
}
