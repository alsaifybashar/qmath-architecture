import { readFileSync } from 'node:fs';
import { writeOutbox } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createDispatcher, sendEmailBatch } from '../../../src/notifications/dispatcher/index.js';
import { notificationsEventHandlers } from '../../../src/notifications/events/index.js';
import { createModuleDb } from '../../../src/db.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor as plannerConsumer } from '../planner/support.js';
import { consumerFor, emailJobs, emptyQueues, event, expireVisibility, id, outbox, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const START = Date.now() - 86_400_000;
const minute = (n: number) => new Date(START + n * 60_000);
const SUBJECTS = {
  requested: { sv: 'Ditt Formla-konto kommer att raderas', en: 'Your Formla account will be deleted' },
  cancelled: { sv: 'Ditt Formla-konto raderas inte', en: 'Your Formla account will not be deleted' },
};

const permutations = <T>(list: T[]): T[][] =>
  list.length < 2 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));

/** Request, cancellation, second request, its cancellation. The second request has the lower ID, as an admin's can. */
const history = (userId: string) =>
  ([['requested', 32], ['cancelled', 32], ['requested', 31], ['cancelled', 31]] as const).map(([kind, request], i) =>
    event(`user.deletion.${kind}`, { userId, erasureRequestId: id(request) }, { occurredAt: minute(i) }),
  );

async function setup(opts: Parameters<typeof consumerFor>[1] = {}) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  await emptyQueues(owner);
  const c = consumerFor(dbFor('notifications'), opts);
  const handle = async (events: object[], headers?: object) => {
    for (const e of events) await send(owner, e, headers);
    for (;;) {
      const body = (await c.consume()).body as { read: number; failed: number };
      expect(body).toMatchObject({ failed: 0, 'dead-lettered': 0 });
      if (body.read === 0) return;
    }
  };
  const mail = async () => {
    for (;;) if ((await c.sendEmail()).read === 0) return;
  };
  const kept = async (userId: string) =>
    (await owner.query('select kind from notifications.erasure_events where user_id = $1 order by event_at', [userId])).rows.map((r: { kind: string }) => r.kind);
  return { ...c, dbFor, owner, rollback, handle, mail, kept };
}

