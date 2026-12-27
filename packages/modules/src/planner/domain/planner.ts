import { z } from 'zod';

export const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Request bodies and queries from openapi/planner.yaml, strict like the contract (`additionalProperties: false`). */
const itemType = z.enum(['task', 'deadline', 'examDate', 'studySession']);
const timestamp = z.iso.datetime({ offset: true });
const reminder = z.strictObject({
  offsetMin: z.int().min(0).max(366 * 24 * 60),
  channels: z
    .array(z.enum(['email', 'inapp']))
    .min(1)
    .refine((c) => new Set(c).size === c.length, 'channels must be unique'),
});
const fields = {
  title: z.string().min(1).max(200),
  dueAt: timestamp,
  courseId: z.string().regex(ULID, 'must be a ULID'),
  reminders: z.array(reminder).max(10),
};

export const itemCreateSchema = z.strictObject({ type: itemType, ...fields, courseId: fields.courseId.optional() });
export const itemUpdateSchema = z
  .strictObject({
    title: fields.title.optional(),
    dueAt: fields.dueAt.optional(),
    courseId: fields.courseId.optional(),
    reminders: fields.reminders.optional(),
  })
  .refine((u) => Object.keys(u).length > 0, 'at least one field is required');
export const itemQuerySchema = z.strictObject({ from: timestamp.optional(), to: timestamp.optional(), type: itemType.optional() });

export type ItemCreate = z.infer<typeof itemCreateSchema>;
export type ItemUpdate = z.infer<typeof itemUpdateSchema>;
export type Reminder = z.infer<typeof reminder>;

export interface ReminderRow {
  offsetMin: number;
  channels: string[];
  dueAt: string;
  /** Set for a reminder whose time has already passed, so the planner-reminders job never fires it late. */
  firedAt: string | null;
}

/** Reminder rows for an item due at `dueAt`: each fires `offsetMin` minutes before it, never in the past. */
export function scheduleReminders(dueAt: string, reminders: readonly Reminder[], nowMs: number): ReminderRow[] {
  const due = Date.parse(dueAt);
  return reminders.map((r) => {
    const at = due - r.offsetMin * 60_000;
    return {
      offsetMin: r.offsetMin,
      channels: [...r.channels],
      dueAt: new Date(at).toISOString(),
      firedAt: at <= nowMs ? new Date(nowMs).toISOString() : null,
    };
  });
}

/** The activity calendar: `days` dates ending today, each active when it has a habit day. */
export function habitCalendar(activeDays: ReadonlySet<string>, today: string, days: number): { date: string; active: boolean }[] {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, active: activeDays.has(date) };
  });
}

/** One missed day in a row does not end a streak (ADR-0059): it is current until two days are missed. */
export function currentStreak(streak: { current_days: number; last_active_day: string | null } | undefined, today: string): number {
  if (!streak?.last_active_day) return 0;
  const gapDays = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${streak.last_active_day}T00:00:00Z`)) / 86_400_000;
  return gapDays <= 2 ? streak.current_days : 0;
}

/** Today's date in Europe/Stockholm, the planner's day boundary (README §5.7). */
export const stockholmDate = (nowMs: number): string => new Date(nowMs).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
