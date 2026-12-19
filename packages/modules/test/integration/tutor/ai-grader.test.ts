import { readFileSync } from 'node:fs';
import { createBedrock, type Send } from '@qmath/ai-core';
import { signConsumerToken } from '@qmath/events';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { ModuleDb } from '../../../src/db.js';
import { createAiGradingConsumer } from '../../../src/tutor/ai-grader/index.js';
import type { Bucket } from '../../../src/tutor/ai-grader/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { SECRET, SYSTEM, event, id, named, outbox, seedPools } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const ATTEMPT = id(2);
const HAIKU = 'eu.anthropic.claude-haiku-5-5';
const BIG = 1_000_000_000;
const VERDICT = JSON.stringify({ score: 3, confidence: 0.9, finalAnswerCorrect: true, steps: [{ step: '$2x$', correct: true, comment: 'Rätt.' }], feedback: 'Bra.' });

/** A local database older than the PENDING_AI migrations gets them inside the rolled-back transaction; CI applies every migration. */
async function ensurePendingAi(owner: pg.Client) {
  const dir = new URL('../../../../../supabase/migrations/', import.meta.url);
  if (!(await owner.query<{ t: string | null }>(`select to_regclass('tutor.pending_ai_grading')::text as t`)).rows[0]?.t) {
    await owner.query(readFileSync(new URL('20261214100100_tutor_pending_ai.sql', dir), 'utf8'));
  }
  await owner.query(readFileSync(new URL('20261218110000_tutor_pending_ai_premium_tier.sql', dir), 'utf8'));
  const has = async (table: string, column: string) =>
    (await owner.query(`select 1 from information_schema.columns where table_schema = 'tutor' and table_name = $1 and column_name = $2`, [table, column])).rows.length > 0;
  if (!(await has('reservations', 'kind'))) await owner.query(readFileSync(new URL('20261218110100_tutor_reservation_kind.sql', dir), 'utf8'));
  if (!(await has('pending_ai_grading', 'daily_redrives'))) await owner.query(readFileSync(new URL('20261221110000_tutor_grading_retry_window.sql', dir), 'utf8'));
}

/** @qmath/ai-core's real client (eu. check, breakers opening after one failure) over a fake Converse transport. */
function fakeBedrock(answer: () => string | Error = () => VERDICT) {
  const sent: string[] = [];
  const send: Send = async (command) => {
    const modelId = (command.input as { modelId: string }).modelId;
    sent.push(modelId);
    const out = answer();
    if (out instanceof Error) throw out;
    return { output: { message: { role: 'assistant', content: [{ text: out }] } }, stopReason: 'end_turn', usage: { inputTokens: 1_000, outputTokens: 200, totalTokens: 1_200 } };
  };
  return { sent, bedrock: createBedrock({ send, breaker: { failureThreshold: 1, openMs: 60_000 } }) };
}

function grader(db: ModuleDb, bedrock: ReturnType<typeof fakeBedrock>['bedrock']) {
  const objects: Record<Bucket, Record<string, string>> = {
    'exam-artifacts': { [`${A}/${ATTEMPT}/${id(3)}.json`]: '{"steps":["2x"]}' },
    'content-assets': { [`grading-packs/${id(3)}/1.json`]: '{"rubric":"..."}' },
  };
  const feedback: string[] = [];
  const consume = createAiGradingConsumer({
    db, bedrock, secrets: () => ({ current: SECRET }),
    store: { read: async (bucket, key) => objects[bucket][key], writeFeedback: async (key) => void feedback.push(key) },
  });
  const request = () =>
    new Request('https://qmath.test/api/internal/consumers/tutor', {
      method: 'POST',
      headers: { authorization: `Bearer ${signConsumerToken('tutor', SECRET, Math.floor(Date.now() / 1000))}` },
    });
  return { feedback, consume: async () => (await consume(request())).body };
}

const requested = (eventId: string) =>
  event(
    'ai.grading.requested',
    {
      requestId: id(4), attemptId: ATTEMPT, userId: A, tier: 'premium',
      items: [{ questionId: id(3), answerS3Key: `${A}/${ATTEMPT}/${id(3)}.json`, gradingPackKey: `grading-packs/${id(3)}/1.json`, maxScore: 4 }],
    },
    { eventId },
  );