describe.skipIf(url === undefined)('erasure mails against Postgres', () => {
  it('sends only true mails in every order of two requests and their cancellations, once, and none on a replay', { timeout: 120_000 }, async () => {
    const { owner, rollback, handle, mail, sent, kept } = await setup();
    try {
      const students = [1, 2, 3, 4].flatMap((length) => permutations([0, 1, 2, 3].slice(0, length))).map((order, n) => {
        const userId = id(1000 + n);
        // A request is over when anything later was seen; the first cancellation says nothing while the second request is open.
        const mailed = order.filter((e, i) => {
          const seen = order.slice(0, i);
          return e % 2 === 0 ? !seen.some((s) => s > e) : e === 3 || !seen.includes(2) || seen.includes(3);
        });
        return { userId, order, events: history(userId), mailed };
      });
      expect(students).toHaveLength(33);
      const mails = () =>
        students.map((s) => `${s.order.join()}: ${sent.filter((m) => s.events.some((e) => e.meta.eventId === m.key)).map((m) => s.events.findIndex((e) => e.meta.eventId === m.key)).join()}`);
      const expected = students.map((s) => `${s.order.join()}: ${s.mailed.join()}`);

      for (let step = 0; step < 4; step += 1) {
        await handle(students.flatMap((s) => s.order.slice(step, step + 1).map((i) => s.events[i] as object)));
        await mail();
      }
      expect(mails()).toEqual(expected);
      expect(new Set(sent.map((m) => m.subject))).toEqual(new Set([SUBJECTS.requested.sv, SUBJECTS.cancelled.sv]));

      const all = students.flatMap((s) => s.order.map((i) => s.events[i] as object));
      await handle(all);
      // Again after the processed-event keys are gone (7 days), then as a replay into an empty table.
      await owner.query('delete from notifications.processed_events');
      await handle(all);
      await owner.query('delete from notifications.processed_events');
      await owner.query('delete from notifications.erasure_events');
      await handle(all, { 'replay-name': 'it-replay' });
      expect(await emailJobs(owner)).toEqual([]);
      expect(mails()).toEqual(expected);
      for (const s of students) expect(await kept(s.userId)).toHaveLength(s.order.length);
    } finally {
      await rollback();
    }
  });

  it('drops a waiting mail of a request when the cancellation arrives, in Swedish and English, and retries the other one', async () => {
    for (const locale of ['sv', 'en'] as const) {
      // Not 503: that would open the breaker for a minute.
      let status = 422;
      const { owner, rollback, handle, sendEmail, sent } = await setup({ status: () => status, recipient: async () => ({ email: 'student@example.invalid', locale }) });
      try {
        const [request, cancellation] = history(id(1)) as [object, object];
        await handle([request]);
        expect(await sendEmail()).toMatchObject({ failed: 1 });
        await handle([cancellation]);
        expect(await sendEmail()).toMatchObject({ failed: 1 });
        expect(await emailJobs(owner)).toHaveLength(2);
        status = 200;
        await expireVisibility(owner, 'notifications_email');
        expect(await sendEmail()).toMatchObject({ read: 2, sent: 1, skipped: 1 });
        expect(sent.map((m) => [m.subject, m.headers])).toEqual([[SUBJECTS.cancelled[locale], {}]]);
        expect(await emailJobs(owner)).toEqual([]);
      } finally {
        await rollback();
      }
    }
  });

  it('RB-03: every SQL block of the runbook, run in order and then again, for all kinds of students at once', { timeout: 60_000 }, async () => {
    let status = 422;
    const { dbFor, owner, rollback, handle, mail, sent } = await setup({ status: () => status });
    try {
      const runbook = readFileSync(new URL('../../../../../docs/operations/runbooks/rb-03-deploy-rollback.md', import.meta.url), 'utf8');
      const blocks = [...runbook.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1] as string);
      expect(blocks).toHaveLength(5);
      const [tell, replay, pending, putBack, stop] = blocks as [string, string, string, string, string];
      const rows = async (sql: string) => (await owner.query(sql)).rows as Record<string, unknown>[];
      const planner = plannerConsumer(dbFor('planner'), Date.now());
      const drainPlanner = async () => {
        while (((await planner.consume()).body as { read: number }).read > 0);
      };
      await owner.query('delete from profile.outbox; delete from planner.reminder_pauses; delete from pgmq.q_planner_events; delete from pgmq.q_planner_events_dlq');

      const student = async (n: number, length: number) => {
        const userId = id(n);
        const events = history(userId).slice(0, length);
        for (const e of events) {
          await writeOutbox({ query: async (text, values) => owner.query(text, values as unknown[]) as never }, 'profile', e);
          await owner.query('update profile.outbox set published_at = now() where event_id = $1', [e.meta.eventId]);
        }
        return { userId, events };
      };
      type Events = Awaited<ReturnType<typeof student>>['events'];
      /** The version before LRN-31 marks the event handled and keeps nothing; a request leaves an email job. */
      const before = async (events: Events) => {
        for (const e of events) {
          await owner.query('insert into notifications.processed_events (event_id) values ($1)', [e.meta.eventId]);
          if (e['detail-type'] !== 'user.deletion.requested') continue;
          const job = { key: e.meta.eventId, userId: e.data.userId, kind: null, detailType: e['detail-type'], occurredAt: e.meta.occurredAt, data: e.data };
          await owner.query(`select pgmq.send('notifications_email', $1::jsonb)`, [JSON.stringify(job)]);
        }
      };
      const deadLetter = (e: object, queue = 'notifications_events') =>
        owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [`${queue}_dlq`, JSON.stringify(e), JSON.stringify({ 'dlq-read-ct': 6 })]);

      const mailed = await student(501, 2); // The newer version handled both: the mails are out.
      status = 200;
      await handle(mailed.events);
      await mail();
      expect(sent.map((m) => m.subject)).toEqual([SUBJECTS.cancelled.sv]);
      const open = await student(502, 1); // Asked while the old version was live: the mail still waits.
      await before(open.events);
      const ignored = await student(503, 2); // Cancelled while the old version was live, which also left the pause.
      await before(ignored.events);
      await owner.query('insert into planner.reminder_pauses (user_id, erasure_request_id) values ($1, $2)', [ignored.userId, ignored.events[0]?.data.erasureRequestId]);
      for (const e of ignored.events) await owner.query('insert into planner.processed_events (event_id) values ($1)', [e.meta.eventId]);
      const deadCancellation = await student(504, 2);
      await before(deadCancellation.events.slice(0, 1));
      await deadLetter(deadCancellation.events[1] as object);
      const again = await student(505, 3); // Cancelled, then asked again; the first cancellation is a dead letter.
      await before([again.events[0], again.events[2]] as Events);
      await deadLetter(again.events[1] as object);
      const againIgnored = await student(506, 3);
      await before(againIgnored.events);
      const longAgo = await student(507, 2); // An hour before the rollback, when the faulty release had stopped the consumer.
      await owner.query(`update profile.outbox set created_at = now() - interval '3 hours' where envelope -> 'data' ->> 'userId' = $1`, [longAgo.userId]);
      await before(longAgo.events);
      const deadMail = await student(508, 2); // Its cancellation email went to the dead letters of the old sender.
      for (const [i, e] of deadMail.events.entries()) {
        await owner.query(`insert into notifications.erasure_events (user_id, erasure_request_id, kind, event_at) values ($1, $2, $3, $4)`, [
          deadMail.userId, e.data.erasureRequestId, i === 0 ? 'requested' : 'cancelled', e.meta.occurredAt,
        ]);
      }
      const job = (userId: string, detailType: string, e: Events[number]) => ({ key: `${detailType}:${userId}`, userId, kind: null, detailType, occurredAt: e.meta.occurredAt, data: e.data });
      await deadLetter(job(deadMail.userId, 'user.deletion.cancelled', deadMail.events[1] as Events[number]), 'notifications_email');
      await deadLetter({ key: 'old', userId: id(509), kind: 'reminders', detailType: 'planner.reminder.due' }, 'notifications_email');

      sent.length = 0;
      const support = await rows(tell);
      expect(support.map((r) => r['user_id']).sort()).toEqual([ignored.userId, longAgo.userId]);

      // A replay that is stopped and started again ends the same way; a second run right away adds nothing for notifications.
      await rows(replay);
      const waiting = async () => (await rows('select 1 from pgmq.q_notifications_events')).length;
      const queued = await waiting();
      await rows(replay);
      expect(await waiting()).toBe(queued);
      // 17 events of 8 students; two waited as dead letters.
      expect(await rows(stop)).toEqual([{ stopped: String(17 + 15) }]);
      await rows(replay);
      expect(await rows(`select headers from pgmq.q_notifications_events where not headers ? 'replay-name'`)).toEqual([{ headers: {} }, { headers: {} }]);
      expect((await rows(pending)).length).toBe(17);
      await handle([]);
      await mail();
      expect((await rows(pending)).length).toBe(17);
      await drainPlanner();
      expect(await rows(pending)).toEqual([]);
      expect(await rows(putBack)).toHaveLength(1);
      await mail();

      const got = () => sent.map((m) => `${m.to[0]?.slice(0, 26).toUpperCase()} ${m.subject}`).sort();
      const expected = [
        `${open.userId} ${SUBJECTS.requested.sv}`,
        `${deadCancellation.userId} ${SUBJECTS.cancelled.sv}`,
        `${again.userId} ${SUBJECTS.requested.sv}`,
        `${againIgnored.userId} ${SUBJECTS.requested.sv}`,
        `${deadMail.userId} ${SUBJECTS.cancelled.sv}`,
      ].sort();
      expect(got()).toEqual(expected);
      const paused = async () => (await rows('select user_id from planner.reminder_pauses order by 1')).map((r) => r['user_id']);
      expect(await paused()).toEqual([open.userId, again.userId, againIgnored.userId]);
      expect(await rows(`select message ->> 'detailType' as t from pgmq.q_notifications_email_dlq`)).toEqual([{ t: 'planner.reminder.due' }]);

      expect(await rows(tell)).toEqual([]);
      await rows(replay);
      await handle([]);
      await drainPlanner();
      expect(await rows(pending)).toEqual([]);
      expect(await rows(putBack)).toEqual([]);
      await mail();
      expect(got()).toEqual(expected);
      expect(await paused()).toEqual([open.userId, again.userId, againIgnored.userId]);
    } finally {
      await rollback();
    }
  });

  it('sends the mail of a request that opens in the second of the cancellation before it, and then not that cancellation', async () => {
    const { rollback, handle, mail, sent } = await setup();
    try {
      for (const [n, order] of [[1, [0, 1]], [2, [1, 0]]] as const) {
        const events = [
          event('user.deletion.cancelled', { userId: id(n), erasureRequestId: id(31) }, { occurredAt: minute(1) }),
          event('user.deletion.requested', { userId: id(n), erasureRequestId: id(32) }, { occurredAt: minute(1) }),
        ] as const;
        sent.length = 0;
        for (const i of order) {
          await handle([events[i]]);
          await mail();
        }
        expect(sent.map((m) => m.subject)).toEqual(n === 1 ? [SUBJECTS.cancelled.sv, SUBJECTS.requested.sv] : [SUBJECTS.requested.sv]);
      }
    } finally {
      await rollback();
    }
  });

  it('sends nothing and keeps nothing after user.deleted, wherever it arrives', { timeout: 60_000 }, async () => {
    const { owner, rollback, handle, mail, sent, kept } = await setup();
    try {
      for (const [n, order] of permutations([0, 1, 2, 3]).entries()) {
        const userId = id(1000 + n);
        const events = [...history(userId).slice(0, 3), event('user.deleted', { userId, erasureRequestId: id(31) }, { occurredAt: minute(5) })];
        // Nothing is sent before the erasure, so every mail still waits when it comes.
        for (const i of order) await handle([events[i] as object]);
        await mail();
        await owner.query('delete from notifications.processed_events');
        await handle(events, { 'replay-name': 'it-replay' });
        await mail();
        expect(sent, order.join()).toEqual([]);
        expect(await kept(userId), order.join()).toEqual([]);
        expect(await outbox(owner, 'gdpr.erasure.completed', userId)).toHaveLength(1);
      }
    } finally {
      await rollback();
    }
  });

  it('reaches notifications through the platform dispatcher', async () => {
    const { owner, rollback } = await setup();
    try {
      const { rows } = await owner.query(`select queue from platform.subscriptions where detail_type = 'user.deletion.cancelled' order by queue`);
      expect(rows.map((r: { queue: string }) => r.queue)).toEqual(['billing_events', 'notifications_events', 'planner_events']);
    } finally {
      await rollback();
    }
  });

  it('a cancellation waits for the request mail that is being sent, so its own mail comes after it', { timeout: 60_000 }, async () => {
    // Real transactions, cleaned up afterwards: a savepoint cannot show a race.
    const owner = new pg.Client({ connectionString: url });
    const db = createModuleDb('notifications', { connectionString: url as string });
    const userId = id(900);
    const [request, cancellation] = history(userId);
    const handlers = notificationsEventHandlers({ notify: createDispatcher(), writeExportPart: async () => undefined });
    const run = (e: typeof request) =>
      db.run({ kind: 'system' }, (tx) =>
        (handlers[e?.['detail-type'] as 'user.deletion.requested'] as (e: unknown, c: unknown) => Promise<void>)(
          { ...e, detailType: e?.['detail-type'] }, { tx, replayName: null, sideEffects: true },
        ),
      );
    const clean = async () => {
      await owner.query('delete from notifications.erasure_events where user_id = $1', [userId]);
      await owner.query(`delete from pgmq.q_notifications_email where message ->> 'userId' = $1`, [userId]);
    };
    const log: string[] = [];
    let cancelling: Promise<unknown> = Promise.resolve();
    const deps = {
      db, appBaseUrl: 'https://app.qmath.test', unsubscribeSecret: () => ({ current: '' }),
      recipient: async (u: string) => (u === userId ? { email: 'student@example.invalid', locale: 'en' as const } : Promise.reject(new Error('not ours'))),
      send: async (m: { subject: string }) => {
        if (m.subject === SUBJECTS.requested.en) {
          cancelling = run(cancellation).then(() => log.push('cancellation handled'));
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        log.push(m.subject);
      },
    };
    await owner.connect();
    try {
      await clean();
      await run(request);
      await sendEmailBatch(deps);
      await cancelling;
      await sendEmailBatch(deps);
      expect(log).toEqual([SUBJECTS.requested.en, 'cancellation handled', SUBJECTS.cancelled.en]);
    } finally {
      await cancelling.catch(() => undefined);
      await clean();
      await owner.end();
      await db.end();
    }
  });
});
