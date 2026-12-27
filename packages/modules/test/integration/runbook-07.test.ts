import { readFileSync, readdirSync } from 'node:fs';
import { eventFixtures } from '@qmath/contracts/events';
import { buildEnvelope, writeOutbox, type EventEnvelope } from '@qmath/events';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createContentPublisher } from '../../src/content/publisher/index.js';
import { drainSymbolic, expireDeferredExercises } from '../../src/exams/symbolic/index.js';
import { rolledBackAdminDb } from './admin/rolled-back-db.js';
import { X, call, examsApi, seedExam } from './exams/support.js';
import { consumerFor, emptyQueues, event, id } from './notifications/support.js';
import { consumerFor as plannerConsumer } from './planner/support.js';
import { signIn } from './profile/support.js';
import { consumerFor as tutorConsumer } from './tutor/support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const runbooks = new URL('../../../../docs/operations/runbooks/', import.meta.url);
const blocks = [...readFileSync(new URL('rb-07-dead-letters.md', runbooks), 'utf8').matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1] as string);
const [deadLetters, reasons, putBack, waiting, replay, stop, outboxes, jobs, answers] = blocks as [string, string, string, string, string, string, string, string, string];
const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
/** A time as the operator types it: UTC, without a zone. */
const typed = (ms: number) => at(ms).slice(0, 19).replace('T', ' ');

type Row = Record<string, unknown>;

/** Replaces the value of a declared variable, as the operator does. */
function fill(block: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((sql, [name, value]) => {
    const line = new RegExp(`(^\\s*${name}\\s+text := )'[^']*'`, 'm');
    expect(sql).toMatch(line);
    return sql.replace(line, (_, start: string) => `${start}'${value}'`);
  }, block);
}

describe('RB-07 as a document', () => {
  it('has nine numbered blocks, and no runbook names a route that was never built', () => {
    expect(blocks.map((b) => /^\s*-- Block (\d) \((only reads|writes)\)/.exec(b)?.slice(1).join())).toEqual([
      '1,only reads', '2,only reads', '3,writes', '4,only reads', '5,writes', '6,writes', '7,only reads', '8,only reads', '9,only reads',
    ]);
    for (const file of readdirSync(runbooks)) expect(readFileSync(new URL(file, runbooks), 'utf8'), file).not.toMatch(/ops\/(dlqs|event-replays)/);
  });
});

