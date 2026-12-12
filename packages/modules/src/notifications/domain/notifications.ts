import type { NotificationsComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';

type Schemas = NotificationsComponents['schemas'];
export type Notification = Schemas['Notification'];
export type Preferences = Schemas['Preferences'];
type Bilingual = { en: string; sv: string };

export interface InboxRow {
  notification_id: string;
  kind: Notification['kind'];
  title: Bilingual;
  body: Bilingual;
  link: string | null;
  read_at: Date | null;
  created_at: Date;
}

export function toNotification(row: InboxRow): Notification {
  return {
    notificationId: row.notification_id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    ...(row.link === null ? {} : { link: row.link }),
    read: row.read_at !== null,
    createdAt: row.created_at.toISOString(),
  };
}

export interface PreferencesRow {
  reminders: boolean;
  digest: boolean;
  achievements: boolean;
  exam_results: boolean;
  billing: boolean;
  product: boolean;
}

/** Same as the column defaults: everything on except product email, which also needs marketing consent. */
export const DEFAULT_PREFERENCES: Preferences = {
  reminders: true,
  digest: true,
  achievements: true,
  examResults: true,
  billing: true,
  product: false,
};

export function toPreferences(row: PreferencesRow | undefined): Preferences {
  if (!row) return DEFAULT_PREFERENCES;
  const { exam_results, ...rest } = row;
  return { ...rest, examResults: exam_results };
}

const preferencesSchema = z.strictObject({
  reminders: z.boolean(),
  digest: z.boolean(),
  achievements: z.boolean(),
  examResults: z.boolean(),
  billing: z.boolean(),
  product: z.boolean(),
});

export function parsePreferences(input: unknown): Preferences {
  const result = preferencesSchema.safeParse(input);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return result.data;
}
