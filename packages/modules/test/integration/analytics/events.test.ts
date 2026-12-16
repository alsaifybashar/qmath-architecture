import { eventFixtures } from '@qmath/contracts/events';
import { assertPublishable, buildEnvelope, REPLAY_HEADER } from '@qmath/events';
import { ulid } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { contractErrors } from '../../../src/analytics/api/contract.test-helper.js';
import { dailyAggregate } from '../../../src/analytics/daily-aggregate/aggregate.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { analyticsApi, call, consent, consumerFor, corr, emptyQueue, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const DAY_MS = 86_400_000;
const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, s));

const lesson = (userId: string) =>
  buildEnvelope('content', 'lesson.completed', { ...eventFixtures['lesson.completed'].data, userId }, corr);
const learning = (userId: string) => [
  lesson(userId),
  buildEnvelope('exams', 'exercise.attempted', { ...eventFixtures['exercise.attempted'].data, userId }, corr),
  buildEnvelope('exams', 'exam.graded', { ...eventFixtures['exam.graded'].data, userId }, corr),
  buildEnvelope('tutor', 'tutor.question.answered', { ...eventFixtures['tutor.question.answered'].data, userId }, corr),
];

const giveConsent = (owner: pg.Client, userIds: string[]) =>
  owner.query(
    `insert into analytics.consent (user_id, analytics, device_signals, policy_version, source_event_at)
     select u, true, false, 'it-1', now() from unnest($1::text[]) u`,
    [userIds],
  );

async function outbox(owner: pg.Client, type: string) {
  const { rows } = await owner.query<{ envelope: unknown }>(`select envelope from analytics.outbox where detail_type = $1 order by created_at, event_id`, [type]);
  return rows.map((r) => assertPublishable('analytics', r.envelope).data);
}

