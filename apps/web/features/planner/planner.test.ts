import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { call, fromLocalInput, sortItems, toLocalInput, type PlannerItem } from './api';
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
  it('sends a fresh Idempotency-Key with each mutation, none with a read', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 201 }));
    await call('/items', { method: 'POST', body: '{}' }, fetchImpl);
    await call('/items', { method: 'POST', body: '{}' }, fetchImpl);
    await call('/habits', {}, fetchImpl);
    const headers = fetchImpl.mock.calls.map(([, init]) => (init?.headers ?? {}) as Record<string, string>);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/planner/v1/items');
    expect(headers[0]?.['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers[1]?.['idempotency-key']).not.toBe(headers[0]?.['idempotency-key']);
    expect(headers[2]?.['idempotency-key']).toBeUndefined();
  });

  it('reports failures without throwing', async () => {
    expect(await call('/items/X', { method: 'DELETE' }, vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })))).toEqual({ ok: false, status: 404 });
    expect(await call('/habits', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });

  it('accepts an empty 204 body', async () => {
    expect(await call('/items/X', { method: 'DELETE' }, vi.fn<typeof fetch>(async () => new Response(null, { status: 204 })))).toEqual({ ok: true, body: undefined });
  });
});

describe('planner messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(plannerMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    expect(Object.keys(sv?.types ?? {})).toEqual(Object.keys(en?.types ?? {}));
  });
});
