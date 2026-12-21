import { createHmac } from 'node:crypto';
import { MaintenanceChecker } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { maintenanceSource } from '../../../src/maintenance.js';
import { addressHash } from '../../../src/notifications/dispatcher/index.js';
import { createResendWebhook, processFeedbackBatch } from '../../../src/notifications/email-feedback/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { ensureMigrations } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const KEY = Buffer.from('synthetic-resend-webhook-key-for-tests');

describe.skipIf(url === undefined)('Resend webhook against Postgres', () => {
  it('lands a bounce on the suppression list exactly once, however often the provider delivers it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      const db = dbFor('notifications');
      const webhook = createResendWebhook({
        db,
        maintenance: new MaintenanceChecker({ module: 'notifications', load: maintenanceSource(db, 'notifications'), ttlMs: 0 }),
        secret: () => `whsec_${KEY.toString('base64')}`,
      });
      const address = `bounce-${Date.now()}@example.test`;
      const body = JSON.stringify({ type: 'email.bounced', data: { to: [address], bounce: { type: 'Permanent' } } });
      const post = (svixId: string) => {
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = createHmac('sha256', KEY).update(`${svixId}.${ts}.${body}`).digest('base64');
        return new Request('https://qmath.test/api/notifications/v1/webhooks/resend', {
          method: 'POST',
          body,
          headers: { 'svix-id': svixId, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` },
        });
      };
      const svixId = `msg_it${Date.now()}`;
      expect((await webhook(post(svixId))).status).toBe(200);
      expect((await webhook(post(svixId))).status).toBe(200);
      const queued = await owner.query(`select 1 from pgmq.q_notifications_feedback where message ->> 'resendEventId' = $1`, [svixId]);
      expect(queued.rows).toHaveLength(1);

      // A second provider event for the same address still suppresses it once.
      expect((await webhook(post(`${svixId}b`))).status).toBe(200);
      for (let i = 0; i < 5 && (await processFeedbackBatch({ db })).read > 0; i++);
      const { rows } = await owner.query('select reason from notifications.suppressions where address_sha256 = $1', [addressHash(address)]);
      expect(rows).toEqual([{ reason: 'bounce' }]);
    } finally {
      await rollback();
    }
  }, 60_000);
});