describe.skipIf(url === undefined)('analytics consumer against Postgres', () => {
  it('applies consent with a time guard, once per eventId, drops tombstoned users and dead-letters poison', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('analytics'), NOW_MS);
      await emptyQueue(owner);
      const [a, b] = [ulid(), ulid()];
      await owner.query('insert into analytics.tombstones (user_id) values ($1)', [b]);
      const newer = consent(a, true, at(2), '01JTESTANA09C0NSENTEVENT01');
      const poison = { ...consent(a, false, at(3)), data: { ...newer.data, analytics: 'yes' } };
      for (const e of [newer, consent(a, false, at(1)), newer, consent(b, true, at(2)), poison]) await send(owner, e);

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ read: 5, handled: 2, duplicate: 1, tombstoned: 1, ignored: 0, 'dead-lettered': 1, failed: 0 });
      const { rows } = await owner.query('select user_id, analytics from analytics.consent where user_id = any ($1)', [[a, b]]);
      expect(rows).toEqual([{ user_id: a, analytics: true }]);
      const dlq = await owner.query(`select headers ->> 'dlq-reason' as reason from pgmq.q_analytics_events_dlq where message -> 'meta' ->> 'eventId' = $1`, [
        poison.meta.eventId,
      ]);
      expect(dlq.rows).toEqual([{ reason: 'invalid-detail' }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_analytics_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('moves a message read more than 5 times to analytics_events_dlq instead of handling it', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('analytics'), NOW_MS);
      await emptyQueue(owner);
      const e = consent(ulid(), true, at(1));
      await send(owner, e);
      await owner.query('update pgmq.q_analytics_events set read_ct = 5');
      expect((await consume()).body).toMatchObject({ read: 0, handled: 0 });
      const dlq = await owner.query(`select headers ->> 'dlq-read-ct' as n from pgmq.q_analytics_events_dlq where message -> 'meta' ->> 'eventId' = $1`, [
        e.meta.eventId,
      ]);
      expect(dlq.rows).toEqual([{ n: '6' }]);
      expect((await owner.query('select 1 from analytics.consent where user_id = $1', [e.data.userId])).rows).toHaveLength(0);
    } finally {
      await rollback();
    }
  });

  it('stores learning events as pseudonymous facts only with consent, once per eventId', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('analytics'), NOW_MS);
      await emptyQueue(owner);
      const [a, noConsent] = [ulid(), ulid()];
      await giveConsent(owner, [a]);
      const events = learning(a);
      for (const e of [...events, events[0], lesson(noConsent)]) await send(owner, e as object);
      expect((await consume()).body).toMatchObject({ read: 6, handled: 5, duplicate: 1, failed: 0, 'dead-lettered': 0 });

      const { rows } = await owner.query<{ event_id: string; name: string; props: Record<string, unknown> }>(
        `select e.event_id, e.name, e.props, e.category, e.session_id from analytics.events_raw e
           join analytics.pseudonyms p using (pseudo_id) where p.user_id = $1 order by e.event_id`,
        [a],
      );
      expect(rows.map((r) => r.event_id)).toEqual(events.map((e) => e.meta.eventId).sort());
      expect(rows.map((r) => r.name).sort()).toEqual(['exam.graded', 'exercise.attempted', 'lesson.completed', 'tutor.question.answered']);
      expect(rows).toContainEqual(expect.objectContaining({ category: 'learning', session_id: null }));
      // The IDs that link a fact back to the user in another module never reach analytics.
      for (const r of rows) for (const k of ['userId', 'attemptId', 'conversationId', 'messageId', 'contextId']) expect(r.props).not.toHaveProperty(k);
      const leaks = await owner.query(`select count(*)::int as n from analytics.events_raw e where e::text like '%' || $1 || '%'`, [a]);
      expect(leaks.rows[0]).toEqual({ n: 0 });
      expect((await owner.query('select 1 from analytics.pseudonyms where user_id = $1', [noConsent])).rows).toHaveLength(0);
    } finally {
      await rollback();
    }
  });

  it('builds daily activity and k >= 10 aggregates from facts, without erased users, and a rerun gives the same rows', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('analytics');
      const { consume } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from analytics.events_raw');
      const users = Array.from({ length: 11 }, () => ulid());
      const [a, erased] = [users[0] as string, users[10] as string];
      await giveConsent(owner, users);
      for (const e of [...learning(a), ...users.slice(1).map((u) => lesson(u))]) await send(owner, e as object);
      expect((await consume()).body).toMatchObject({ handled: 14, failed: 0 });
      // Tombstoned after its fact was stored: the aggregate must skip it, leaving exactly 10 learners.
      await owner.query('insert into analytics.tombstones (user_id) values ($1)', [erased]);

      const { rows: clock } = await owner.query<{ ms: string; day: string }>(
        `select (extract(epoch from now()) * 1000)::bigint as ms, (now() at time zone 'utc')::date::text as day`,
      );
      const { ms, day } = clock[0] as { ms: string; day: string };
      const run = () => dailyAggregate(db, { now: Number(ms) + DAY_MS, days: 1 });
      expect(await run()).toEqual({ done: [{ day, learners: 10, topics: 0, aggregates: 3 }], failed: [] });

      const activity = await owner.query(
        `select d.lessons_completed, d.exercises_attempted, d.exams_graded, d.tutor_questions, d.active_seconds > 0 as active
           from analytics.daily_activity d join analytics.pseudonyms p using (pseudo_id) where p.user_id = $1 and d.day = $2`,
        [a, day],
      );
      expect(activity.rows).toEqual([{ lessons_completed: 1, exercises_attempted: 1, exams_graded: 1, tutor_questions: 1, active: true }]);
      const aggregates = async () =>
        (await owner.query(`select metric, value::int, subjects from analytics.daily_aggregates where day = $1 order by metric`, [day])).rows;
      // Metrics only one learner reached (exams, tutor, exercises) stay out: k-anonymity.
      expect(await aggregates()).toEqual([
        { metric: 'active_learners', value: 10, subjects: 10 },
        { metric: 'active_seconds', value: expect.any(Number), subjects: 10 },
        { metric: 'lessons_completed', value: 10, subjects: 10 },
      ]);
      const before = await aggregates();
      await run();
      expect(await aggregates()).toEqual(before);
    } finally {
      await rollback();
    }
  });

  it('exports the user’s analytics part, skips the Storage write on replay and fails closed while Storage is down', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('analytics');
      const { consume, written } = consumerFor(db, NOW_MS);
      await emptyQueue(owner);
      const a = ulid();
      await giveConsent(owner, [a]);
      await send(owner, lesson(a));
      await consume();
      const exportReq = (id: string) => buildEnvelope('profile', 'user.export.requested', { exportRequestId: id, userId: a }, corr);

      await send(owner, exportReq('exp_anl09_1'));
      await send(owner, exportReq('exp_anl09_replayed'), { [REPLAY_HEADER]: 'anl09-replay' });
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2, failed: 0 });
      expect(written.map((w) => w.key)).toEqual(['staging/exp_anl09_1/analytics.json']);
      const part = JSON.parse(written[0]?.body ?? '{}') as Record<string, unknown>;
      expect(part).toMatchObject({ module: 'analytics', pseudoId: expect.any(String), consent: { analytics: true }, events: [{ name: 'lesson.completed' }] });
      expect(await outbox(owner, 'gdpr.export.part.ready')).toEqual([
        { exportRequestId: 'exp_anl09_1', module: 'analytics', s3Key: 'staging/exp_anl09_1/analytics.json', bytes: Buffer.byteLength(written[0]?.body ?? '') },
      ]);

      const down = consumerFor(db, NOW_MS, async () => Promise.reject(new Error('storage unavailable')));
      await send(owner, exportReq('exp_anl09_down'));
      expect((await down.consume()).body).toMatchObject({ read: 1, handled: 0, failed: 1 });
      expect(await outbox(owner, 'gdpr.export.part.ready')).toHaveLength(1);
      // Not archived: it stays on the queue for a retry after the visibility timeout.
      expect((await owner.query('select count(*)::int as n from pgmq.q_analytics_events')).rows[0]).toEqual({ n: 1 });
    } finally {
      await rollback();
    }
  });

  it('erases on user.deleted, reports gdpr.erasure.completed, and drops the user’s later events and beacons', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('analytics');
      const { consume } = consumerFor(db, NOW_MS);
      const { api } = analyticsApi(db, NOW_MS);
      await emptyQueue(owner);
      const s = await signIn(owner, NOW_MS, 'anl09-erase');
      await giveConsent(owner, [s.uid]);
      const beacon = { events: [{ name: 'lesson.viewed', ts: new Date(NOW_MS).toISOString(), category: 'analytics', sessionId: 's', props: {} }] };
      expect((await call(api.ingestEvents, '/events', { token: s.token(), key: '01JTESTANA09KEYERASE000001', body: beacon })).body).toEqual({
        accepted: 1,
        dropped: 0,
      });
      await send(owner, lesson(s.uid));
      await consume();

      const deleted = buildEnvelope('profile', 'user.deleted', { ...eventFixtures['user.deleted'].data, userId: s.uid, erasureRequestId: 'ers_anl09' }, corr);
      await send(owner, deleted);
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      expect(await outbox(owner, 'gdpr.erasure.completed')).toEqual([
        {
          erasureRequestId: 'ers_anl09',
          userId: s.uid,
          module: 'analytics',
          deletedCounts: { events_raw: 2, daily_activity: 0, ux_funnel: 0, tutor_topics: 0, pseudonyms: 1, consent: 1, idempotency_keys: 1, outbox: 0 },
        },
      ]);
      const left = await owner.query(
        `select (select count(*)::int from analytics.pseudonyms where user_id = $1) as pseudonyms,
                (select count(*)::int from analytics.consent where user_id = $1) as consent,
                (select count(*)::int from analytics.idempotency_keys where user_id = $1) as keys,
                (select count(*)::int from analytics.tombstones where user_id = $1) as tombstones`,
        [s.uid],
      );
      expect(left.rows[0]).toEqual({ pseudonyms: 0, consent: 0, keys: 0, tombstones: 1 });

      await send(owner, lesson(s.uid));
      await send(owner, consent(s.uid, true, at(9)));
      expect((await consume()).body).toMatchObject({ read: 2, tombstoned: 2, handled: 0 });
      expect((await call(api.ingestEvents, '/events', { token: s.token(), body: beacon })).body).toEqual({ accepted: 0, dropped: 1 });
      expect((await owner.query('select 1 from analytics.pseudonyms where user_id = $1', [s.uid])).rows).toHaveLength(0);
    } finally {
      await rollback();
    }
  });

  // shortcut: sends config.deployed on analytics_events, where the consumer reads it today; move it to analytics_config when ADR-0046 is built.
  it('config.deployed puts the ingest routes in 503 MAINTENANCE, an older one does not undo it, and health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('analytics');
      const { consume } = consumerFor(db, NOW_MS);
      const { api } = analyticsApi(db, NOW_MS);
      await emptyQueue(owner);
      await owner.query('delete from analytics.maintenance_state');
      const deployed = (version: string, modules: 'analytics'[], s: number) =>
        buildEnvelope('admin', 'config.deployed', { profile: 'maintenance', version, modulesInMaintenance: modules }, { ...corr, occurredAt: at(s) });
      await send(owner, deployed('it-2', ['analytics'], 2));
      await send(owner, deployed('it-1', [], 1));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });

      const s = await signIn(owner, NOW_MS, 'anl09-maint');
      const body = { events: [{ name: 'x', ts: new Date(NOW_MS).toISOString(), category: 'essential', sessionId: 's', props: {} }] };
      await expect(call(api.ingestEvents, '/events', { token: s.token(), body })).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      await expect(call(api.ingestAnonymousEvents, '/anonymous-events', { body: { events: [{ name: 'x', ts: body.events[0]?.ts, props: {} }] } })).rejects.toMatchObject({
        status: 503,
        code: 'MAINTENANCE',
      });
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'analytics', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
