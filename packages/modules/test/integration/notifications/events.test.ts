import { eventFixtures } from '@qmath/contracts/events';
import { writeOutbox, type Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor, emailJobs, emptyQueues, ensureMigrations, event, expireVisibility, id, inboxOf, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const B = id(2);
const C = id(3);
const done = { ignored: 0, 'dead-lettered': 0, failed: 0 };

describe.skipIf(url === undefined)('notifications consumer, dispatcher and email sender against Postgres', () => {
  it('welcomes a new user, notifies gamification in-app only and payment.failed by email, gated by preferences', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'));
      // B switched billing email off; A has no row, so the defaults (billing on) apply.
      await owner.query('insert into notifications.preferences (user_id, billing) values ($1, false)', [B]);
      for (const e of [
        event('user.created', { userId: A }),
        event('achievement.unlocked', { userId: A }),
        event('city.level.changed', { userId: A }),
        event('payment.failed', { userId: A }),
        event('payment.failed', { userId: B }),
        event('ai.spend.threshold.crossed', {}),
      ]) await send(owner, e);

      expect((await consume()).body).toEqual({ read: 6, handled: 6, duplicate: 0, tombstoned: 0, ...done });
      expect(await inboxOf(owner, A)).toEqual([
        { kind: 'achievements', dedupe_key: expect.any(String) },
        { kind: 'achievements', dedupe_key: expect.any(String) },
        { kind: 'billing', dedupe_key: expect.any(String) },
        { kind: 'product', dedupe_key: expect.any(String) },
      ]);
      // The inbox row is written whatever the email switch says: preferences gate only delivery outside it.
      expect((await inboxOf(owner, B)).map((r) => r.kind)).toEqual(['billing']);
      expect((await emailJobs(owner)).sort()).toEqual(['ai.spend.threshold.crossed:ops', `payment.failed:${A}`, `payment.failed:${B}`, `user.created:${A}`]);

      expect(await sendEmail()).toMatchObject({ read: 4, sent: 3, skipped: 1, failed: 0 });
      const to = (s: { to: string[] }) => s.to[0];
      expect(sent.map(to).sort()).toEqual([`${A.toLowerCase()}@example.invalid`, `${A.toLowerCase()}@example.invalid`, 'ops@qmath.test'].sort());
      const welcome = sent.find((s) => s.subject === 'Välkommen till Formla');
      expect(welcome?.headers['List-Unsubscribe']).toBeUndefined();
      const payment = sent.find((s) => s.subject === 'Din betalning misslyckades');
      expect(payment?.headers['List-Unsubscribe']).toMatch(/^<https:\/\/app\.qmath\.test\/api\/notifications\/v1\/unsubscribe\?token=/);
      expect(await emailJobs(owner)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('notifies once per exam attempt (ADR-0045): a provisional result reaches no queue, and a correcting final adds nothing', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'));
      const tx: Sql = { query: async (text, values) => owner.query(text, values as unknown[]) as never };
      const attempt = eventFixtures['exam.graded'].data.attemptId;
      const graded = [
        event('exam.graded', { userId: A, final: false, score: 10 }, { eventId: id(50) }),
        event('exam.graded', { userId: A, final: true, score: 15 }, { eventId: id(51) }),
        event('exam.graded', { userId: A, final: true, score: 17 }, { eventId: id(52) }),
      ];
      // Through exams' outbox and the platform dispatcher, so the subscription's `final = true` filter is what is tested.
      // dispatch_outbox takes a bounded share per module; older pending rows on a shared local stack must not crowd these out.
      await owner.query('update exams.outbox set published_at = now() where published_at is null');
      for (const e of graded) await writeOutbox(tx, 'exams', e);
      await owner.query('select platform.dispatch_outbox()');
      const { rows } = await owner.query<{ id: string }>(`select message -> 'meta' ->> 'eventId' as id from pgmq.q_notifications_events order by msg_id`);
      expect(rows.map((r) => r.id).filter((e) => e.startsWith('01JTESTNTF08'))).toEqual([id(51), id(52)]);
      await owner.query(`delete from pgmq.q_notifications_events where message -> 'meta' ->> 'eventId' not like '01JTESTNTF08%'`);

      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(await inboxOf(owner, A)).toEqual([{ kind: 'examResults', dedupe_key: `exam.graded:${attempt}` }]);
      expect(await sendEmail()).toMatchObject({ read: 1, sent: 1 });
      expect(sent[0]?.key).toBe(`exam.graded:${attempt}`);
    } finally {
      await rollback();
    }
  });

  it('is idempotent on meta.eventId, drops tombstoned users, and on replay-name sends nothing but still applies consent', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'));
      await owner.query('insert into notifications.tombstones (user_id) values ($1)', [C]);
      const once = event('payment.failed', { userId: A }, { eventId: id(60) });
      const consent = (granted: boolean, at: string, n: number) =>
        event('user.consent.changed', { userId: B, marketingEmail: granted }, { eventId: id(n), occurredAt: new Date(at) });
      await send(owner, once);
      await send(owner, once);
      await send(owner, event('payment.failed', { userId: C }));
      const replay = { 'replay-name': 'it-ntf08' };
      await send(owner, event('payment.failed', { userId: B }), replay);
      await send(owner, event('user.created', { userId: B }), replay);
      await send(owner, consent(false, '2026-12-10T10:00:00Z', 61), replay);
      // A late grant from before the withdrawal changes nothing.
      await send(owner, consent(true, '2026-12-09T10:00:00Z', 62));

      expect((await consume()).body).toEqual({ read: 7, handled: 5, duplicate: 1, tombstoned: 1, ...done });
      expect(await inboxOf(owner, A)).toHaveLength(1);
      expect(await inboxOf(owner, B)).toEqual([]);
      expect(await inboxOf(owner, C)).toEqual([]);
      expect(await emailJobs(owner)).toEqual([`payment.failed:${A}`]);
      const { rows } = await owner.query(`select marketing_consent, marketing_consent_at = '2026-12-10T10:00:00Z' as newest from notifications.preferences where user_id = $1`, [B]);
      expect(rows).toEqual([{ marketing_consent: false, newest: true }]);

      // A job queued before the student was erased is dropped at send time.
      await owner.query('insert into notifications.tombstones (user_id) values ($1)', [A]);
      expect(await sendEmail()).toMatchObject({ read: 1, skipped: 1, sent: 0 });
      expect(sent).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('strips unknown fields, dead-letters a contract-breaking event at once and an unknown detail-type after 5 reads, without blocking the rest', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const { consume } = consumerFor(dbFor('notifications'));
      const extra = event('payment.failed', { userId: A });
      await send(owner, { ...extra, data: { ...extra.data, email: 'a@example.invalid' } });
      await send(owner, event('payment.failed', { userId: C, attemptCount: 'twice' as never }));
      await send(owner, { ...event('payment.failed', { userId: A }), 'detail-type': 'payment.retried' });
      await send(owner, event('payment.failed', { userId: B }));

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toMatchObject({ read: 4, handled: 2, 'dead-lettered': 1, failed: 1 });
      expect(await inboxOf(owner, B)).toHaveLength(1);
      // A tolerant reader: the unknown field never reaches the email job.
      expect((await owner.query(`select 1 from pgmq.q_notifications_email where message::text like '%example.invalid%'`)).rows).toEqual([]);
      for (let read = 2; read <= 5; read++) {
        await expireVisibility(owner, 'notifications_events');
        expect((await consume()).body).toMatchObject({ read: 1, failed: 1 });
      }
      await expireVisibility(owner, 'notifications_events');
      expect((await consume()).body).toMatchObject({ read: 0 });
      const { rows } = await owner.query<{ type: string; headers: Record<string, unknown> }>(
        `select message ->> 'detail-type' as type, headers from pgmq.q_notifications_events_dlq order by msg_id`,
      );
      expect(rows).toEqual([
        { type: 'payment.failed', headers: { 'dlq-reason': expect.any(String) } },
        { type: 'payment.retried', headers: { 'dlq-read-ct': 6 } },
      ]);
      expect(await inboxOf(owner, A)).toHaveLength(1);
      expect(await inboxOf(owner, C)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('keeps the inbox working while email is down: the breaker opens, jobs wait and are sent once the provider is back', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      let status = 503;
      const calls: number[] = [];
      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'), { status: () => (calls.push(status), status) });
      for (const uid of [A, B, C]) await send(owner, event('payment.failed', { userId: uid }));

      expect((await consume()).body).toMatchObject({ read: 3, handled: 3, failed: 0 });
      // One Resend call per batch: after the first unavailable error the rest of the batch skips the provider. The second
      // batch's call opens the breaker (threshold 2), so the third never reaches Resend.
      expect(await sendEmail()).toMatchObject({ read: 3, failed: 3, sent: 0 });
      await expireVisibility(owner, 'notifications_email');
      expect(await sendEmail()).toMatchObject({ failed: 3, sent: 0 });
      await expireVisibility(owner, 'notifications_email');
      expect(await sendEmail()).toMatchObject({ failed: 3, sent: 0 });
      expect(calls).toHaveLength(2);
      for (const uid of [A, B, C]) expect(await inboxOf(owner, uid)).toHaveLength(1);
      expect(await emailJobs(owner)).toHaveLength(3);

      // A new sender (breaker closed) once Resend answers again delivers every job, each with its event-derived key.
      status = 200;
      const recovered = consumerFor(dbFor('notifications'));
      await expireVisibility(owner, 'notifications_email');
      expect(await recovered.sendEmail()).toMatchObject({ read: 3, sent: 3 });
      expect(new Set(recovered.sent.map((s) => s.key)).size).toBe(3);
      expect(sent).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('moves an email job whose recipient lookup keeps failing to notifications_email_dlq after 5 reads, and an invalid job at once', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const { consume, sendEmail } = consumerFor(dbFor('notifications'), { recipient: () => Promise.reject(new Error('profile down')) });
      await send(owner, event('payment.failed', { userId: A }));
      await consume();
      await owner.query(`select pgmq.send('notifications_email', '{"key": "k", "detailType": "user.renamed"}'::jsonb)`);

      expect(await sendEmail()).toMatchObject({ read: 2, failed: 1, 'dead-lettered': 1 });
      for (let read = 2; read <= 5; read++) {
        await expireVisibility(owner, 'notifications_email');
        expect(await sendEmail()).toMatchObject({ read: 1, failed: 1 });
      }
      await expireVisibility(owner, 'notifications_email');
      expect(await sendEmail()).toMatchObject({ read: 0 });
      const { rows } = await owner.query(`select message ->> 'userId' as uid, headers from pgmq.q_notifications_email_dlq order by msg_id`);
      expect(rows).toEqual([
        { uid: null, headers: { 'dlq-reason': 'invalid-job' } },
        { uid: A, headers: { 'dlq-read-ct': 6 } },
      ]);
      expect(await inboxOf(owner, A)).toHaveLength(1);
    } finally {
      await rollback();
    }
  });
});
