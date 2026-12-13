import type { PlannerComponents } from '@qmath/contracts/api';

type Schemas = PlannerComponents['schemas'];
export type PlannerItem = Schemas['PlannerItem'];
export type ItemCreate = Schemas['PlannerItemCreate'];
export type ItemUpdate = Schemas['PlannerItemUpdate'];
export type ItemType = Schemas['ItemType'];
export type Habits = Schemas['Habits'];

export const ITEM_TYPES: readonly ItemType[] = ['task', 'deadline', 'examDate', 'studySession'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

/** One same-origin call to the planner module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  const mutating = init.method !== undefined && init.method !== 'GET';
  try {
    const response = await fetchImpl(`/api/planner/v1${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: {
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        // A fresh key per action: a double click or a proxy retry of the same request is applied once.
        ...(mutating ? { 'idempotency-key': crypto.randomUUID() } : {}),
      },
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json().catch(() => undefined)) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

const item = (id: string) => `/items/${encodeURIComponent(id)}`;

export const plannerApi = {
  items: (from: Date) => call<{ items: PlannerItem[] }>(`/items?from=${encodeURIComponent(from.toISOString())}`),
  create: (body: ItemCreate) => call<PlannerItem>('/items', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: ItemUpdate) => call<PlannerItem>(item(id), { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: string) => call<undefined>(item(id), { method: 'DELETE' }),
  complete: (id: string) => call<PlannerItem>(`${item(id)}/complete`, { method: 'POST' }),
  habits: () => call<Habits>('/habits'),
};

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