const enqueue = (owner: pg.Client, envelope: object) => owner.query(`select pgmq.send('tutor_ai_grading', $1::jsonb)`, [JSON.stringify(envelope)]);

const accounting = async (owner: pg.Client) =>
  (
    await owner.query(
      `select (select coalesce(sum(graded), 0)::int from tutor.usage_counters where user_id = $1 and period = 'month') as graded,
              (select coalesce(sum(reserved_micros), 0)::int from tutor.spend_pools where month = date_trunc('month', now())::date) as reserved,
              (select array_agg(status order by created_at, reservation_id) from tutor.reservations where user_id = $1) as reservations`,
      [A],
    )
  ).rows[0];

describe.skipIf(url === undefined)('AI grader against Postgres', () => {
  it('grades once per event, counts the answer against the quota and settles the spend', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await seedPools(owner, { free: BIG, paid: BIG });
      const fake = fakeBedrock();
      const { consume, feedback } = grader(dbFor('tutor'), fake.bedrock);
      const e = requested(id(10));
      await enqueue(owner, e);
      await enqueue(owner, e);

      expect(await consume()).toMatchObject({ read: 2, handled: 1, duplicate: 1, failed: 0 });
      expect(fake.sent).toEqual([HAIKU]);
      expect(feedback).toEqual([`${A}/${ATTEMPT}/${id(3)}.feedback.json`]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([
        expect.objectContaining({ status: 'COMPLETED', modelPath: 'haiku', items: [expect.objectContaining({ score: 3, provisional: false })] }),
      ]);
      expect(await accounting(owner)).toEqual({ graded: 1, reserved: 0, reservations: ['settled'] });
      expect((await owner.query('select kind, units from tutor.reservations where user_id = $1', [A])).rows).toEqual([{ kind: 'grading', units: 1 }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_tutor_ai_grading')).rows).toEqual([{ n: 0 }]);
    } finally {
      await rollback();
    }
  });

  it('parks a premium request after the cap cut-off, then grades it once the re-drive sends it back', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await seedPools(owner, { free: 1_000, paid: 1_000, freeUsed: 1_000, paidUsed: 1_000 });
      const fake = fakeBedrock();
      const { consume } = grader(db, fake.bedrock);
      await enqueue(owner, requested(id(11)));

      expect(await consume()).toMatchObject({ read: 1, handled: 1 });
      expect(fake.sent).toEqual([]);
      expect((await owner.query('select request_id, tier from tutor.pending_ai_grading')).rows).toEqual([{ request_id: id(4), tier: 'paid' }]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([expect.objectContaining({ status: 'PENDING_AI', items: [] })]);

      await owner.query(`update tutor.spend_pools set cap_micros = $1 where month = date_trunc('month', now())::date`, [BIG]);
      expect(await db.run(SYSTEM, async (tx) => (await tx.query<{ n: number }>('select tutor.redrive_pending_ai() as n')).rows[0]?.n)).toBe(1);
      expect(await consume()).toMatchObject({ read: 1, handled: 1 });
      expect(fake.sent).toEqual([HAIKU]);
      expect((await owner.query('select 1 from tutor.pending_ai_grading')).rows).toEqual([]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([
        expect.objectContaining({ status: 'PENDING_AI' }),
        expect.objectContaining({ status: 'COMPLETED' }),
      ]);
    } finally {
      await rollback();
    }
  });

  it('a Bedrock outage leaves the request queued, settles the worst case without counting the answer, and stops reading while the breaker is open', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await seedPools(owner, { free: BIG, paid: BIG });
      const fake = fakeBedrock(() => named('InternalServerException'));
      const { consume } = grader(dbFor('tutor'), fake.bedrock);
      await enqueue(owner, requested(id(12)));

      expect(await consume()).toMatchObject({ read: 1, failed: 1 });
      // Bedrock may have charged: the cap keeps the reserved worst case, and the retry counts the answer again.
      expect(await accounting(owner)).toMatchObject({ graded: 0, reserved: 0, reservations: ['settled'] });
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_tutor_ai_grading')).rows).toEqual([{ n: 1 }]);
      await owner.query('update pgmq.q_tutor_ai_grading set vt = now()');
      expect(await consume()).toMatchObject({ read: 0 });
    } finally {
      await rollback();
    }
  });

  it('a save that dies commits neither the grade nor the spend; the retry grades once and the sweep settles the abandoned reservation', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await seedPools(owner, { free: BIG, paid: BIG });
      const db = dbFor('tutor');
      let crashes = 1;
      // The save transaction dies at its outbox insert once, as a crash after the model call would.
      const flaky: ModuleDb = {
        ...db,
        run: (actor, fn) =>
          db.run(actor, (tx) =>
            fn({
              query: <R extends object>(text: string, values?: readonly unknown[]) =>
                text.includes('.outbox') && crashes-- > 0 ? Promise.reject(new Error('connection lost')) : tx.query<R>(text, values),
            }),
          ),
      };
      const fake = fakeBedrock();
      const { consume } = grader(flaky, fake.bedrock);
      await enqueue(owner, requested(id(15)));

      expect(await consume()).toMatchObject({ read: 1, failed: 1 });
      expect(await accounting(owner)).toMatchObject({ graded: 1, reservations: ['reserved'] });
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([]);

      await owner.query('update pgmq.q_tutor_ai_grading set vt = now()');
      expect(await consume()).toMatchObject({ read: 1, handled: 1 });
      expect(fake.sent).toEqual([HAIKU, HAIKU]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([expect.objectContaining({ status: 'COMPLETED' })]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_tutor_ai_grading')).rows).toEqual([{ n: 0 }]);

      await owner.query(`update tutor.reservations set created_at = now() - interval '11 minutes' where status = 'reserved'`);
      await owner.query('select tutor.sweep_reservations()');
      expect(await accounting(owner)).toEqual({ graded: 1, reserved: 0, reservations: ['settled', 'settled'] });
    } finally {
      await rollback();
    }
  });

  it('parks a request that still fails on its 5th read as PENDING_AI, never in the dead-letter queue', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await owner.query('delete from pgmq.q_tutor_ai_grading_dlq');
      await seedPools(owner, { free: BIG, paid: BIG });
      const fake = fakeBedrock(() => named('InternalServerException'));
      const { consume } = grader(dbFor('tutor'), fake.bedrock);
      await enqueue(owner, requested(id(13)));
      await owner.query('update pgmq.q_tutor_ai_grading set read_ct = 4');

      expect(await consume()).toMatchObject({ read: 1, handled: 1, failed: 0 });
      expect((await owner.query('select request_id, reason, daily_redrives from tutor.pending_ai_grading')).rows).toEqual([
        { request_id: id(4), reason: 'error', daily_redrives: 0 },
      ]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
      expect((await owner.query('select (select count(*) from pgmq.q_tutor_ai_grading)::int as q, (select count(*) from pgmq.q_tutor_ai_grading_dlq)::int as dlq')).rows)
        .toEqual([{ q: 0, dlq: 0 }]);
    } finally {
      await rollback();
    }
  });

  it('reports QUOTA_EXCEEDED once the 7th daily re-drive still finds no budget', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      await ensurePendingAi(owner);
      await owner.query('delete from pgmq.q_tutor_ai_grading');
      await seedPools(owner, { free: 1_000, paid: 1_000, freeUsed: 1_000, paidUsed: 1_000 });
      const fake = fakeBedrock();
      const { consume } = grader(db, fake.bedrock);
      await enqueue(owner, requested(id(14)));
      expect(await consume()).toMatchObject({ handled: 1 });

      const daily = () => db.run(SYSTEM, async (tx) => (await tx.query<{ n: number }>('select tutor.redrive_pending_ai_daily() as n')).rows[0]?.n);
      for (let day = 1; day <= 7; day++) {
        await owner.query(`update tutor.pending_ai_grading set last_redriven_at = now() - interval '1 day'`);
        expect(await daily()).toBe(1);
        expect(await consume()).toMatchObject({ read: 1, handled: 1 });
      }
      expect(fake.sent).toEqual([]);
      expect((await owner.query('select 1 from tutor.pending_ai_grading')).rows).toEqual([]);
      expect(await outbox(owner, 'ai.grading.completed', id(4), 'requestId')).toEqual([
        expect.objectContaining({ status: 'PENDING_AI' }),
        expect.objectContaining({ status: 'QUOTA_EXCEEDED', items: [] }),
      ]);
    } finally {
      await rollback();
    }
  });
});
