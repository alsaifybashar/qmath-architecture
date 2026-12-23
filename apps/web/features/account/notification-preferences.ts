import type { NotificationsComponents } from '@qmath/contracts/api';
import type { ApiResult } from '../exams/api';
import { call } from '../exercises/api';

export type Preferences = NotificationsComponents['schemas']['Preferences'];

/**
 * A preference only decides about email. Achievements and product have no email, so a control would do nothing. Billing
 * is hidden for the free launch, where only an admin's complimentary grant sends one: show it when billing opens.
 */
export const SHOWN_KINDS = ['reminders', 'digest', 'examResults'] as const satisfies readonly (keyof Preferences)[];
export type ShownKind = (typeof SHOWN_KINDS)[number];
export type Choices = Pick<Preferences, ShownKind>;

const PATH = '/notifications/v1/preferences';

export const loadPreferences = (fetchImpl?: typeof fetch) => call<Preferences>(PATH, {}, fetchImpl);

/** PUT replaces every kind, so the hidden ones are read again first: an unsubscribe link may have changed them since. */
export async function savePreferences({ reminders, digest, examResults }: Choices, fetchImpl?: typeof fetch): Promise<ApiResult<Preferences>> {
  const current = await loadPreferences(fetchImpl);
  if (!current.ok) return current;
  return call<Preferences>(PATH, { method: 'PUT', body: JSON.stringify({ ...current.body, reminders, digest, examResults }) }, fetchImpl);
}
