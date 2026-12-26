import { readFileSync } from 'node:fs';
import { assertPublishable, writeOutbox } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { maintenanceSource } from '../../../src/maintenance.js';
import { plannerEventHandlers } from '../../../src/planner/events/handlers.js';
import { stockholmDate } from '../../../src/planner/domain/planner.js';
import { runStreakAtRisk } from '../../../src/planner/habits/index.js';
import { reportPlannerQueueMetrics } from '../../../src/planner/ops/index.js';
import { runDailyDigest, runReminders } from '../../../src/planner/reminders/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor, emptyQueue, event, id, outbox, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const DAY = 86_400_000;
const [A, B] = [id(101), id(102)];

async function rows(owner: pg.Client, sql: string, values: unknown[] = []) {
  return (await owner.query(sql, values)).rows;
}

/** An open item of `userId` with one unfired reminder due `dueInMs` from NOW_MS. */
async function itemWithReminder(owner: pg.Client, userId: string, itemId: string, reminderId: string, dueInMs = -60_000) {
  await owner.query(`insert into planner.items (item_id, user_id, tenant_id, type, title, due_at) values ($1, $2, 'b2c', 'deadline', 'Inlämning', $3)`, [
    itemId,
    userId,
    new Date(NOW_MS + dueInMs + 3_600_000),
  ]);
  await owner.query(
    `insert into planner.reminders (reminder_id, item_id, user_id, tenant_id, offset_min, channels, due_at) values ($1, $2, $3, 'b2c', 60, '{inapp}', $4)`,
    [reminderId, itemId, userId, new Date(NOW_MS + dueInMs)],
  );
}

/** The time of the n-th step of an erasure history. */
const minute = (n: number) => ({ occurredAt: new Date(NOW_MS - DAY + n * 60_000) });

const permutations = <T>(list: T[]): T[][] =>
  list.length < 2 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));

/** Request, cancellation, second request, its cancellation. An admin's request can open last and still have the lower ID. */
const erasureHistory = (userId: string, idsInOrder: boolean) => {
  const [first, second] = idsInOrder ? [id(123), id(124)] : [id(124), id(123)];
  return [
    event('user.deletion.requested', { userId, erasureRequestId: first }, minute(1)),
    event('user.deletion.cancelled', { userId, erasureRequestId: first }, minute(2)),
    event('user.deletion.requested', { userId, erasureRequestId: second }, minute(3)),
    event('user.deletion.cancelled', { userId, erasureRequestId: second }, minute(4)),
  ];
};

