import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { call, fromLocalInput, plannerApi, readItems, sortItems, toLocalInput, type PlannerItem } from './api';
import { plannerMessages } from './messages';

const item = (itemId: string, dueAt: string, completed = false): PlannerItem => ({ itemId, type: 'task', title: itemId, dueAt, reminders: [], completed });

describe('local date-time input', () => {

  it('round-trips an instant through the local datetime-local value', () => {
    const iso = '2026-12-20T09:30:00.000Z';
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
    expect(fromLocalInput('')).toBeUndefined();
    expect(fromLocalInput('not a date')).toBeUndefined();
  });
});

describe('sortItems', () => {
  it('puts open items first by due date, then completed ones newest first', () => {
    const sorted = sortItems([item('done-old', '2026-12-01T00:00:00Z', true), item('later', '2026-12-30T00:00:00Z'), item('done-new', '2026-12-10T00:00:00Z', true), item('soon', '2026-12-14T00:00:00Z')]);
    expect(sorted.map((i) => i.itemId)).toEqual(['soon', 'later', 'done-new', 'done-old']);
  });
});

describe('call', () => {
  it('posts JSON same-origin to the planner routes', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 201 }));
    expect(await call('/items', { method: 'POST', body: '{}' }, fetchImpl)).toEqual({ ok: true, body: {} });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/planner/v1/items');
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' } });
  });

  it('reports failures without throwing', async () => {
    expect(await call('/items/X', { method: 'DELETE' }, vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })))).toEqual({ ok: false, status: 404 });
    expect(await call('/habits', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });

  it('accepts an empty 204 body', async () => {
    expect(await call('/items/X', { method: 'DELETE' }, vi.fn<typeof fetch>(async () => new Response(null, { status: 204 })))).toEqual({ ok: true, body: undefined });
  });
});

describe('readItems', () => {
  const HOUR = 3_600_000;
  const many = (n: number, step = HOUR, start = 0) => Array.from({ length: n }, (_, i) => item(`I${String(start + i).padStart(5, '0')}`, new Date(Date.UTC(2026, 0, 1) + i * step).toISOString()));
  /** As the module answers: from a time on, by time and ID, at most 500. `failAt` is the request that fails. */
  const server = (all: PlannerItem[], failAt?: number, status = 503) => {
    let calls = 0;
    return vi.fn(async (from?: string) =>
      ++calls === failAt
        ? { ok: false as const, status }
        : { ok: true as const, body: { items: all.filter((i) => from === undefined || i.dueAt >= from).sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.itemId.localeCompare(b.itemId)).slice(0, 500) } },
    );
  };
  const ids = (items: readonly PlannerItem[]) => items.map((i) => i.itemId);

  it.each([
    [0, 1],
    [499, 1],
    [500, 2],
    [501, 2],
    [1000, 3],
  ])('reads all of %i items, each once, in %i requests', async (n, requests) => {
    const all = many(n);
    const read = server(all);
    const list = await readItems(undefined, read);
    expect(list).toEqual({ items: all, whole: true });
    expect(read).toHaveBeenCalledTimes(requests);
    expect(read.mock.calls[0]).toEqual([undefined]);
  });

  it('neither loses nor doubles items with the same time at the limit of a page', async () => {
    const all = [...many(495), ...many(10, 0, 600).map((i) => ({ ...i, dueAt: new Date(Date.UTC(2026, 0, 1) + 495 * HOUR).toISOString() })), item('Z', '2027-01-01T00:00:00.000Z')];
    const list = await readItems(undefined, server(all));
    expect(ids(list.items)).toEqual(ids(all));
    expect(list.whole).toBe(true);
  });

  it('ends, says so and goes on after it when one time has more items than an answer', async () => {
    const all = [...many(620, 0), item('Z', '2027-01-01T00:00:00.000Z')];
    const read = server(all);
    const list = await readItems(undefined, read);
    expect(list).toMatchObject({ whole: false });
    expect(list.status).toBeUndefined();
    expect(ids(list.items)).toHaveLength(501);
    expect(ids(list.items)).toContain('Z');
    const same = many(500);
    const stuck = vi.fn(async () => ({ ok: true as const, body: { items: same } }));
    expect((await readItems(undefined, stuck)).whole).toBe(false);
    expect(stuck.mock.calls.length).toBeLessThan(5);
  });

  it('gives what was read and the status when a request fails', async () => {
    expect(await readItems(undefined, server(many(501), 2))).toEqual({ items: many(500), whole: false, status: 503 });
    expect(await readItems(undefined, server(many(501), 1, 401))).toEqual({ items: [], whole: false, status: 401 });
    expect(await readItems(undefined, async () => ({ ok: true, body: undefined as never }))).toEqual({ items: [], whole: false, status: 0 });
  });
});

describe('plannerApi.remove', () => {
  it('treats an item that is already gone as deleted', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    try {
      expect(await plannerApi.remove('X')).toEqual({ ok: true, body: undefined });
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('planner messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(plannerMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    expect(Object.keys(sv?.types ?? {})).toEqual(Object.keys(en?.types ?? {}));
  });
});
