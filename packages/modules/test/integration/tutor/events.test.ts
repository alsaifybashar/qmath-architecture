import { readFileSync, readdirSync } from 'node:fs';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { SYSTEM, call, consumerFor, emptyQueue, event, id, outbox, seedConversation, seedPools, send, tokenFor, tutorApi } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const B = id(2);
const LESSON = id(3);
const inHour = () => new Date(Math.floor(Date.now() / 1000) * 1000 + 3_600_000).toISOString();
const create = { contextType: 'lesson', contextId: LESSON, locale: 'sv' };

/** A local database older than the PENDING_AI migration gets it inside the rolled-back transaction; CI applies every migration. */
async function ensurePendingAi(owner: pg.Client) {
  if ((await owner.query<{ t: string | null }>(`select to_regclass('tutor.pending_ai_grading')::text as t`)).rows[0]?.t) return;
  await owner.query(readFileSync(new URL('../../../../../supabase/migrations/20261214100100_tutor_pending_ai.sql', import.meta.url), 'utf8'));
}

const park = (owner: pg.Client, pendingId: string, envelope: object) =>
  owner.query('insert into tutor.pending_ai_grading (pending_id, envelope) values ($1, $2)', [pendingId, JSON.stringify(envelope)]);

describe.skipIf(url === undefined)('tutor consumer against Postgres', () => {
  it('locks the tutor during an exam, keeps its own tier copy with a time guard, and is idempotent, tombstone-aware and dead-letters poison', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      const { consume } = consumerFor(db);
      const api = tutorApi(db);
      await emptyQueue(owner);
      await owner.query('insert into tutor.tombstones (user_id) values ($1)', [B]);
      const started = event('exam.started', { userId: A, attemptId: id(10), deadline: inHour() }, { eventId: id(50) });
      const sub = (tier: 'free' | 'premium', at: number) => event('subscription.changed', { userId: A, tier, status: 'active', stripeEventCreated: at });
      const poison = { ...event('exam.started', { userId: A }), data: { userId: A } };
      for (const e of [started, started, sub('premium', 1_800_000_200), sub('free', 1_800_000_100), event('subscription.changed', { userId: B }), poison]) await send(owner, e);

      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect((await consume()).body).toEqual({ read: 6, handled: 3, duplicate: 1, tombstoned: 1, ignored: 0, 'dead-lettered': 1, failed: 0 });
      expect((await owner.query('select user_id, tier from tutor.tier_projection where user_id = any ($1)', [[A, B]])).rows).toEqual([{ user_id: A, tier: 'paid' }]);
      const dlq = await owner.query(`select headers ->> 'dlq-reason' as reason from pgmq.q_tutor_events_dlq where message -> 'meta' ->> 'eventId' = $1`, [poison.meta.eventId]);
      expect(dlq.rows).toEqual([{ reason: 'invalid-detail' }]);

      await expect(call(api.createConversation, '/conversations', { token: tokenFor(A), body: create })).rejects.toMatchObject({ status: 423, code: 'IN_EXAM' });
      await send(owner, event('exam.submitted', { userId: A, attemptId: id(10), submittedAt: new Date(Date.now() - 60_000).toISOString() }));
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect((await call(api.createConversation, '/conversations', { token: tokenFor(A), body: create })).status).toBe(201);
    } finally {
      await rollback();
    }
  });

  it('exports the user’s rows (not on replay), then erases them with their outbox, tombstones the user and acknowledges', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      const { consume, written } = consumerFor(db);
      await emptyQueue(owner);
      await seedConversation(owner, A, id(10), LESSON);
      await owner.query(`insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed) values ($1, $2, $3, 'tutor', 'svar')`, [id(11), id(10), A]);
      await owner.query(`insert into tutor.tier_projection (user_id, tier, source_event_at) values ($1, 'paid', now())`, [A]);
      await call(tutorApi(db).giveFeedback, `/messages/${id(11)}/feedback`, { token: tokenFor(A), body: { rating: 'helpful' }, params: { messageId: id(11) } });
      expect(await outbox(owner, 'tutor.feedback.given', A)).toHaveLength(1);

      const exportId = id(60);
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: exportId }), { 'replay-name': 'tut-11-replay' });
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect(written).toEqual([]);
      await send(owner, event('user.export.requested', { userId: A, exportRequestId: exportId }));
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect(written.map((w) => w.key)).toEqual([`staging/${exportId}/tutor.json`]);
      expect(JSON.parse(written[0]?.body ?? '{}')).toMatchObject({ module: 'tutor', conversations: [{ conversation_id: id(10) }], messages: [{ message_id: id(11) }], tier: { tier: 'paid' } });
      expect(await outbox(owner, 'gdpr.export.part.ready', exportId, 'exportRequestId')).toEqual([
        { exportRequestId: exportId, module: 'tutor', s3Key: `staging/${exportId}/tutor.json`, bytes: Buffer.byteLength(written[0]?.body ?? '') },
      ]);

      const erasureRequestId = id(61);
      await send(owner, event('user.deleted', { userId: A, erasureRequestId }));
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
      const left = await owner.query(
        `select (select count(*)::int from tutor.conversations where user_id = $1) + (select count(*)::int from tutor.messages where user_id = $1)
              + (select count(*)::int from tutor.tier_projection where user_id = $1) as rows,
                (select count(*)::int from tutor.tombstones where user_id = $1) as tombstone`,
        [A],
      );
      expect(left.rows[0]).toEqual({ rows: 0, tombstone: 1 });
      expect(await outbox(owner, 'tutor.feedback.given', A)).toEqual([]);
      expect(await outbox(owner, 'gdpr.erasure.completed', A)).toEqual([
        expect.objectContaining({ erasureRequestId, userId: A, module: 'tutor', deletedCounts: expect.objectContaining({ conversations: 1, messages: 1, outbox: 1 }) }),
      ]);

      await send(owner, event('subscription.changed', { userId: A }));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1 });
    } finally {
      await rollback();
    }
  });

  it('re-drives parked grading requests only while the tier pool has headroom and never for a tombstoned user', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await owner.query('insert into tutor.tombstones (user_id) values ($1)', [B]);
      for (const [n, userId] of [[70, A], [71, B]] as const) await park(owner, id(n), event('ai.grading.requested', { userId, requestId: id(n + 10), tier: 'free' }));
      const redrive = () => db.run(SYSTEM, async (tx) => (await tx.query<{ n: number }>('select tutor.redrive_pending_ai() as n')).rows[0]?.n);

      await seedPools(owner, { free: 1_000, paid: 1_000, freeUsed: 1_000 });
      expect(await redrive()).toBe(0);
      await owner.query(`update tutor.spend_pools set cap_micros = 2000 where month = date_trunc('month', now())::date and tier = 'free'`);
      expect(await redrive()).toBe(1);
      expect(await redrive()).toBe(0);
      const queued = await owner.query(`select message -> 'data' ->> 'userId' as u from pgmq.q_tutor_ai_grading`);
      expect(queued.rows).toEqual([{ u: A }]);
    } finally {
      await rollback();
    }
  });

  // Bug: ai.grading.requested carries tier free|premium (events.md, contracts primitives.tier), but the generated
  // tutor.pending_ai_grading.tier column only accepts free|paid, so a premium request cannot be parked.
  it.fails('parks a contract-valid premium ai.grading.requested', async () => {
    const { owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensurePendingAi(owner);
      await park(owner, id(72), event('ai.grading.requested', { userId: A, requestId: id(82), tier: 'premium' }));
    } finally {
      await rollback();
    }
  });

  // Bug: tutorPrivacy.erase (TUT-09) predates tutor.pending_ai_grading (TUT-06a) and leaves the user's parked requests;
  // only the nightly purge removes them, after gdpr.erasure.completed has already been sent. Export misses them too.
  it.fails('user.deleted erases the user’s parked grading requests', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('tutor'));
      await ensurePendingAi(owner);
      await emptyQueue(owner);
      await park(owner, id(73), event('ai.grading.requested', { userId: A, requestId: id(83), tier: 'free' }));
      await send(owner, event('user.deleted', { userId: A, erasureRequestId: id(62) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect((await owner.query('select 1 from tutor.pending_ai_grading where user_id = $1', [A])).rows).toEqual([]);
    } finally {
      await rollback();
    }
  });
});

describe('a tutor outage cannot block lessons or exams', () => {
  it('neither exams nor content imports the tutor module or the Bedrock client', () => {
    for (const module of ['exams', 'content']) {
      const dir = new URL(`../../../src/${module}/`, import.meta.url);
      const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) expect(readFileSync(new URL(f, dir), 'utf8')).not.toMatch(/(from|import\() *['"](@qmath\/ai-core|@qmath\/modules\/tutor|[./]+\/tutor\/)/);
    }
  });
});
