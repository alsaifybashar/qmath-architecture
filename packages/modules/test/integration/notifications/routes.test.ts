import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { unsubscribeToken } from '../../../src/notifications/dispatcher/index.js';
import { route } from '@qmath/server/next';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { BASE, SECRET, call, contractErrors, ensureMigrations, id, notificationsApi, tokenFor, unsubscribeRoute } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const B = id(2);
const PREFS = { reminders: false, digest: true, achievements: true, examResults: true, billing: false, product: true };

/** Inbox rows for `uid` with ULIDs `id(n)`, newest = highest n. */
const seedInbox = (owner: { query: (t: string, v: unknown[]) => Promise<unknown> }, uid: string, ns: number[]) =>
  owner.query(
    `insert into notifications.inbox (notification_id, user_id, kind, title, body, link)
     select n, $1, 'billing', '{"en": "T", "sv": "T"}', '{"en": "B", "sv": "B"}', '/billing' from unnest($2::text[]) n`,
    [uid, ns.map(id)],
  );

describe.skipIf(url === undefined)('notifications student routes against Postgres', () => {
  it('lists the inbox newest first by cursor, counts and marks reads as contract shapes, and hides it from another student', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      const db = dbFor('notifications');
      const api = notificationsApi(db);
      const [a, b] = [tokenFor(A), tokenFor(B)];
      await seedInbox(owner, A, [10, 11, 12]);
      await seedInbox(owner, B, [20]);
      await owner.query(
        `insert into notifications.inbox (notification_id, user_id, kind, title, body, created_at, expires_at)
         values ($1, $2, 'digest', '{"en": "x", "sv": "x"}', '{"en": "x", "sv": "x"}', now() - interval '91 days', now() - interval '1 day')`,
        [id(13), A],
      );

      const page1 = await call(api.listInbox, '/inbox?limit=2', { token: a });
      expect(page1.headers).toMatchObject({ 'cache-control': 'private, no-store' });
      expect(contractErrors('InboxPage', page1.body)).toEqual([]);
      const { items, nextCursor } = page1.body as { items: { notificationId: string; read: boolean }[]; nextCursor: string };
      expect(items.map((n) => n.notificationId)).toEqual([id(12), id(11)]);
      const page2 = await call(api.listInbox, `/inbox?limit=2&cursor=${nextCursor}`, { token: a });
      expect(page2.body).toMatchObject({ items: [{ notificationId: id(10) }], nextCursor: null });
      await expect(call(api.listInbox, '/inbox?limit=51', { token: a })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });

      const count = await call(api.getUnreadCount, '/inbox/unread-count', { token: a });
      expect(contractErrors('UnreadCount', count.body)).toEqual([]);
      expect(count.body).toEqual({ unread: 3 });

      const read = (n: string, token: string) => call(api.markRead, `/inbox/${n}/read`, { token, body: {}, params: { notificationId: n } });
      expect((await read(id(11), a)).status).toBe(204);
      expect((await read(id(11), a)).status).toBe(204);
      expect((await call(api.getUnreadCount, '/inbox/unread-count', { token: a })).body).toEqual({ unread: 2 });
      // Another student's notification, an expired one and a malformed ID are all 404.
      for (const n of [id(20), id(13), 'not-a-ulid']) await expect(read(n, a)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });

      expect((await call(api.markAllRead, '/inbox/read-all', { token: a, body: {} })).status).toBe(204);
      expect((await call(api.getUnreadCount, '/inbox/unread-count', { token: a })).body).toEqual({ unread: 0 });
      expect((await call(api.getUnreadCount, '/inbox/unread-count', { token: b })).body).toEqual({ unread: 1 });
      expect((await call(api.listInbox, '/inbox', { token: b })).body).toMatchObject({ items: [{ notificationId: id(20) }] });

      // RLS: B sees none of A's rows and cannot mark them read even without the WHERE clause.
      const asB = { kind: 'student', claims: { 'qm:uid': B } } as const;
      expect((await db.run(asB, (tx) => tx.query('select 1 from notifications.inbox where user_id = $1', [A]))).rows).toEqual([]);
      expect((await db.run(asB, (tx) => tx.query('update notifications.inbox set read_at = null where user_id = $1 returning 1', [A]))).rows).toEqual([]);
      await expect(db.run(asB, (tx) => tx.query('select 1 from notifications.suppressions'))).resolves.toMatchObject({ rows: [] });
      // A student may not change anything but read_at, even on their own row.
      await expect(
        db.run({ kind: 'student', claims: { 'qm:uid': A } }, (tx) => tx.query(`update notifications.inbox set kind = 'product' where notification_id = $1`, [id(10)])),
      ).rejects.toThrow(/may not change/);

      await expect(call(api.listInbox, '/inbox')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    } finally {
      await rollback();
    }
  });

  it('reads default preferences, saves them with an Idempotency-Key replay, rejects a reused key and a bad body, and never grants marketing consent', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      const db = dbFor('notifications');
      const api = notificationsApi(db);
      const a = tokenFor(A);
      const defaults = await call(api.getPreferences, '/preferences', { token: a });
      expect(contractErrors('Preferences', defaults.body)).toEqual([]);
      expect(defaults.body).toEqual({ reminders: true, digest: true, achievements: true, examResults: true, billing: true, product: false });

      const put = (body: unknown, key?: string) => call(api.putPreferences, '/preferences', { method: 'PUT', token: a, body, ...(key === undefined ? {} : { key }) });
      const saved = await put(PREFS, id(100));
      expect(saved).toMatchObject({ status: 200, body: PREFS });
      expect(await put(PREFS, id(100))).toEqual(saved);
      await expect(put({ ...PREFS, billing: true }, id(100))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
      expect((await call(api.getPreferences, '/preferences', { token: a })).body).toEqual(PREFS);
      expect((await call(api.getPreferences, '/preferences', { token: tokenFor(B) })).body).toEqual(defaults.body);

      for (const bad of [{ ...PREFS, marketingConsent: true }, { ...PREFS, billing: 'no' }, { reminders: true }]) {
        await expect(put(bad)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      }
      const { rows } = await owner.query('select product, marketing_consent from notifications.preferences where user_id = $1', [A]);
      expect(rows).toEqual([{ product: true, marketing_consent: false }]);
      await expect(
        db.run({ kind: 'student', claims: { 'qm:uid': A } }, (tx) => tx.query('update notifications.preferences set marketing_consent = true where user_id = $1', [A])),
      ).rejects.toThrow(/may not change/);
      await expect(
        db.run({ kind: 'student', claims: { 'qm:uid': A } }, (tx) => tx.query('insert into notifications.preferences (user_id) values ($1)', [B])),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await rollback();
    }
  });

  it('unsubscribes one kind by signed token (query or body), answers 401 for a forged one and recreates nothing for an erased student', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      const unsubscribe = unsubscribeRoute(dbFor('notifications'));
      const post = (query: string, body?: string, type = 'application/x-www-form-urlencoded') =>
        unsubscribe(new Request(`${BASE}/unsubscribe${query}`, { method: 'POST', headers: { 'content-type': type }, ...(body === undefined ? {} : { body }) }));
      const prefs = async (uid: string) =>
        (await owner.query('select reminders, billing from notifications.preferences where user_id = $1', [uid])).rows;

      expect((await post(`?token=${unsubscribeToken(SECRET, A, 'billing')}`, 'List-Unsubscribe=One-Click')).status).toBe(204);
      expect(await prefs(A)).toEqual([{ reminders: true, billing: false }]);
      expect((await post('', JSON.stringify({ token: unsubscribeToken(SECRET, A, 'reminders') }), 'application/json')).status).toBe(204);
      expect(await prefs(A)).toEqual([{ reminders: false, billing: false }]);

      await expect(post(`?token=${unsubscribeToken('x'.repeat(40), A, 'billing')}`)).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      await expect(post(`?token=${A}.marketing.${'a'.repeat(43)}`)).rejects.toMatchObject({ status: 401 });

      await owner.query('insert into notifications.tombstones (user_id) values ($1)', [B]);
      expect((await post(`?token=${unsubscribeToken(SECRET, B, 'billing')}`)).status).toBe(204);
      expect(await prefs(B)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('keeps health up in maintenance while student routes and unsubscribe return 503 MAINTENANCE, and reports missing config or a database outage', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    const down = createModuleDb('notifications', { connectionString: 'postgresql://qm:qm@127.0.0.1:1/postgres' });
    try {
      await ensureMigrations(owner);
      const db = dbFor('notifications');
      const api = notificationsApi(db);
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'notifications', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);

      await owner.query(
        `insert into notifications.maintenance_state (module, enabled, version, event_time) values ('notifications', true, 'it', now())
         on conflict (module) do update set enabled = true`,
      );
      expect((await call(api.getHealth, '/health')).status).toBe(200);
      const a = tokenFor(A);
      for (const [h, path] of [[api.listInbox, '/inbox'], [api.getUnreadCount, '/inbox/unread-count'], [api.getPreferences, '/preferences']] as const) {
        await expect(call(h, path, { token: a })).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      }
      await expect(unsubscribeRoute(db)(new Request(`${BASE}/unsubscribe`, { method: 'POST' }))).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });

      // Through route(): the thrown problem becomes RFC 9457 problem+json with the correlation ID.
      const response = await route((request, ctx) => api.getUnreadCount(request, ctx, undefined))(
        new Request(`${BASE}/inbox/unread-count`, { headers: { authorization: `Bearer ${a}` } }),
      );
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
      const problem = (await response.json()) as { code: string; correlationId: string };
      expect(problem).toMatchObject({ code: 'MAINTENANCE', extra: { module: 'notifications' } });
      expect(response.headers.get('retry-after')).not.toBeNull();
      expect(problem.correlationId).toBe(response.headers.get('x-correlation-id'));

      await expect(call(notificationsApi(db, false).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(call(notificationsApi(down).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    } finally {
      await down.end();
      await rollback();
    }
  });
});
