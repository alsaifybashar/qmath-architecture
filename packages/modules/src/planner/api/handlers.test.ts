import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { hashFeedToken } from '../ical/index.js';
import { contractErrors } from './contract.test-helper.js';
import { createPlannerApi } from './handlers.js';
import type { ApiContext, PlannerApiDeps, PlannerHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const ITEM = '01JF9A00000000000000000002';
const COURSE = '01JF9A00000000000000000003';
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', role: 'authenticated' };
const itemRow = {
  item_id: ITEM,
  type: 'task',
  title: 'Läs kapitel 3',
  due_at: new Date('2026-12-13T10:00:00Z'),
  course_id: COURSE,
  completed_at: null,
  reminders: [{ offsetMin: 60, channels: ['email'] }],
};

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; token?: string | undefined } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const deps: PlannerApiDeps = {
    db,
    maintenance: new MaintenanceChecker({ module: 'planner', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    configured: () => true,
    version: 'abc123',
    now: () => Date.parse('2026-12-12T10:00:00Z'),
  };
  return { api: createPlannerApi(deps), calls };
}

async function call<P>(
  handler: PlannerHandler<P>,
  params: P,
  init: { method?: string; path?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test${init.path ?? '/api/planner/v1/items'}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
  });
  try {
    return { result: (await handler(request, ctx, params)) as HttpResult, error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string; status?: number } };
  }
}

const withItem: Responder = (text) => (text.includes('from planner.items i') ? [itemRow] : undefined);
const create = { type: 'task', title: 'Läs kapitel 3', dueAt: '2026-12-13T10:00:00Z', courseId: COURSE, reminders: [{ offsetMin: 60, channels: ['email'] }] };

describe('GET /v1/items', () => {
  it('lists the caller\'s items in a window as the student', async () => {
    const { api, calls } = setup(withItem);
    const { result } = await call(api.listItems, undefined, { path: '/api/planner/v1/items?from=2026-12-01T00:00:00Z&type=task' });
    expect(contractErrors('PlannerItemList', result?.body)).toEqual([]);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER, '2026-12-01T00:00:00Z', null, 'task', 500] });
  });

  it('rejects a bad filter and answers 401 without a token', async () => {
    expect((await call(setup().api.listItems, undefined, { path: '/api/planner/v1/items?type=party' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(setup(() => [], { token: undefined }).api.listItems, undefined)).error?.code).toBe('UNAUTHENTICATED');
  });
});

