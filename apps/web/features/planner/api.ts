import type { PlannerComponents } from '@qmath/contracts/api';

type Schemas = PlannerComponents['schemas'];
export type PlannerItem = Schemas['PlannerItem'];
export type ItemCreate = Schemas['PlannerItemCreate'];
export type ItemUpdate = Schemas['PlannerItemUpdate'];
export type ItemType = Schemas['ItemType'];
export type Habits = Schemas['Habits'];
export type IcalFeedState = Schemas['IcalFeedState'];

export const ITEM_TYPES: readonly ItemType[] = ['task', 'deadline', 'examDate', 'studySession'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

/** One same-origin call to the planner module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api/planner/v1${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json().catch(() => undefined)) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

const item = (id: string) => `/items/${encodeURIComponent(id)}`;

export const plannerApi = {
  // Unfiltered, so an old unfinished item never drops out of sight; the module caps the list at 500.
  items: () => call<{ items: PlannerItem[] }>('/items'),
  create: (body: ItemCreate, key?: string) => call<PlannerItem>('/items', { method: 'POST', body: JSON.stringify(body), ...(key === undefined ? {} : { headers: { 'idempotency-key': key } }) }),
  update: (id: string, body: ItemUpdate) => call<PlannerItem>(item(id), { method: 'PATCH', body: JSON.stringify(body) }),
  // Already gone (a second tab, a double click) is what the student wanted.
  remove: async (id: string): Promise<ApiResult<undefined>> => {
    const r = await call<undefined>(item(id), { method: 'DELETE' });
    return !r.ok && r.status === 404 ? { ok: true, body: undefined } : r;
  },
  complete: (id: string) => call<PlannerItem>(`${item(id)}/complete`, { method: 'POST' }),
  habits: () => call<Habits>('/habits'),
  feed: () => call<IcalFeedState>('/ical-feed'),
  // Creates or rotates. No Idempotency-Key: the module ignores it here, so that the secret URL is never stored.
  createFeed: () => call<Schemas['IcalFeedCreated']>('/ical-feed', { method: 'POST' }),
  removeFeed: () => call<undefined>('/ical-feed', { method: 'DELETE' }),
};

/** False when the browser has no clipboard or refuses it; the student then copies by hand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** `<input type="datetime-local">` value (the student's local time) for an RFC 3339 instant, and back. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string | undefined {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Open items first by due date, then completed ones, most recent first. */
export function sortItems(items: readonly PlannerItem[]): PlannerItem[] {
  return [...items].sort((a, b) => Number(a.completed) - Number(b.completed) || (a.completed ? b.dueAt.localeCompare(a.dueAt) : a.dueAt.localeCompare(b.dueAt)));
}