describe.skipIf(url === undefined)('planner consumer against Postgres', () => {
  it('records habit days once per eventId, emits study.streak.updated on a change only, and drops tombstoned users', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      // The live streak is counted from the real clock, so the clock stands still at noon, away from midnight and clock changes.
      const now = Date.UTC(2026, 11, 16, 12);
      vi.setSystemTime(now);
      const { consume } = consumerFor(dbFor('planner'), now);
      await emptyQueue(owner);
      await owner.query('insert into planner.tombstones (user_id) values ($1)', [B]);
      const at = (daysAgo: number) => new Date(now - daysAgo * DAY);
      const lesson = event('lesson.completed', { userId: A, completedAt: at(2).toISOString() }, { eventId: id(111) });
      // A batch is read in no fixed order and each study day changes the streak, so every day is a batch of its own.
      const none = { duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
      for (const e of [lesson, lesson, event('lesson.completed', { userId: B, completedAt: at(0).toISOString() })]) await send(owner, e);
      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ ...none, read: 3, handled: 1, duplicate: 1, tombstoned: 1 });
      for (const e of [event('exercise.attempted', { userId: A }, { occurredAt: at(1) }), event('user.updated', { userId: A })]) await send(owner, e);
      expect((await consume()).body).toEqual({ ...none, read: 2, handled: 2 });
      for (const e of [
        event('exam.graded', { userId: A }, { occurredAt: at(0) }),
        event('exam.graded', { userId: A }, { occurredAt: at(0) }),
        event('profile.mastery.updated', { userId: A }),
      ]) await send(owner, e);
      expect((await consume()).body).toEqual({ ...none, read: 3, handled: 3 });

      const days = [2, 1, 0].map((n) => stockholmDate(now - n * DAY));
      expect(await rows(owner, `select to_char(day, 'YYYY-MM-DD') as d from planner.habit_days where user_id = $1 order by day`, [A])).toEqual(
        days.map((d) => ({ d })),
      );
      expect(await rows(owner, `select current_days, longest_days, to_char(last_active_day, 'YYYY-MM-DD') as l from planner.streaks where user_id = $1`, [A])).toEqual([
        { current_days: 3, longest_days: 3, l: days[2] },
      ]);
      // Events of one millisecond have no fixed order in the outbox; longestDays grows with each.
      const streaks = (await outbox(owner, 'study.streak.updated', A)).sort(
        (a, b) => (a.data as { longestDays: number }).longestDays - (b.data as { longestDays: number }).longestDays,
      );
      // currentDays is the live streak: a run that ended two days ago reports 0.
      expect(streaks.map((e) => e.data)).toEqual([0, 2, 3].map((n, i) => ({ userId: A, currentDays: n, longestDays: i + 1, date: days[i] })));
      expect(streaks[0]?.meta).toMatchObject({ causationId: lesson.meta.eventId, correlationId: lesson.meta.correlationId, producer: 'planner' });
      expect(await rows(owner, 'select count(*)::int as n from planner.habit_days where user_id = $1', [B])).toEqual([{ n: 0 }]);
      expect(await outbox(owner, 'study.streak.updated', B)).toEqual([]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_planner_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      vi.useRealTimers();
      await rollback();
    }
  });

  it('pauses reminders for an erasure request; only the cancellation of that request resumes them', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await itemWithReminder(owner, A, id(121), id(122));
      const [older, newer] = [id(123), id(124)];
      await send(owner, event('user.deletion.requested', { userId: A, erasureRequestId: older }, minute(1)));
      await send(owner, event('user.deletion.requested', { userId: A, erasureRequestId: newer }, minute(3)));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });
      await runReminders(db, NOW_MS);
      expect(await outbox(owner, 'planner.reminder.due', A)).toEqual([]);

      await send(owner, event('user.deletion.cancelled', { userId: A, erasureRequestId: older }, minute(2)));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      await runReminders(db, NOW_MS);
      expect(await outbox(owner, 'planner.reminder.due', A)).toEqual([]);

      await send(owner, event('user.deletion.cancelled', { userId: A, erasureRequestId: newer }, minute(4)));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      await runReminders(db, NOW_MS);
      const due = await outbox(owner, 'planner.reminder.due', A);
      expect(due.map((e) => e.data)).toEqual([
        expect.objectContaining({ userId: A, itemId: id(121), reminderId: id(122), kind: 'item', itemType: 'deadline', title: 'Inlämning', channels: ['inapp'] }),
      ]);
      // Marked fired with the event: a second run sends nothing.
      await runReminders(db, NOW_MS);
      expect(await outbox(owner, 'planner.reminder.due', A)).toHaveLength(1);
    } finally {
      await rollback();
    }
  });

  it('follows the newest erasure event in every order of two requests and their cancellations, with duplicates and a replay', { timeout: 60_000 }, async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      const drain = async () => {
        for (;;) {
          const { body } = await consume();
          expect(body).toMatchObject({ failed: 0, 'dead-lettered': 0 });
          if ((body as { read: number }).read === 0) return;
        }
      };
      // Every order of the first 1, 2, 3 and 4 events, one student each. The last event of the history is the truth.
      let n = 1000;
      const students = [true, false].flatMap((idsInOrder) =>
        [1, 2, 3, 4].flatMap((length) =>
          permutations([0, 1, 2, 3].slice(0, length)).map((order) => {
            const userId = id(n++);
            const history = erasureHistory(userId, idsInOrder);
            return { userId, name: `${order.join()} ${idsInOrder}`, paused: length % 2 === 1, events: order.map((i) => history[i] as object) };
          }),
        ),
      );
      expect(students).toHaveLength(66);
      for (const [i, s] of students.entries()) await itemWithReminder(owner, s.userId, id(2000 + i), id(3000 + i));
      const paused = async () => {
        const open = await rows(owner, 'select user_id from planner.reminder_pauses');
        return students.filter((s) => open.some((r) => r.user_id === s.userId)).map((s) => s.name);
      };
      const expected = students.filter((s) => s.paused).map((s) => s.name);

      // One event per student and batch, so the order within a batch does not matter.
      for (let step = 0; step < 4; step += 1) {
        for (const s of students) for (const e of s.events.slice(step, step + 1)) await send(owner, e);
        await drain();
      }
      expect(await paused()).toEqual(expected);

      for (const s of students) for (const e of s.events) await send(owner, e);
      await drain();
      expect(await paused()).toEqual(expected);

      // A replay after the processed-event keys are gone (7 days).
      await owner.query('delete from planner.processed_events');
      for (const s of students) for (const e of s.events) await send(owner, e, { 'replay-name': 'it-replay' });
      await drain();
      expect(await paused()).toEqual(expected);

      await runReminders(db, NOW_MS);
      const reminded = await rows(owner, `select envelope -> 'data' ->> 'userId' as u from planner.outbox where detail_type = 'planner.reminder.due'`);
      expect(students.filter((s) => !reminded.some((r) => r.u === s.userId)).map((s) => s.name)).toEqual(expected);
    } finally {
      await rollback();
    }
  });

  it('keeps the student paused when a cancellation and the next request share a second', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      for (const [userId, order] of [[A, [0, 1]], [B, [1, 0]]] as const) {
        const events = [
          event('user.deletion.cancelled', { userId, erasureRequestId: id(123) }, minute(1)),
          event('user.deletion.requested', { userId, erasureRequestId: id(124) }, minute(1)),
        ];
        for (const i of order) {
          await send(owner, events[i] as object);
          expect((await consume()).body).toMatchObject({ handled: 1 });
        }
        expect(await rows(owner, 'select erasure_request_id from planner.reminder_pauses where user_id = $1', [userId])).toEqual([
          { erasure_request_id: id(124) },
        ]);
      }
    } finally {
      await rollback();
    }
  });

  // RB-03 rolls the app back and leaves the schema: the two statements of the version before (LRN-21).
  const previous = (tx: pg.Client, e: { 'detail-type': string; data: object }) => {
    const { userId, erasureRequestId } = e.data as { userId: string; erasureRequestId: string };
    return e['detail-type'] === 'user.deletion.requested'
      ? tx.query(
          `insert into planner.reminder_pauses (user_id, tenant_id, erasure_request_id) values ($1, $2, $3)
           on conflict (user_id) do update set erasure_request_id = excluded.erasure_request_id`,
          [userId, 'b2c', erasureRequestId],
        )
      : tx.query('delete from planner.reminder_pauses where user_id = $1 and erasure_request_id = $2', [userId, erasureRequestId]);
  };

  it('is right after every event while the app is rolled back and forward again', { timeout: 60_000 }, async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      let n = 1000;
      // Each of the four events by either version, for both orders of the request IDs.
      for (const idsInOrder of [true, false]) {
        for (let versions = 0; versions < 16; versions += 1) {
          const userId = id(n++);
          for (const [i, e] of erasureHistory(userId, idsInOrder).entries()) {
            if (versions & (1 << i)) await previous(owner, e);
            else {
              await send(owner, e);
              expect((await consume()).body).toMatchObject({ handled: 1 });
            }
            const open = await rows(owner, 'select erasure_request_id from planner.reminder_pauses where user_id = $1', [userId]);
            expect(open, `${idsInOrder} ${versions.toString(2)} after ${i}`).toEqual(i % 2 === 0 ? [{ erasure_request_id: e.data.erasureRequestId }] : []);
          }
        }
      }
    } finally {
      await rollback();
    }
  });

  it('RB-03: the runbook lists the erasure events by ID, and its replay puts the pauses right and loses no mail', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from pgmq.q_notifications_events');
      const runbook = readFileSync(new URL('../../../../../docs/operations/runbooks/rb-03-deploy-rollback.md', import.meta.url), 'utf8');
      const [list, replay] = [...runbook.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1] as string) as [string, string];

      // A: the version before handled the cancellation first. B: only older events and one after that time.
      const C = id(103);
      const D = id(104);
      const a = erasureHistory(A, true).slice(0, 2);
      const b = erasureHistory(B, true).slice(2);
      // The originals of C and D still wait for notifications: in its queue, and in its dead-letter queue.
      const c = erasureHistory(C, true).slice(1, 2);
      const d = erasureHistory(D, true).slice(3);
      const during = '2020-01-02T12:00:00Z';
      for (const [e, createdAt] of [
        [a[1], during], [a[0], '2019-12-31T12:00:00Z'], [b[0], '2019-12-31T12:00:00Z'], [b[1], '2020-01-03T00:00:00Z'], [c[0], during], [d[0], during],
      ] as const) {
        await writeOutbox({ query: async (text, values) => owner.query(text, values as unknown[]) as never }, 'profile', e as never);
        await owner.query('update profile.outbox set created_at = $2, published_at = $2 where event_id = $1', [e?.meta.eventId, createdAt]);
      }
      await owner.query(`select pgmq.send('notifications_events', $1::jsonb), pgmq.send('notifications_events_dlq', $2::jsonb)`, [JSON.stringify(c[0]), JSON.stringify(d[0])]);
      await previous(owner, a[1] as never);
      await previous(owner, a[0] as never);
      const handled = async (module: string, events: typeof a) => {
        for (const e of events) await owner.query(`insert into ${module}.processed_events (event_id) values ($1)`, [e.meta.eventId]);
      };
      await handled('planner', [...a, ...c, ...d]);
      await handled('notifications', a);

      // In a savepoint, so that the step is read-only for this one statement.
      await owner.query('savepoint readonly');
      await owner.query('set local transaction_read_only = on');
      const listed = await rows(owner, list.replace('2000-01-01T', '2020-01-02T').replace('2000-01-02T', '2020-01-03T'));
      const row = (e: (typeof a)[number], waits: boolean) => ({
        user_id: e.data.userId, event_id: e.meta.eventId, detail_type: e['detail-type'], occurred_at: e.meta.occurredAt, still_waits: waits,
      });
      expect(listed.slice(0, 1)).toEqual([row(a[0] as never, false)]);
      expect(listed).toHaveLength(4);
      expect(listed).toEqual(expect.arrayContaining([row(a[1] as never, false), row(c[0] as never, true), row(d[0] as never, true)]));
      await owner.query('rollback to savepoint readonly');

      const ids = listed.map((r) => r.event_id as string);
      const queued = (queue: string) =>
        rows(owner, `select message -> 'meta' ->> 'eventId' as id, headers ->> 'replay-name' as replay from pgmq.q_${queue} order by msg_id`);
      // An unknown ID, the untouched placeholder and an empty list change nothing.
      for (const bad of [`${ids.join(',')},${id(999)}`, 'EVENT_IDS', ' \n']) {
        await owner.query('savepoint bad');
        await expect(owner.query(replay.replace('EVENT_IDS', bad))).rejects.toThrow(bad.trim() === '' ? '0 IDs given' : bad.split(',').at(-1));
        await owner.query('rollback to savepoint bad');
      }
      expect(await queued('planner_events')).toEqual([]);

      await owner.query(replay.replace('EVENT_IDS', `\n${ids[0]},\r\n${ids[1]}\n\t${ids[2]} , ${ids[3]}\n`));
      expect(await queued('planner_events')).toEqual(ids.map((x) => ({ id: x, replay: 'rb-03' })));
      expect(await queued('notifications_events')).toEqual([
        { id: c[0]?.meta.eventId, replay: null },
        ...a.map((e) => ({ id: e.meta.eventId, replay: 'rb-03' })),
      ]);
      expect(await rows(owner, 'select 1 from notifications.processed_events where event_id = any ($1)', [ids])).toEqual([]);
      expect((await consume()).body).toMatchObject({ read: 4, handled: 4 });
      expect(await rows(owner, 'select 1 from planner.reminder_pauses where user_id = $1', [A])).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('puts right what the version before got wrong: a late older request, and a request after its cancellation', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      const handle = async (e: object) => {
        await send(owner, e);
        expect((await consume()).body).toMatchObject({ handled: 1 });
      };
      const open = (userId: string) => rows(owner, 'select erasure_request_id from planner.reminder_pauses where user_id = $1', [userId]);
      // The version before took the second request; the first one and its cancellation arrive late.
      const [request, cancellation, second] = erasureHistory(A, true) as [object, object, Parameters<typeof previous>[1]];
      await previous(owner, second);
      await handle(request);
      await handle(cancellation);
      expect(await open(A)).toEqual([{ erasure_request_id: id(124) }]);

      // It pauses for a request that is already cancelled: the nightly purge ends that, also while it is still live.
      const [late, cancelled] = erasureHistory(B, true) as [Parameters<typeof previous>[1], object];
      await handle(cancelled);
      await previous(owner, late);
      expect(await open(B)).toHaveLength(1);
      await owner.query('select planner.purge_retention()');
      expect(await open(B)).toEqual([]);
      expect(await open(A)).toHaveLength(1);
    } finally {
      await rollback();
    }
  });

  it('two consumers that handle a request and its cancellation at the same time take turns', { timeout: 60_000 }, async () => {
    // Real transactions on two connections, both rolled back or cleaned up: a savepoint cannot show a race.
    const connections = [new pg.Client({ connectionString: url }), new pg.Client({ connectionString: url })] as const;
    const userId = id(900);
    const [request, cancellation] = erasureHistory(userId, true);
    const handlers = plannerEventHandlers({ writeExportPart: async () => undefined });
    const handle = (c: pg.Client, e: typeof request) =>
      (handlers[e?.['detail-type'] as 'user.deletion.requested'] as (e: unknown, c: unknown) => Promise<void>)(e, { tx: c, replayName: null, sideEffects: true });
    const clean = async () => {
      for (const t of ['reminder_pauses', 'erasure_cancellations']) await connections[0].query(`delete from planner.${t} where user_id = $1`, [userId]);
    };
    try {
      for (const c of connections) await c.connect();
      for (const [first, second] of [[request, cancellation], [cancellation, request]]) {
        await clean();
        for (const c of connections) {
          await c.query('begin');
          await c.query('set local role qm_planner');
          await c.query("select set_config('qm.actor', 'system', true)");
        }
        await handle(connections[0], first);
        let done = false;
        const waiting = handle(connections[1], second).then(() => void (done = true));
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(done).toBe(false);
        await connections[0].query('commit');
        await waiting;
        await connections[1].query('commit');
        expect(await rows(connections[0], 'select 1 from planner.reminder_pauses where user_id = $1', [userId])).toEqual([]);
      }
    } finally {
      for (const c of connections) await c.query('rollback').catch(() => undefined);
      await clean().catch(() => undefined);
      for (const c of connections) await c.end();
    }
  });

  it('leaves no pause and no cancellation after user.deleted, wherever it arrives among the requests and the cancellation', { timeout: 60_000 }, async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      const left = 'select user_id from planner.reminder_pauses where user_id = $1 union all select user_id from planner.erasure_cancellations where user_id = $1';
      for (const [i, order] of permutations([0, 1, 2, 3]).entries()) {
        const userId = id(1000 + i);
        const events = [...erasureHistory(userId, true).slice(0, 3), event('user.deleted', { userId, erasureRequestId: id(124) }, minute(5))];
        for (const step of order) {
          await send(owner, events[step] as object);
          expect((await consume()).body).toMatchObject({ read: 1, failed: 0 });
        }
        expect(await rows(owner, left, [userId]), order.join()).toEqual([]);
        await owner.query('delete from planner.processed_events');
        for (const e of events) await send(owner, e, { 'replay-name': 'it-replay' });
        expect((await consume()).body).toMatchObject({ read: 4, tombstoned: 4 });
        expect(await rows(owner, left, [userId]), order.join()).toEqual([]);
        expect(await outbox(owner, 'gdpr.erasure.completed', userId), order.join()).toHaveLength(1);
      }
    } finally {
      await rollback();
    }
  });

  it('skips side effects on replay and dead-letters poison and over-read messages', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume, written } = consumerFor(dbFor('planner'), NOW_MS);
      await emptyQueue(owner);
      // A replayed study event is state, so it still counts; a replayed export request writes nothing.
      await send(owner, event('lesson.completed', { userId: A, completedAt: new Date(NOW_MS).toISOString() }), { 'replay-name': 'it-replay' });
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: id(131) }), { 'replay-name': 'it-replay' });
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });
      expect(await outbox(owner, 'study.streak.updated', A)).toHaveLength(1);
      expect(written).toEqual([]);
      expect(await rows(owner, "select 1 from planner.outbox where detail_type = 'gdpr.export.part.ready'")).toEqual([]);

      const poison = event('lesson.completed', { userId: A });
      await send(owner, { ...poison, data: { ...poison.data, completedAt: 42 } });
      const stuck = event('exercise.attempted', { userId: A });
      await send(owner, stuck);
      await owner.query("update pgmq.q_planner_events set read_ct = 5 where message -> 'meta' ->> 'eventId' = $1", [stuck.meta.eventId]);
      expect((await consume()).body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
      const dlq = await owner.query<{ id: string; reason: string | null; n: string | null }>(
        `select message -> 'meta' ->> 'eventId' as id, headers ->> 'dlq-reason' as reason, headers ->> 'dlq-read-ct' as n from pgmq.q_planner_events_dlq
          where message -> 'meta' ->> 'eventId' = any($1) order by msg_id`,
        [[poison.meta.eventId, stuck.meta.eventId]],
      );
      expect(dlq.rows).toEqual([
        { id: stuck.meta.eventId, reason: null, n: '6' },
        { id: poison.meta.eventId, reason: 'invalid-detail', n: null },
      ]);
      // The queue-metrics reporter sees the dead letters.
      const gauges: { name: string; dimensions: unknown; value: number }[] = [];
      const metrics = { increment: () => undefined, observe: () => undefined, gauge: (name: string, dimensions: unknown, value: number) => void gauges.push({ name, dimensions, value }) };
      const depth = await reportPlannerQueueMetrics({ db: dbFor('planner'), metrics: metrics as never });
      expect(depth.deadLetterDepth).toBeGreaterThanOrEqual(2);
      expect(gauges).toEqual([{ name: 'dead_letter_depth', dimensions: { module: 'planner' }, value: depth.deadLetterDepth }]);
    } finally {
      await rollback();
    }
  });

  // shortcut: sends config.deployed on planner_events, where the consumer reads it today; move it to planner_config when ADR-0046 is built.
  it('config.deployed sets the maintenance copy and an older one does not undo it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from planner.maintenance_state');
      const at = (s: number) => ({ occurredAt: new Date(Date.UTC(2099, 0, 1, 0, 0, s)) });
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-2', modulesInMaintenance: ['planner'] }, at(2)));
      await send(owner, event('config.deployed', { profile: 'maintenance', version: 'it-1', modulesInMaintenance: [] }, at(1)));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(await maintenanceSource(db, 'planner')('planner')).toEqual({ enabled: true, until: null });
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('planner jobs against Postgres', () => {
  it('daily digest and streak-at-risk act only in their Stockholm hour and skip paused and tombstoned students', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const [C, D] = [id(103), id(104)];
      // 2026-12-16 is CET (UTC+1): 05:30Z is 06:30 and 18:30Z is 19:30 in Stockholm.
      const digestAt = Date.UTC(2026, 11, 16, 5, 30);
      const riskAt = Date.UTC(2026, 11, 16, 18, 30);
      for (const [user, item] of [[A, id(141)], [B, id(142)], [C, id(143)], [D, id(145)]] as const) {
        await owner.query(`insert into planner.items (item_id, user_id, tenant_id, type, title, due_at) values ($1, $2, 'b2c', 'task', $3, '2026-12-16T15:00:00Z')`, [
          item,
          user,
          'x'.repeat(200),
        ]);
        await owner.query(`insert into planner.streaks (user_id, tenant_id, current_days, longest_days, last_active_day) values ($1, 'b2c', 4, 4, '2026-12-15')`, [user]);
      }
      await owner.query('insert into planner.tombstones (user_id) values ($1)', [B]);
      await owner.query('insert into planner.reminder_pauses (user_id, tenant_id, erasure_request_id) values ($1, $2, $3)', [C, 'b2c', id(144)]);
      await owner.query('insert into planner.erasure_cancellations (user_id, erasure_request_id, event_at) values ($1, $2, now())', [D, id(146)]);

      expect(await runDailyDigest(db, digestAt + 3_600_000)).toEqual({ emitted: 0, skipped: 0 });
      await runDailyDigest(db, digestAt);
      const digest = await outbox(owner, 'planner.reminder.due', A);
      expect(digest.map((e) => e.data)).toEqual([
        expect.objectContaining({ itemId: id(141), reminderId: 'digest:2026-12-16', kind: 'digest', dueAt: '2026-12-16T15:00:00Z', title: 'x'.repeat(120) }),
      ]);
      expect(await outbox(owner, 'planner.reminder.due', D)).toHaveLength(1);
      expect([...(await outbox(owner, 'planner.reminder.due', B)), ...(await outbox(owner, 'planner.reminder.due', C))]).toEqual([]);

      expect(await runStreakAtRisk(db, riskAt - 3_600_000)).toEqual({ emitted: 0 });
      await runStreakAtRisk(db, riskAt);
      expect((await outbox(owner, 'study.streak.at-risk', A)).map((e) => e.data)).toEqual([{ userId: A, currentDays: 4 }]);
      expect(await outbox(owner, 'study.streak.at-risk', D)).toHaveLength(1);
      expect([...(await outbox(owner, 'study.streak.at-risk', B)), ...(await outbox(owner, 'study.streak.at-risk', C))]).toEqual([]);

      // C's cancellation brings the warning back.
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await send(owner, event('user.deletion.cancelled', { userId: C, erasureRequestId: id(144) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      await runStreakAtRisk(db, riskAt);
      expect(await outbox(owner, 'study.streak.at-risk', C)).toHaveLength(1);
      expect(await outbox(owner, 'study.streak.at-risk', B)).toEqual([]);
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('planner GDPR export and erasure against Postgres', () => {
  it('exports only the requester’s data, fails closed while Storage is down, and erases every row on user.deleted', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('planner');
      const { consume, written } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await itemWithReminder(owner, A, id(151), id(152), DAY);
      await itemWithReminder(owner, B, id(153), id(154), DAY);
      await owner.query(`insert into planner.ical_tokens (token_id, user_id, tenant_id, token_sha256) values ($1, $2, 'b2c', $3)`, [id(155), A, Buffer.alloc(32, 7)]);
      await owner.query(
        `insert into planner.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at) values ($1, $2, 'completed', repeat('a', 64), now() + interval '1 day')`,
        [`${A}:${id(156)}`, A],
      );
      await send(owner, event('lesson.completed', { userId: A, completedAt: new Date(NOW_MS).toISOString() }));
      await send(owner, event('user.deletion.requested', { userId: A, erasureRequestId: id(157) }));
      expect((await consume()).body).toMatchObject({ handled: 2, failed: 0 });

      // Storage outage: the part is not written, nothing is announced, and the message is retried.
      const exportId = id(158);
      const failing = consumerFor(db, NOW_MS, async () => Promise.reject(new Error('storage unavailable')));
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: exportId }));
      expect((await failing.consume()).body).toMatchObject({ read: 1, failed: 1 });
      expect(await rows(owner, "select 1 from planner.outbox where detail_type = 'gdpr.export.part.ready'")).toEqual([]);
      await owner.query('update pgmq.q_planner_events set vt = now()');
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect(written.map((w) => w.key)).toEqual([`staging/${exportId}/planner.json`]);
      const part = JSON.parse(written[0]?.body as string) as Record<string, unknown>;
      expect(part).toMatchObject({ module: 'planner', items: [{ item_id: id(151), reminders: [{ offsetMin: 60 }] }], streak: { current_days: 1 }, icalFeeds: [{}] });
      expect(written[0]?.body).not.toContain(B);
      expect(written[0]?.body).not.toContain('token_sha256');
      const ready = await owner.query<{ envelope: unknown }>("select envelope from planner.outbox where detail_type = 'gdpr.export.part.ready'");
      expect(ready.rows.map((r) => assertPublishable('planner', r.envelope).data)).toEqual([
        { exportRequestId: exportId, module: 'planner', s3Key: `staging/${exportId}/planner.json`, bytes: Buffer.byteLength(written[0]?.body as string) },
      ]);

      const erasureRequestId = id(159);
      const deleted = event('user.deleted', { userId: A, erasureRequestId });
      await send(owner, deleted);
      await send(owner, deleted);
      expect((await consume()).body).toMatchObject({ read: 2, handled: 1, duplicate: 1 });
      const left = await rows(
        owner,
        `select (select count(*) from planner.items where user_id = $1) + (select count(*) from planner.reminders where user_id = $1)
              + (select count(*) from planner.habit_days where user_id = $1) + (select count(*) from planner.streaks where user_id = $1)
              + (select count(*) from planner.ical_tokens where user_id = $1) + (select count(*) from planner.reminder_pauses where user_id = $1)
              + (select count(*) from planner.erasure_cancellations where user_id = $1)
              + (select count(*) from planner.idempotency_keys where user_id = $1) as n,
                (select count(*)::int from planner.tombstones where user_id = $1) as tombstone`,
        [A],
      );
      expect(left).toEqual([{ n: '0', tombstone: 1 }]);
      const completed = await outbox(owner, 'gdpr.erasure.completed', A);
      expect(completed.map((e) => e.data)).toEqual([
        {
          erasureRequestId,
          userId: A,
          module: 'planner',
          deletedCounts: expect.objectContaining({ items: 1, reminders: 1, habit_days: 1, streaks: 1, ical_tokens: 1, reminder_pauses: 1, idempotency_keys: 1 }),
        },
      ]);
      expect(completed[0]?.meta).toMatchObject({ causationId: deleted.meta.eventId });
      // The erased student's own outbox rows are gone; B is untouched.
      expect(await outbox(owner, 'study.streak.updated', A)).toEqual([]);
      expect(await rows(owner, 'select count(*)::int as n from planner.items where user_id = $1', [B])).toEqual([{ n: 1 }]);

      // Late events for the erased student are dropped.
      await send(owner, event('lesson.completed', { userId: A }));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1 });
      expect(await rows(owner, 'select count(*)::int as n from planner.habit_days where user_id = $1', [A])).toEqual([{ n: 0 }]);
    } finally {
      await rollback();
    }
  });
});
