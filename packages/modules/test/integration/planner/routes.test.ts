import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { applyConfigDeployed } from '../../../src/maintenance.js';
import { stockholmDate } from '../../../src/planner/domain/planner.js';
import { plannerMaintenance } from '../../../src/planner/ops/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, contractErrors, id, outbox, plannerApi } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const SYSTEM = { kind: 'system' } as const;
const DUE = new Date(NOW_MS + 3 * 86_400_000).toISOString();
const COURSE = id(1);

const create = (extra: object = {}) => ({
  type: 'deadline',
  title: 'Inlämning 3',
  dueAt: DUE,
  courseId: COURSE,
  reminders: [{ offsetMin: 60, channels: ['inapp', 'email'] }],
  ...extra,
});

describe.skipIf(url === undefined)('planner item routes against Postgres', () => {
  it('creates, lists, updates and deletes items contract-exact, with reminders, idempotency and owner-only access', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = plannerApi(dbFor('planner'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'pln09-items-a');
      const b = await signIn(owner, NOW_MS, 'pln09-items-b');
      const t = a.token();

      const created = await call(api.createItem, '/items', { token: t, key: id(10), body: create() });
      expect(created).toMatchObject({ status: 201, headers: { 'cache-control': 'private, no-store' } });
      expect(contractErrors('PlannerItem', created.body)).toEqual([]);
      const item = created.body as { itemId: string };
      expect(created.body).toEqual({
        itemId: item.itemId,
        type: 'deadline',
        title: 'Inlämning 3',
        dueAt: DUE,
        courseId: COURSE,
        reminders: [{ offsetMin: 60, channels: ['inapp', 'email'] }],
        completed: false,
      });
      expect(await call(api.createItem, '/items', { token: t, key: id(10), body: create() })).toEqual(created);
      await expect(call(api.createItem, '/items', { token: t, key: id(10), body: create({ title: 'other' }) })).rejects.toMatchObject({
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
      const reminders = await owner.query('select due_at, fired_at, tenant_id is not null as t from planner.reminders where item_id = $1', [item.itemId]);
      expect(reminders.rows).toEqual([{ due_at: new Date(Date.parse(DUE) - 3_600_000), fired_at: null, t: true }]);

      const list = await call(api.listItems, `/items?type=deadline&from=${encodeURIComponent(new Date(NOW_MS).toISOString())}`, { token: t });
      expect(contractErrors('PlannerItemList', list.body)).toEqual([]);
      expect(list.body).toEqual({ items: [created.body] });
      expect((await call(api.listItems, '/items?type=task', { token: t })).body).toEqual({ items: [] });
      expect((await call(api.listItems, '/items', { token: b.token() })).body).toEqual({ items: [] });

      // A new due time reschedules the stored reminders from the new instant.
      const later = new Date(Date.parse(DUE) + 86_400_000).toISOString();
      const patched = await call(api.updateItem, '', { method: 'PATCH', token: t, body: { dueAt: later }, params: { itemId: item.itemId } });
      expect(patched.body).toMatchObject({ dueAt: later, reminders: [{ offsetMin: 60 }] });
      expect(contractErrors('PlannerItem', patched.body)).toEqual([]);
      const moved = await owner.query('select due_at from planner.reminders where item_id = $1', [item.itemId]);
      expect(moved.rows).toEqual([{ due_at: new Date(Date.parse(later) - 3_600_000) }]);

      // Another student's item answers 404 on every item route and is left untouched (RLS and the userId filter).
      const other = { token: b.token(), params: { itemId: item.itemId } };
      await expect(call(api.updateItem, '', { ...other, method: 'PATCH', body: { title: 'x' } })).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
      await expect(call(api.completeItem, '', other)).rejects.toMatchObject({ status: 404 });
      await expect(call(api.deleteItem, '', { ...other, method: 'DELETE' })).rejects.toMatchObject({ status: 404 });
      await expect(call(api.deleteItem, '', { method: 'DELETE', token: t, params: { itemId: 'not-a-ulid' } })).rejects.toMatchObject({ status: 404 });

      await expect(call(api.createItem, '/items', { token: t, body: create({ userId: b.uid }) })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(call(api.createItem, '/items', { token: t, body: create({ title: '' }) })).rejects.toMatchObject({ status: 400 });
      await expect(call(api.updateItem, '', { method: 'PATCH', token: t, body: {}, params: { itemId: item.itemId } })).rejects.toMatchObject({ status: 400 });
      await expect(call(api.createItem, '/items', { body: create() })).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      await expect(call(api.listItems, '/items', { token: a.token({ drop: ['qm:uid'] }) })).rejects.toMatchObject({ status: 401 });

      expect(await call(api.deleteItem, '', { method: 'DELETE', token: t, params: { itemId: item.itemId } })).toMatchObject({ status: 204 });
      const gone = await owner.query('select (select count(*) from planner.items where item_id = $1)::int as i, (select count(*) from planner.reminders where item_id = $1)::int as r', [
        item.itemId,
      ]);
      expect(gone.rows).toEqual([{ i: 0, r: 0 }]);
      expect(await outbox(owner, 'planner.item.completed', b.uid)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('completes an item once: planner.item.completed goes to the outbox in the same transaction and its reminders never fire', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = plannerApi(dbFor('planner'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'pln09-complete');
      const t = a.token();
      const { itemId } = (await call(api.createItem, '/items', { token: t, body: create({ type: 'task' }) })).body as { itemId: string };

      const done = await call(api.completeItem, '', { token: t, key: id(20), params: { itemId } });
      expect(done.body).toMatchObject({ itemId, completed: true, completedAt: expect.any(String) });
      expect(contractErrors('PlannerItem', done.body)).toEqual([]);
      expect(await call(api.completeItem, '', { token: t, key: id(20), params: { itemId } })).toEqual(done);
      expect((await call(api.completeItem, '', { token: t, params: { itemId } })).body).toEqual(done.body);

      const events = await outbox(owner, 'planner.item.completed', a.uid);
      expect(events.map((e) => e.data)).toEqual([
        { userId: a.uid, itemId, itemType: 'task', completedAt: (done.body as { completedAt: string }).completedAt.replace(/\.\d{3}Z$/, 'Z') },
      ]);
      expect(events[0]?.meta).toMatchObject({ correlationId: '01JTESTPNR09C0RRE1AT10N001', producer: 'planner' });
      expect((await owner.query('select count(*)::int as n from planner.reminders where item_id = $1 and fired_at is null', [itemId])).rows[0]).toEqual({ n: 0 });

      // Rescheduling a completed item keeps its reminders fired.
      await call(api.updateItem, '', { method: 'PATCH', token: t, body: { reminders: [{ offsetMin: 30, channels: ['inapp'] }] }, params: { itemId } });
      expect((await owner.query('select count(*)::int as n from planner.reminders where item_id = $1 and fired_at is null', [itemId])).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('planner habits and iCal routes against Postgres', () => {
  it('returns the 91-day calendar with current and longest streak, only for the caller', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = plannerApi(dbFor('planner'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'pln09-habits');
      const b = await signIn(owner, NOW_MS, 'pln09-habits-b');
      const today = stockholmDate(NOW_MS);
      const tenant = 'b2c';
      await owner.query(`insert into planner.habit_days (user_id, tenant_id, day) values ($1, $2, $3::date), ($1, $2, $3::date - 1)`, [a.uid, tenant, today]);
      await owner.query(`insert into planner.streaks (user_id, tenant_id, current_days, longest_days, last_active_day) values ($1, $2, 2, 5, $3)`, [
        a.uid,
        tenant,
        today,
      ]);

      const habits = await call(api.getHabits, '/habits', { token: a.token() });
      expect(contractErrors('Habits', habits.body)).toEqual([]);
      const body = habits.body as { days: { date: string; active: boolean }[]; currentStreak: number; longestStreak: number };
      expect(body.days).toHaveLength(91);
      expect(body.days.at(-1)).toEqual({ date: today, active: true });
      expect(body.days.filter((d) => d.active)).toHaveLength(2);
      expect(body).toMatchObject({ currentStreak: 2, longestStreak: 5 });

      const empty = (await call(api.getHabits, '/habits', { token: b.token() })).body as typeof body;
      expect(empty).toMatchObject({ currentStreak: 0, longestStreak: 0 });
      expect(empty.days.some((d) => d.active)).toBe(false);
    } finally {
      await rollback();
    }
  });

  it('creates, rotates and revokes the iCal feed; the public calendar answers only for a live token', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = plannerApi(dbFor('planner'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'pln09-ical');
      const t = a.token();
      await call(api.createItem, '/items', { token: t, body: create({ title: 'Tenta envariabel' }) });
      expect((await call(api.getIcalFeed, '/ical-feed', { token: t })).body).toEqual({ exists: false });

      const first = await call(api.createIcalFeed, '/ical-feed', { method: 'POST', token: t });
      expect(first.status).toBe(201);
      expect(contractErrors('IcalFeedCreated', first.body)).toEqual([]);
      const tokenOf = (r: { body?: unknown }) => /\/api\/planner\/v1\/ical\/([A-Za-z0-9_-]{43})\.ics$/.exec((r.body as { url: string }).url)?.[1] as string;
      const token1 = tokenOf(first);
      const state = await call(api.getIcalFeed, '/ical-feed', { token: t });
      expect(state.body).toMatchObject({ exists: true });
      expect(contractErrors('IcalFeedState', state.body)).toEqual([]);
      expect(JSON.stringify(state.body)).not.toContain(token1);
      const stored = await owner.query<{ h: Buffer }>('select token_sha256 as h from planner.ical_tokens where user_id = $1', [a.uid]);
      expect(stored.rows.map((r) => r.h.toString('base64url'))).not.toContain(token1);

      const feed = (token: string) => call(api.getIcalCalendar, '', { params: { file: `${token}.ics` } });
      const calendar = await feed(token1);
      expect(calendar).toMatchObject({
        status: 200,
        headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, s-maxage=900', 'referrer-policy': 'no-referrer' },
      });
      expect(calendar.body as string).toContain('BEGIN:VCALENDAR');
      expect(calendar.body as string).toContain('Tenta envariabel');

      const token2 = tokenOf(await call(api.createIcalFeed, '/ical-feed', { method: 'POST', token: t }));
      expect(token2).not.toBe(token1);
      await expect(feed(token1)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
      expect((await feed(token2)).status).toBe(200);

      expect(await call(api.revokeIcalFeed, '/ical-feed', { method: 'DELETE', token: t })).toMatchObject({ status: 204 });
      await expect(feed(token2)).rejects.toMatchObject({ status: 404 });
      await expect(call(api.getIcalCalendar, '', { params: { file: 'short.ics' } })).rejects.toMatchObject({ status: 404 });
      await expect(call(api.getIcalCalendar, '', { params: { file: `${token2}.txt` } })).rejects.toMatchObject({ status: 404 });
      expect((await call(api.getIcalFeed, '/ical-feed', { token: t })).body).toEqual({ exists: false });
      await expect(call(api.createIcalFeed, '/ical-feed', { method: 'POST' })).rejects.toMatchObject({ status: 401 });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('planner maintenance and outages against Postgres', () => {
  it('answers 503 MAINTENANCE on every student route and the public feed while health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const api = plannerApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'pln09-maint');
      const t = a.token();
      await owner.query('delete from planner.maintenance_state');
      await db.run(SYSTEM, (tx) => applyConfigDeployed(tx, 'planner', { version: 'it-1', modulesInMaintenance: ['planner'] }, '2099-01-01T00:00:00Z'));
      const p = { itemId: id(30) };
      const calls = [
        () => call(api.listItems, '/items', { token: t }),
        () => call(api.createItem, '/items', { token: t, body: create() }),
        () => call(api.updateItem, '', { method: 'PATCH', token: t, body: { title: 'x' }, params: p }),
        () => call(api.deleteItem, '', { method: 'DELETE', token: t, params: p }),
        () => call(api.completeItem, '', { token: t, params: p }),
        () => call(api.getHabits, '/habits', { token: t }),
        () => call(api.getIcalFeed, '/ical-feed', { token: t }),
        () => call(api.createIcalFeed, '/ical-feed', { method: 'POST', token: t }),
        () => call(api.revokeIcalFeed, '/ical-feed', { method: 'DELETE', token: t }),
        () => call(api.getIcalCalendar, '', { params: { file: `${'a'.repeat(43)}.ics` } }),
      ];
      for (const route of calls) await expect(route()).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'planner', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);
      expect((await owner.query('select count(*)::int as n from planner.items where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 0 });

      // The ops checker the app uses reads the same copy.
      const checker = plannerMaintenance(db);
      expect(await checker.get()).toMatchObject({ enabled: true });
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 DEPENDENCY_UNAVAILABLE with the database or configuration missing, and routes fail without writing', async () => {
    const down = createModuleDb('planner', { connectionString: 'postgresql://qm_planner:x@127.0.0.1:1/postgres' });
    try {
      // The ops checker fails open on an unreachable copy, so the route reaches the database and fails there.
      const api = plannerApi(down, NOW_MS, plannerMaintenance(down));
      await expect(call(api.getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      const { owner, rollback } = await rolledBackAdminDb(url as string);
      try {
        const a = await signIn(owner, NOW_MS, 'pln09-outage');
        await expect(call(api.createItem, '/items', { token: a.token(), body: create() })).rejects.toThrow();
        expect((await owner.query('select count(*)::int as n from planner.items where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 0 });
      } finally {
        await rollback();
      }
    } finally {
      await down.end();
    }
    const { dbFor, rollback } = await rolledBackAdminDb(url as string);
    try {
      await expect(call(plannerApi(dbFor('planner'), NOW_MS, undefined, false).getHealth, '/health')).rejects.toMatchObject({
        status: 503,
        code: 'DEPENDENCY_UNAVAILABLE',
      });
      expect((await call(plannerApi(dbFor('planner'), NOW_MS).getHealth, '/health')).status).toBe(200);
    } finally {
      await rollback();
    }
  });
});
