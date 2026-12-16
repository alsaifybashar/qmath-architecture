import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { addressHash } from '../../../src/notifications/dispatcher/index.js';
import { call, consumerFor, emailJobs, emptyQueues, ensureMigrations, event, id, inboxOf, notificationsApi, outbox, send, tokenFor } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const B = id(2);
const EXPORT = 'exp_01JTESTNTF08'; // shape of the fixture's exportRequestId
const ERASURE = 'ers_01JTESTNTF08';

describe.skipIf(url === undefined)('notifications GDPR participant and retention against Postgres', () => {
  it('exports a student’s inbox and preferences, then erases them, their idempotency keys and email jobs once, keeping the suppression hash', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const db = dbFor('notifications');
      const { consume, written } = consumerFor(db);
      await call(notificationsApi(db).putPreferences, '/preferences', {
        method: 'PUT', token: tokenFor(A), key: id(100), body: { reminders: true, digest: true, achievements: true, examResults: true, billing: true, product: false },
      });
      for (const uid of [A, B]) await send(owner, event('payment.failed', { userId: uid }));
      await owner.query(`insert into notifications.suppressions (suppression_id, address_sha256, reason) values ($1, $2, 'bounce')`, [id(90), addressHash('a@example.invalid')]);
      expect((await consume()).body).toMatchObject({ handled: 2 });

      await send(owner, event('user.export.requested', { userId: A, exportRequestId: EXPORT }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect(written.map((w) => w.key)).toEqual([`staging/${EXPORT}/notifications.json`]);
      const part = JSON.parse(written[0]?.body ?? '{}') as { module: string; inbox: unknown[]; preferences: { billing: boolean } };
      expect(part).toMatchObject({ module: 'notifications', inbox: [{ kind: 'billing' }], preferences: { billing: true } });
      expect(await outbox(owner, 'gdpr.export.part.ready', EXPORT, 'exportRequestId')).toEqual([
        { exportRequestId: EXPORT, module: 'notifications', s3Key: `staging/${EXPORT}/notifications.json`, bytes: Buffer.byteLength(written[0]?.body ?? '') },
      ]);

      const deleted = event('user.deleted', { userId: A, erasureRequestId: ERASURE });
      await send(owner, deleted);
      await send(owner, deleted);
      await send(owner, event('payment.failed', { userId: A }));
      expect((await consume()).body).toMatchObject({ read: 3, handled: 1, duplicate: 1, tombstoned: 1 });
      expect(await outbox(owner, 'gdpr.erasure.completed', A)).toEqual([
        { erasureRequestId: ERASURE, userId: A, module: 'notifications', deletedCounts: { inbox: 1, preferences: 1, idempotency_keys: 1, email_jobs: 1, outbox: 0 } },
      ]);
      expect(await inboxOf(owner, A)).toEqual([]);
      expect((await owner.query('select 1 from notifications.preferences where user_id = $1', [A])).rows).toEqual([]);
      expect((await owner.query('select 1 from notifications.tombstones where user_id = $1', [A])).rows).toHaveLength(1);
      expect(await emailJobs(owner)).toEqual([`payment.failed:${B}`]);
      expect(await inboxOf(owner, B)).toHaveLength(1);
      expect((await owner.query('select reason from notifications.suppressions where suppression_id = $1', [id(90)])).rows).toEqual([{ reason: 'bounce' }]);
    } finally {
      await rollback();
    }
  });

  it('purges expired inbox rows and any rows left for a tombstoned student, and takes the maintenance flag from config.deployed', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const insert = (n: number, uid: string, age: string) =>
        owner.query(
          `insert into notifications.inbox (notification_id, user_id, kind, title, body, created_at, expires_at)
           values ($1, $2, 'digest', '{"en": "x", "sv": "x"}', '{"en": "x", "sv": "x"}', now() - $3::interval, now() - $3::interval + interval '90 days')`,
          [id(n), uid, age],
        );
      await insert(10, A, '91 days');
      await insert(11, A, '89 days');
      await insert(12, B, '1 day');
      await owner.query('insert into notifications.preferences (user_id) values ($1)', [B]);
      await owner.query('insert into notifications.tombstones (user_id) values ($1)', [B]);
      await owner.query('select notifications.purge_retention()');
      expect((await owner.query<{ id: string }>('select notification_id as id from notifications.inbox where user_id = any ($1)', [[A, B]])).rows).toEqual([{ id: id(11) }]);
      expect((await owner.query('select 1 from notifications.preferences where user_id = $1', [B])).rows).toEqual([]);
      await expect(dbFor('notifications').run({ kind: 'system' }, (tx) => tx.query('select notifications.purge_retention()'))).rejects.toThrow(/permission denied/);

      const { consume } = consumerFor(dbFor('notifications'));
      const deploy = (modules: 'notifications'[], at: string) => event('config.deployed', { modulesInMaintenance: modules }, { occurredAt: new Date(at) });
      await send(owner, deploy(['notifications'], '2026-12-16T10:00:00Z'));
      await send(owner, deploy([], '2026-12-16T09:00:00Z'));
      expect((await consume()).body).toMatchObject({ handled: 2 });
      const api = notificationsApi(dbFor('notifications'));
      await expect(call(api.listInbox, '/inbox', { token: tokenFor(A) })).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      expect((await call(api.getHealth, '/health')).status).toBe(200);
    } finally {
      await rollback();
    }
  });
});