describe('POST /v1/items', () => {
  it('creates the item with its reminders for the token user', async () => {
    const { api, calls } = setup(withItem);
    const { result } = await call(api.createItem, undefined, { method: 'POST', body: create });
    expect(result?.status).toBe(201);
    expect(contractErrors('PlannerItem', result?.body)).toEqual([]);
    expect(calls.find((q) => q.text.includes('insert into planner.items'))?.values.slice(1)).toEqual([USER, 'b2c', 'task', 'Läs kapitel 3', create.dueAt, COURSE]);
    const reminders = calls.find((q) => q.text.includes('insert into planner.reminders'));
    expect(JSON.parse(reminders?.values[3] as string)[0]).toMatchObject({ offset_min: 60, due_at: '2026-12-13T09:00:00.000Z', fired_at: null });
  });

  it('rejects a user ID in the body', async () => {
    const { error } = await call(setup().api.createItem, undefined, { method: 'POST', body: { ...create, userId: USER } });
    expect(error?.code).toBe('VALIDATION_FAILED');
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const { api, calls } = setup(withItem);
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await call(api.createItem, undefined, { method: 'POST', headers, body: create });
    expect((await call(api.createItem, undefined, { method: 'POST', headers, body: create })).result).toEqual(first.result);
    expect(calls.filter((q) => q.text.includes('insert into planner.items'))).toHaveLength(1);
    expect((await call(api.createItem, undefined, { method: 'POST', headers, body: { ...create, title: 'x' } })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 503 MAINTENANCE before authenticating', async () => {
    const { error } = await call(setup(() => [], { maintenance: true, token: undefined }).api.createItem, undefined, { method: 'POST', body: create });
    expect(error?.code).toBe('MAINTENANCE');
  });
});

describe('PATCH /v1/items/{id}', () => {
  const updated: Responder = (text, values) =>
    text.includes('update planner.items') ? [{ due_at: new Date('2026-12-14T10:00:00Z'), tenant_id: 'b2c' }] :
    text.includes('select offset_min') ? [{ offsetMin: 30, channels: ['inapp'] }] : withItem(text, values);

  it('reschedules the existing reminders when the due time moves', async () => {
    const { api, calls } = setup(updated);
    const { result } = await call(api.updateItem, { itemId: ITEM }, { method: 'PATCH', body: { dueAt: '2026-12-14T10:00:00Z' } });
    expect(contractErrors('PlannerItem', result?.body)).toEqual([]);
    const reminders = calls.find((q) => q.text.includes('insert into planner.reminders'));
    expect(JSON.parse(reminders?.values[3] as string)[0]).toMatchObject({ offset_min: 30, due_at: '2026-12-14T09:30:00.000Z' });
  });

  it('leaves reminders alone for a title change', async () => {
    const { api, calls } = setup(updated);
    await call(api.updateItem, { itemId: ITEM }, { method: 'PATCH', body: { title: 'Ny titel' } });
    expect(calls.some((q) => q.text.includes('planner.reminders where'))).toBe(false);
  });

  it('answers 404 for another user\'s item and 400 for an empty body', async () => {
    const { api } = setup();
    expect((await call(api.updateItem, { itemId: ITEM }, { method: 'PATCH', body: { title: 'x' } })).error?.code).toBe('NOT_FOUND');
    expect((await call(api.updateItem, { itemId: ITEM }, { method: 'PATCH', body: {} })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(api.updateItem, { itemId: 'x' }, { method: 'PATCH', body: { title: 'x' } })).error?.code).toBe('NOT_FOUND');
  });
});

describe('DELETE /v1/items/{id}', () => {
  it('deletes the caller\'s item, 404 otherwise', async () => {
    const { api, calls } = setup(() => [{}]);
    expect((await call(api.deleteItem, { itemId: ITEM }, { method: 'DELETE' })).result?.status).toBe(204);
    expect(calls[0]?.values).toEqual([USER, ITEM]);
    expect((await call(setup().api.deleteItem, { itemId: ITEM }, { method: 'DELETE' })).error?.code).toBe('NOT_FOUND');
  });
});

describe('POST /v1/items/{id}/complete', () => {
  it('completes the item and writes planner.item.completed in the same transaction', async () => {
    const done = new Date('2026-12-12T10:00:00.456Z');
    const { api, calls } = setup((text, values) =>
      text.includes('update planner.items set completed_at') ? [{ type: 'task', completed_at: done }] :
      text.includes('from planner.items i') ? [{ ...itemRow, completed_at: done }] : withItem(text, values));
    const { result } = await call(api.completeItem, { itemId: ITEM }, { method: 'POST' });
    expect(contractErrors('PlannerItem', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ completed: true, completedAt: '2026-12-12T10:00:00.456Z' });
    expect(calls.find((q) => q.text.includes('update planner.reminders set fired_at'))?.values).toEqual([USER, ITEM]);
    const outbox = calls.find((q) => q.text.includes('.outbox'));
    expect(outbox?.actor).toEqual({ kind: 'student', claims });
    const envelope = JSON.parse(outbox?.values.find((v) => typeof v === 'string' && v.startsWith('{')) as string);
    expect(envelope).toMatchObject({
      'detail-type': 'planner.item.completed',
      data: { userId: USER, itemId: ITEM, itemType: 'task', completedAt: '2026-12-12T10:00:00Z' },
      meta: { correlationId: 'corr-0001-test' },
    });
  });

  it('emits nothing for an item already completed, and 404 for another user\'s item', async () => {
    const { api, calls } = setup(withItem);
    expect((await call(api.completeItem, { itemId: ITEM }, { method: 'POST' })).result?.status).toBe(200);
    expect(calls.some((q) => q.text.includes('outbox'))).toBe(false);
    expect((await call(setup().api.completeItem, { itemId: ITEM }, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
  });
});

describe('GET /v1/habits', () => {
  it('returns a 91-day calendar and the streaks', async () => {
    const { api, calls } = setup((text) => {
      if (text.includes('planner.habit_days')) return [{ day: '2026-12-12' }];
      if (text.includes('planner.streaks')) return [{ current_days: 3, longest_days: 8, last_active_day: '2026-12-12' }];
      return undefined;
    });
    const { result } = await call(api.getHabits, undefined, { path: '/api/planner/v1/habits' });
    expect(contractErrors('Habits', result?.body)).toEqual([]);
    const body = result?.body as { days: { date: string; active: boolean }[]; currentStreak: number; longestStreak: number };
    expect(body.days).toHaveLength(91);
    expect(body.days.at(-1)).toEqual({ date: '2026-12-12', active: true });
    expect(body).toMatchObject({ currentStreak: 3, longestStreak: 8 });
    expect(calls[0]?.values).toEqual([USER, '2026-09-13']);
  });
});

describe('iCal feed', () => {
  const TOKEN = 'A'.repeat(43);
  const feedPath = '/api/planner/v1/ical-feed';

  it('GET says whether a live feed exists, never the token', async () => {
    const { api, calls } = setup((text) => (text.includes('planner.ical_tokens') ? [{ created_at: new Date('2026-12-01T10:00:00Z') }] : undefined));
    const { result } = await call(api.getIcalFeed, undefined, { path: feedPath });
    expect(contractErrors('IcalFeedState', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ exists: true, createdAt: '2026-12-01T10:00:00.000Z' });
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
    expect((await call(setup().api.getIcalFeed, undefined, { path: feedPath })).result?.body).toEqual({ exists: false });
  });

  it('POST rotates the feed and returns the URL once; only the hash is stored', async () => {
    const { api, calls } = setup();
    const { result } = await call(api.createIcalFeed, undefined, { method: 'POST', path: feedPath, headers: { 'Idempotency-Key': '01JF9A0000000000000000000K' } });
    expect(result?.status).toBe(201);
    expect(contractErrors('IcalFeedCreated', result?.body)).toEqual([]);
    const url = (result?.body as { url: string }).url;
    const token = /^https:\/\/qmath\.test\/api\/planner\/v1\/ical\/([A-Za-z0-9_-]{43})\.ics$/.exec(url)?.[1] ?? '';
    expect(token).not.toBe('');
    expect(calls.map((q) => q.text.split(' ')[0])).toEqual(['update', 'insert']);
    expect(calls[1]?.values).toEqual([expect.any(String), USER, 'b2c', hashFeedToken(token)]);
    expect(JSON.stringify(calls)).not.toContain(token);
  });

  it('DELETE revokes the feed, and answers 204 when there is none', async () => {
    const { api, calls } = setup();
    expect((await call(api.revokeIcalFeed, undefined, { method: 'DELETE', path: feedPath })).result?.status).toBe(204);
    expect(calls[0]?.text).toContain('set revoked_at = now()');
  });

  it('the student routes need a token', async () => {
    expect((await call(setup(() => [], { token: undefined }).api.createIcalFeed, undefined, { method: 'POST', path: feedPath })).error?.code).toBe(
      'UNAUTHENTICATED',
    );
  });

  it('GET {token}.ics serves the owner\'s calendar as the system actor, cacheable 15 min, no referrer', async () => {
    const { api, calls } = setup((text) => {
      if (text.includes('planner.ical_tokens')) return [{ user_id: USER }];
      if (text.includes('from planner.items')) return [{ item_id: ITEM, type: 'task', title: 'Läs', due_at: new Date('2026-12-13T10:00:00Z') }];
      return undefined;
    });
    const { result } = await call(api.getIcalCalendar, { file: `${TOKEN}.ics` }, { path: `/api/planner/v1/ical/${TOKEN}.ics` });
    expect(result?.status).toBe(200);
    expect(result?.headers).toEqual({ 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, s-maxage=900', 'referrer-policy': 'no-referrer' });
    expect(String(result?.body)).toContain('SUMMARY:Läs');
    expect(calls.every((q) => q.actor.kind === 'system')).toBe(true);
    expect(calls[0]?.values).toEqual([hashFeedToken(TOKEN)]);
    expect(calls[1]?.values[0]).toBe(USER);
  });

  it('GET {token}.ics answers the same 404 for an unknown, revoked or malformed token', async () => {
    for (const file of [`${TOKEN}.ics`, TOKEN, 'short.ics', `${TOKEN}.ics.ics`]) {
      const { api } = setup();
      const { error } = await call(api.getIcalCalendar, { file }, { path: `/api/planner/v1/ical/${file}` });
      expect(error?.code).toBe('NOT_FOUND');
    }
  });

  it('GET {token}.ics answers 503 MAINTENANCE in maintenance', async () => {
    const { error } = await call(setup(() => [], { maintenance: true }).api.getIcalCalendar, { file: `${TOKEN}.ics` }, { path: `/api/planner/v1/ical/${TOKEN}.ics` });
    expect(error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/health', () => {
  it('reports health from the database only and works in maintenance', async () => {
    const { result } = await call(setup(() => [], { maintenance: true }).api.getHealth, undefined, { path: '/api/planner/v1/health' });
    expect(result?.body).toEqual({ status: 'ok', module: 'planner', version: 'abc123' });
    expect((await call(setup(() => new Error('down')).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