describe.skipIf(url === undefined)('RB-07 against Postgres', { timeout: 60_000 }, () => {
  let ctx: Awaited<ReturnType<typeof rolledBackAdminDb>>;
  let owner: pg.Client;

  beforeEach(async () => {
    ctx = await rolledBackAdminDb(url as string);
    owner = ctx.owner;
    // Other suites' messages do not count.
    const { rows } = await owner.query<{ q: string }>('select queue_name as q from pgmq.list_queues()');
    for (const { q } of rows) await owner.query(`delete from pgmq."q_${q}"`);
  });
  afterEach(() => ctx.rollback());

  /** Runs a block that only reads in a read-only transaction. Nothing it shows may hold an ID of these tests. */
  async function read(block: string): Promise<Row[]> {
    await owner.query('savepoint r');
    await owner.query('set local transaction_read_only = on');
    const { rows } = await owner.query<Row>(block);
    await owner.query('rollback to savepoint r');
    expect(JSON.stringify(rows)).not.toMatch(/01JTEST/i);
    return rows;
  }
  /** Runs a block that writes. The session is in another time zone, because the times in a block are always UTC. */
  async function write(block: string, values: Record<string, string>) {
    await owner.query(`set local timezone = 'Asia/Tokyo'`);
    // Several statements answer with a list; the editor shows the last result that has rows.
    const results = [await owner.query<{ result: string }>(fill(block, values))].flat();
    return results.at(-1)?.rows[0]?.result;
  }
  /** The error of a block that stops; the transaction goes on, as the next run in the editor would. */
  async function refused(block: string): Promise<string> {
    await owner.query('savepoint w');
    const error = await owner.query(block).then(() => 'it ran', (e: Error) => e.message);
    await owner.query('rollback to savepoint w');
    return error;
  }
  const send = (queue: string, message: unknown, headers: object | null = null) =>
    owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [queue, JSON.stringify(message), headers === null ? null : JSON.stringify(headers)]);
  const queued = async (queue: string) => (await owner.query<{ message: Row; headers: Row | null }>(`select message, headers from pgmq."q_${queue}" order by msg_id`)).rows;
  /** An event in its producer's outbox, sent `ago` ms before now. */
  async function published(producer: 'profile', e: EventEnvelope, ago = 2 * HOUR) {
    await writeOutbox({ query: async (text, values) => owner.query(text, values as unknown[]) as never }, producer, e);
    await owner.query(`update ${producer}.outbox set created_at = $2, published_at = $2 where event_id = $1`, [e.meta.eventId, at(-ago)]);
    return e;
  }

  it('stops a block that writes and changes nothing while a value is missing or wrong', async () => {
    await send('planner_events_dlq', { a: 1 }, { 'replay-name': 'x' });
    for (const block of [putBack, replay, stop]) expect(await refused(block)).toMatch(/^RB-07: nothing was \w+\. Fill in/);
    for (const name of ['planner_events', 'nothing_dlq', 'planner_events_dlq_dlq']) expect(await refused(fill(putBack, { dead_letter_queue: name }))).toMatch(/is not a dead-letter queue/);

    await owner.query('delete from profile.outbox');
    await published('profile', event('user.deletion.requested', { userId: id(1), erasureRequestId: id(2) }));
    const good = { producer: 'profile', queues: 'notifications_events', from_time: at(-3 * HOUR), to_time: at(-HOUR), replay_name: 'it' };
    for (const [value, message] of [
      [{ queues: 'tutor_ai_grading' }, /loses the grades/],
      [{ queues: 'notifications_events, exams_events' }, /has no event for exams_events/],
      [{ queues: 'notification_events' }, /has no event for notification_events/],
      [{ producer: 'profiles' }, /has no outbox/],
      [{ from_time: at(-HOUR), to_time: at(-3 * HOUR) }, /has no event/],
      [{ from_time: 'yesterday morning' }, /invalid input syntax/],
      [{ handled_before: at(HOUR) }, /in the future/],
    ] as const) {
      expect(await refused(fill(replay, { ...good, ...value }))).toMatch(message);
    }
    for (const name of Object.keys(good)) expect(await refused(fill(replay, { ...good, [name]: 'FILL IN' }))).toMatch(/Fill in every value/);
    expect(await queued('notifications_events')).toEqual([]);
    expect(await queued('planner_events_dlq')).toHaveLength(1);

    // A replayed erasure would delete the row that names the Stripe customer, and leave the customer in Stripe.
    const billing = { ...good, queues: 'billing_events' };
    await write(replay, billing);
    await write(stop, { replay_name: 'it' });
    await published('profile', event('user.deleted', { userId: id(1), erasureRequestId: id(2), requestedBy: 'self', requestedAt: '2026-12-01T08:00:00Z' }));
    for (const queues of ['billing_events', 'planner_events, billing_events']) expect(await refused(fill(replay, { ...billing, queues }))).toMatch(/requests\/\{requestId\}\/redrive/);
    expect([await queued('billing_events'), await queued('planner_events')]).toEqual([[], []]);
    await write(replay, { ...good, queues: 'planner_events' });
    expect(await queued('planner_events')).toHaveLength(2);
  });

  it('puts back only the types that were asked for, and no export request that has already failed', async () => {
    const old = { occurredAt: new Date(Date.now() - 8 * 24 * HOUR) };
    const [erased, created, consent] = [event('user.deleted', { userId: id(1) }, old), event('user.created', { userId: id(2) }, old), event('user.consent.changed', { userId: id(3) })];
    const exportOf = (n: number, days: number) => event('user.export.requested', { userId: id(n), exportRequestId: id(100 + n) }, { occurredAt: new Date(Date.now() - days * 24 * HOUR) });
    const [failed, open] = [exportOf(4, 7.01), exportOf(5, 6.99)];
    for (const e of [erased, created, consent, failed, open]) await send('notifications_events_dlq', e, { 'dlq-read-ct': 6 });
    const types = async (queue: string) => (await queued(queue)).map((m) => [m.message['detail-type'], ((m.message['data'] as Row)['userId'])]);

    for (const wrong of ['All', ' all ', '', 'user.delete', 'user.deleted user.consent.changed']) {
      expect(await refused(fill(putBack, { dead_letter_queue: 'notifications_events_dlq', types: wrong })), wrong).toMatch(/has no message of the types/);
    }
    expect(await write(putBack, { dead_letter_queue: 'notifications_events_dlq', types: ' user.deleted ,user.consent.changed' })).toBe('2 put back, 0 deleted');
    expect(await types('notifications_events')).toEqual([['user.deleted', id(1)], ['user.consent.changed', id(3)]]);
    expect(await types('notifications_events_dlq')).toHaveLength(3);
    expect(await write(putBack, { dead_letter_queue: 'notifications_events_dlq' })).toBe('2 put back, 1 deleted');
    expect((await types('notifications_events')).slice(2)).toEqual([['user.created', id(2)], ['user.export.requested', id(5)]]);
    expect(await queued('notifications_events_dlq')).toEqual([]);

    // The mail queue names the type `detailType`.
    for (const detailType of ['user.created', 'planner.reminder.due']) await send('notifications_email_dlq', { detailType, userId: id(1) }, { 'dlq-read-ct': 6 });
    expect(await refused(fill(putBack, { dead_letter_queue: 'notifications_email_dlq', types: 'user.deleted' }))).toMatch(/has no message/);
    expect(await write(putBack, { dead_letter_queue: 'notifications_email_dlq', types: 'user.created' })).toBe('1 put back, 0 deleted');
    expect((await queued('notifications_email')).map((m) => m.message['detailType'])).toEqual(['user.created']);
  });

  it('replays to the tutor only the last suspension or reinstatement of a student, which repairs an old one that was put back', async () => {
    await owner.query('delete from profile.outbox');
    const state = (type: 'user.suspended' | 'user.reinstated', n: number, hours: number) =>
      published('profile', buildEnvelope('profile', type, { ...eventFixtures[type].data, userId: id(n) }, { correlationId: id(9), occurredAt: new Date(Date.now() - hours * HOUR) }), hours * HOUR);
    const old = await state('user.suspended', 1, 4);
    const newest = await state('user.reinstated', 1, 2);
    const other = await state('user.suspended', 2, 4);
    const sent = async () => (await queued('tutor_events')).map((m) => (m.message['meta'] as Row)['eventId']).sort();
    const values = { producer: 'profile', queues: 'tutor_events', from_time: typed(-5 * HOUR), to_time: typed(-3 * HOUR), replay_name: 'it' };
    // The newer one is outside the time of the replay.
    await write(replay, values);
    expect(await sent()).toEqual([other.meta.eventId]);
    await write(stop, { replay_name: 'it' });

    const tutor = tutorConsumer(ctx.dbFor('tutor'));
    const suspended = async () => (await owner.query('select suspended from tutor.tier_projection where user_id = $1', [id(1)])).rows[0]?.suspended as boolean;
    await send('tutor_events', newest);
    await tutor.consume();
    await send('tutor_events_dlq', old, { 'dlq-read-ct': 6 });
    await write(putBack, { dead_letter_queue: 'tutor_events_dlq' });
    await tutor.consume();
    expect(await suspended()).toBe(true);
    await owner.query(`update tutor.processed_events set processed_at = now() - interval '1 minute' where event_id = any ($1)`, [[old.meta.eventId, newest.meta.eventId]]);
    await write(replay, { ...values, to_time: typed(0), handled_before: typed(-5000) });
    expect(await sent()).toEqual([newest.meta.eventId, other.meta.eventId].sort());
    expect((await tutor.consume()).body).toMatchObject({ handled: 2 });
    expect(await suspended()).toBe(false);
  });

  it('lists the dead letters of every queue, a new one too, and puts one queue back in order', async () => {
    expect(await read(deadLetters)).toEqual([]);
    expect(await read(reasons)).toEqual([]);

    await owner.query(`select pgmq.create('planner_later'), pgmq.create('planner_later_dlq')`);
    await send('planner_later_dlq', { stripeEventId: 'evt_1' }, { 'dlq-read-ct': 6 });
    await send('content_publish_dlq', { jobId: id(1) });
    await send('billing_stripe_dlq', null, { 'dlq-reason': 'invalid-message' });
    await send('exams_symbolic_dlq', { kind: 'exam', userId: id(1) }, { 'dlq-read-ct': 6 });
    await send('notifications_email_dlq', { detailType: 'planner.reminder.due', userId: id(1) }, { 'dlq-read-ct': 6 });
    await send('notifications_events_dlq', { 'detail-type': id(9) }, { 'dlq-reason': 'invalid-detail' });
    const lesson = { 'detail-type': 'lesson.completed', data: { userId: id(1) } };
    await send('planner_events_dlq', { ...lesson, n: 1 }, { 'dlq-read-ct': 6, 'replay-name': 'rb-03', trace: 't' });
    await send('planner_events_dlq', { ...lesson, n: 2 }, { 'dlq-reason': 'invalid-detail' });
    await send('planner_events_dlq', { ...lesson, n: 3 });
    await owner.query(`update pgmq.q_planner_events_dlq set enqueued_at = now() - interval '13 days' where message ->> 'n' = '2'`);

    const list = await read(deadLetters);
    expect(list.map((r) => [r['dead_letter_queue'], r['messages']])).toEqual(expect.arrayContaining([['planner_later_dlq', '1'], ['planner_events_dlq', '3'], ['notifications_email_dlq', '1']]));
    expect(list).toHaveLength(7);
    // The most urgent first; the mail queues keep theirs for 30 days.
    const days = (r: Row | undefined) => Math.round(((r?.['deleted_after'] as Date).getTime() - Date.now()) / (24 * HOUR));
    expect([list[0]?.['dead_letter_queue'], days(list[0]), days(list[1])]).toEqual(['planner_events_dlq', 1, 14]);
    expect(list.filter((r) => days(r) === 30).map((r) => r['dead_letter_queue'])).toEqual(['notifications_email_dlq']);

    const why = (await read(reasons)).map((r) => [r['dead_letter_queue'], r['type'], r['reason'], r['reads'], r['replay'], r['messages']]);
    expect(why).toHaveLength(9);
    expect(why).toEqual(expect.arrayContaining([
      ['planner_events_dlq', 'lesson.completed', 'invalid-detail', null, null, '1'],
      ['planner_events_dlq', 'lesson.completed', null, 6, 'rb-03', '1'],
      ['notifications_email_dlq', 'planner.reminder.due', null, 6, null, '1'],
      ['notifications_events_dlq', null, 'invalid-detail', null, null, '1'],
      ['exams_symbolic_dlq', 'exam', null, 6, null, '1'],
      ['content_publish_dlq', null, null, null, null, '1'],
      ['planner_later_dlq', null, null, 6, null, '1'],
    ]));

    await write(putBack, { dead_letter_queue: 'planner_events_dlq' });
    const back = await queued('planner_events');
    expect(back.map((m) => m.message['n'])).toEqual([1, 2, 3]);
    expect(back.map((m) => m.headers)).toEqual([{ 'replay-name': 'rb-03', trace: 't' }, {}, null]);
    expect(await read(deadLetters)).toHaveLength(6);
    expect(await refused(fill(putBack, { dead_letter_queue: 'planner_events_dlq' }))).toMatch(/has no message/);
    expect(await queued('planner_events')).toHaveLength(3);
    await write(putBack, { dead_letter_queue: 'planner_later_dlq' });
    expect((await read(waiting)).map((r) => [r['queue'], r['replay'], r['messages'], r['reads']])).toEqual([
      ['planner_events', 'rb-03', '1', 0], ['planner_events', null, '2', 0], ['planner_later', null, '1', 0],
    ]);
  });

  it('tells the truth about what happens to a message that was put back', async () => {
    // A message that breaks the contract comes back at once.
    await send('planner_events_dlq', { ...event('user.deleted', { userId: id(1) }), data: {} }, { 'dlq-reason': 'invalid-detail' });
    await write(putBack, { dead_letter_queue: 'planner_events_dlq' });
    expect((await plannerConsumer(ctx.dbFor('planner'), Date.now()).consume()).body).toMatchObject({ read: 1, 'dead-lettered': 1 });
    expect((await queued('planner_events_dlq')).map((m) => m.headers)).toEqual([{ 'dlq-reason': 'invalid-detail' }]);

    // An old mail is really sent.
    const mail = consumerFor(ctx.dbFor('notifications'));
    const old = event('user.created', { userId: id(1) }, { occurredAt: new Date(Date.now() - 29 * 24 * HOUR) });
    await send('notifications_email_dlq', { key: old.meta.eventId, userId: id(1), kind: null, detailType: 'user.created', occurredAt: old.meta.occurredAt, data: old.data }, { 'dlq-read-ct': 6 });
    await write(putBack, { dead_letter_queue: 'notifications_email_dlq' });
    expect(await mail.sendEmail()).toMatchObject({ read: 1, sent: 1 });
    expect(mail.sent).toHaveLength(1);

    // A symbolic answer older than 7 days stays NOT_GRADED; a newer one is graded.
    await seedExam(owner);
    const exams = ctx.dbFor('exams');
    const student = await signIn(owner, Math.floor(Date.now() / 1000) * 1000, 'runbook-07');
    const attempt = async () => {
      const answer = await call(examsApi(exams, Date.now()).submitExerciseAttempt, '', { token: student.token(), body: { answer: 'x*x' }, params: { exerciseId: X.symbolic } });
      return (answer.body as { attemptId: string }).attemptId;
    };
    const expired = await attempt();
    expect(await expireDeferredExercises(exams, Date.now() + 8 * 24 * HOUR)).toBeGreaterThanOrEqual(1);
    const recent = await attempt();
    await owner.query(`with gone as (delete from pgmq.q_exams_symbolic returning message) select pgmq.send('exams_symbolic_dlq', message, '{"dlq-read-ct": 6}'::jsonb) from gone`);
    await write(putBack, { dead_letter_queue: 'exams_symbolic_dlq' });
    const grader = { available: () => true, grade: async () => ({ verdict: 'CORRECT', reason: null }) as const };
    expect(await drainSymbolic({ db: exams, grader })).toMatchObject({ read: 2, stale: 1, graded: 1 });
    const statusOf = async (attemptId: string) => (await owner.query('select status from exams.exercise_attempts where attempt_id = $1', [attemptId])).rows[0]?.status as string;
    expect([await statusOf(expired), await statusOf(recent)]).toEqual(['NOT_GRADED', 'GRADED']);

    // The publisher drops the message of a closed job and does the work of an open one.
    await owner.query(`insert into content.courses (id, slug, created_by, title) values ($1, 'runbook-07', $1, '{"en": "Synthetic", "sv": "Syntetisk"}')`, [id(20)]);
    for (const [n, state] of [[21, 'failed'], [22, 'queued']] as const) {
      await owner.query(`insert into content.items (id, course_id, item_type, created_by) values ($1, $2, 'lesson', $2)`, [id(n), id(20)]);
      await owner.query(`insert into content.publish_jobs (id, item_id, version, action, status, requested_by) values ($1, $1, 1, 'unpublish', $2, $1)`, [id(n), state]);
      await send('content_publish_dlq', { jobId: id(n) });
    }
    await write(putBack, { dead_letter_queue: 'content_publish_dlq' });
    const noop = async () => undefined;
    const publish = createContentPublisher({ db: ctx.dbFor('content'), store: { putPublic: noop, putPremium: noop, putPrivate: noop }, purge: noop });
    expect(await publish()).toMatchObject({ read: 2, skipped: 1, succeeded: 1 });
  });

  it('replays events without mails, skips a handled one, repeats it on request once, and can be stopped', async () => {
    await emptyQueues(owner);
    await owner.query('delete from profile.outbox; delete from notifications.erasure_events; delete from notifications.processed_events');
    const c = consumerFor(ctx.dbFor('notifications'));
    const request = (n: number) => event('user.deletion.requested', { userId: id(n), erasureRequestId: id(100 + n) });
    const [missed, handled, waits, dead, outside] = [request(1), request(2), request(3), request(4), request(5)] as const;
    for (const e of [missed, handled, waits, dead]) await published('profile', e);
    await published('profile', outside, 5 * HOUR);
    await owner.query(`insert into notifications.processed_events (event_id, processed_at) values ($1, now() - interval '2 hours')`, [handled.meta.eventId]);
    // Put back while the replay ran: it stands after the copies, and still keeps its place.
    await owner.query(
      `insert into pgmq.q_notifications_events (msg_id, vt, message) overriding system value values (9000000000000000, now(), $1)`,
      [JSON.stringify(waits)],
    );
    await send('notifications_events_dlq', dead, { 'dlq-read-ct': 6 });
    const values = { producer: 'profile', queues: ' notifications_events ,planner_events', from_time: typed(-3 * HOUR), to_time: typed(-HOUR), replay_name: 'incident-12' };
    const replayed = async (queue: string) => (await queued(queue)).filter((m) => m.headers?.['replay-name'] === 'incident-12').map((m) => (m.message['meta'] as Row)['eventId']);
    const ids = (...events: EventEnvelope[]) => events.map((e) => e.meta.eventId).sort();
    const kept = async () => (await owner.query<{ u: string }>('select user_id as u from notifications.erasure_events order by 1')).rows.map((r) => r.u);

    // Twice in a row sends nothing twice; what waits on its own is left out.
    for (let run = 0; run < 2; run += 1) {
      await write(replay, values);
      expect((await replayed('notifications_events')).sort()).toEqual(ids(missed, handled));
      expect((await replayed('planner_events')).sort()).toEqual(ids(missed, handled, waits, dead));
    }
    expect((await read(waiting)).map((r) => [r['queue'], r['replay'], r['messages']])).toEqual([
      ['notifications_events', 'incident-12', '2'], ['notifications_events', null, '1'], ['planner_events', 'incident-12', '4'],
    ]);

    // Stop: its messages go, also the dead ones, and every other message stays.
    await send('notifications_events_dlq', missed, { 'dlq-read-ct': 6, 'replay-name': 'incident-12' });
    for (let run = 0; run < 2; run += 1) await write(stop, { replay_name: 'incident-12' });
    expect(await replayed('planner_events')).toEqual([]);
    expect((await queued('notifications_events')).map((m) => (m.message['meta'] as Row)['eventId'])).toEqual(ids(waits));
    expect(await queued('notifications_events_dlq')).toHaveLength(1);

    // Started again: the missed event is applied without a mail, the handled one is skipped, and only the waiting one mails.
    await write(replay, values);
    expect((await c.consume()).body).toMatchObject({ read: 3, handled: 2, duplicate: 1, failed: 0 });
    expect(await kept()).toEqual([id(1), id(3)]);
    await c.sendEmail();
    expect(c.sent.map((m) => m.key)).toEqual(ids(waits));

    // handled_before repeats what the faulty version handled, and a second run repeats nothing.
    const fixed = { ...values, handled_before: typed(-HOUR) };
    // A repeat that is not part of the replay stays a repeat.
    const repeat = request(6);
    await owner.query(`insert into notifications.processed_events (event_id, processed_at) values ($1, now() - interval '2 hours')`, [repeat.meta.eventId]);
    await send('notifications_events', repeat);
    await write(replay, fixed);
    expect((await c.consume()).body).toMatchObject({ handled: 1, duplicate: 3 });
    expect(await kept()).toEqual([id(1), id(2), id(3)]);
    await write(replay, fixed);
    expect((await c.consume()).body).toMatchObject({ handled: 0, duplicate: 3 });

    // The dead letter keeps its mail, because the replay left it alone.
    await write(putBack, { dead_letter_queue: 'notifications_events_dlq' });
    expect((await c.consume()).body).toMatchObject({ read: 1, handled: 1 });
    await c.sendEmail();
    expect(c.sent.map((m) => m.key).sort()).toEqual(ids(waits, dead));
  });

  it('names the Stripe subscription of a student while billing still knows it', async () => {
    await owner.query(`insert into billing.customers (customer_id, user_id, stripe_customer_id) values ($1, $1, 'cus_rb07')`, [id(1)]);
    await owner.query(
      `insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, current_period_end, stripe_event_created)
       values ($1, $1, 'sub_rb07', 'premium', 'active', now(), now())`,
      [id(1)],
    );
    const lookup = /`(select stripe_customer_id[^`]+)`/.exec(readFileSync(new URL('rb-07-dead-letters.md', runbooks), 'utf8'))?.[1] ?? '';
    expect(await read(lookup.replace('<User ID>', id(1)))).toEqual([{ stripe_customer_id: 'cus_rb07', stripe_subscription_id: 'sub_rb07', stripe_created_at: null }]);
  });

  it('shows the outboxes that wait, the failed job and the answers of the app', async () => {
    const { rows: modules } = await owner.query<{ m: string }>('select module as m from platform.event_modules');
    expect(modules).toHaveLength(11);
    for (const { m } of modules) await owner.query(`delete from "${m}".outbox where published_at is null`);
    expect(await read(outboxes)).toEqual([]);
    for (const [n, age] of [[1, '20 minutes'], [2, '1 minute']] as const) {
      const e = await published('profile', event('user.deletion.requested', { userId: id(n), erasureRequestId: id(100 + n) }));
      await owner.query(`update profile.outbox set published_at = null, created_at = now() - $2::interval where event_id = $1`, [e.meta.eventId, age]);
    }
    expect(await read(outboxes)).toMatchObject([{ module: 'profile', events: '2', age: { minutes: 20 } }]);

    const { rows } = await owner.query<{ id: string }>(`select cron.schedule('it-runbook-07', '0 3 * * *', 'select 1') as id`);
    const log = (runid: number, status: string, message: string, hours: number) =>
      owner.query(
        `insert into cron.job_run_details (runid, jobid, username, command, status, return_message, start_time, end_time)
         values ($1, $2, current_user, 'select 1', $3, $4, now() - make_interval(hours => $5), now())`,
        [runid, rows[0]?.id, status, message, hours],
      );
    await log(-3, 'succeeded', '1 row', 50);
    await log(-2, 'failed', 'ERROR:  an older error', 26);
    await log(-1, 'failed', `ERROR:  duplicate key value\nDETAIL:  Key (user_id)=(${id(1)}) already exists.\n`, 2);
    const list = await read(jobs);
    const job = list.find((r) => r['jobname'] === 'it-runbook-07');
    expect(job).toMatchObject({ schedule: '0 3 * * *', active: true, failed_runs: '2', last_error: 'ERROR:  duplicate key value' });
    const hoursAgo = (field: string) => Math.round((Date.now() - (job?.[field] as Date).getTime()) / HOUR);
    expect(['last_run', 'last_success', 'last_failure'].map(hoursAgo)).toEqual([2, 50, 2]);
    // A job without a run in the log is in the list too, after those with errors.
    expect(list.map((r) => r['jobname'])).toEqual(expect.arrayContaining(['outbox-dispatch', 'consumer-drain', 'event-queues-purge']));

    await owner.query('delete from net._http_response');
    await owner.query(
      `insert into net._http_response (id, status_code, timed_out, error_msg, content, created) values
         (1, 200, false, null, '{}', now() - interval '3 minutes'), (2, 401, false, null, $1, now() - interval '2 minutes'), (3, 401, false, null, $1, now() - interval '1 minute'),
         (4, null, true, 'Timeout of 5000 ms reached. Total time: 5000.1 ms', null, now()), (5, null, true, 'Timeout of 5000 ms reached. Total time: 5001.9 ms', null, now())`,
      [`{"detail": "${id(1)}"}`],
    );
    expect((await read(answers)).map((r) => [r['status_code'], r['error'], r['answers']])).toEqual([
      [null, 'Timeout of 5000 ms reached', '2'], [401, null, '2'], [200, null, '1'],
    ]);
  });
});
