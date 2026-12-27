import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { examsPrivacy } from '../../../src/exams/events/privacy.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const USER = '01JTESTEXAMSPR1VACY0000001';
const OTHER = '01JTESTEXAMSPR1VACY0000002';
const ATTEMPT = '01JTESTEXAMSATTEMPT0000001';
const QUESTION = '01JTESTEXAMSQVEST10N000001';

describe.skipIf(url === undefined)('examsPrivacy against Postgres as qm_exams', () => {
  it('exports every row class, then erases until no exams table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    try {
      await client.query('begin');
      await client.query("select set_config('qm.actor', 'system', true)");
      for (const user of [USER, OTHER]) {
        const attempt = user === USER ? ATTEMPT : '01JTESTEXAMSATTEMPT0000002';
        await client.query(`insert into exams.attempts (attempt_id, user_id, mode, seed, deadline) values ($1, $2, 'timed', 7, now())`, [attempt, user]);
        await client.query(`insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, answer, ai_feedback, params)
          values ($1, $2, $3, 1, 0, '{"value": "synthetic"}', '{"feedback": "synthetic AI feedback", "steps": []}',
            '{"stem": {"en": "synthetic question", "sv": "syntetisk fråga"}, "answer_key": "synthetic key", "solution": {"en": "synthetic solution"}}')`, [attempt, QUESTION, user]);
        await client.query(`insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
          values ($1, $2, $3, 1, '{"value": "synthetic"}')`, [user === USER ? '01JTESTEXAMSEXERC1SE000001' : '01JTESTEXAMSEXERC1SE000002', user, QUESTION]);
        await client.query(`insert into exams.entitlements (user_id, tier) values ($1, 'premium')`, [user]);
        await client.query(`insert into exams.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
          values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [user]);
        await client.query(`select pgmq.send('exams_ai_requests', $1::jsonb)`, [JSON.stringify({ attemptId: attempt, userId: user, kind: 'exam' })]);
        await client.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [
          JSON.stringify({ attemptId: attempt, userId: user, questionId: QUESTION, kind: 'exam' }),
        ]);
      }
      await client.query('set local role qm_exams');

      const exported = await examsPrivacy.export(tx, USER);
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }
      expect(JSON.stringify(exported)).not.toContain(OTHER);
      // ADR-0047: the AI step feedback is erased with the rows but left out of the export.
      expect(JSON.stringify(exported)).not.toContain('synthetic AI feedback');
      expect(exported).toMatchObject({ attemptItems: [{ question: { en: 'synthetic question', sv: 'syntetisk fråga' } }] });
      expect(JSON.stringify(exported)).not.toMatch(/synthetic (key|solution)/);

      const first = await examsPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({
        attempts: 1, attempt_items: 1, exercise_attempts: 1, entitlements: 1, idempotency_keys: 1, ai_request_queue: 1, symbolic_queue: 1,
      });
      const second = await examsPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);
      expect(await examsPrivacy.export(tx, USER)).toMatchObject({ attempts: [], attemptItems: [], entitlement: null, idempotencyKeys: [] });

      await client.query('reset role');
      // Outbox rows and the tombstone are eraseEventTraces' job (user.deleted handler); processed_events holds no user_id.
      const { rows: tables } = await client.query<{ t: string }>(
        `select table_name as t from information_schema.columns
          where table_schema = 'exams' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones')`,
      );
      expect(tables.length).toBeGreaterThanOrEqual(6);
      const count = async (t: string, user: string) =>
        (await client.query<{ n: number }>(`select count(*)::int as n from exams.${t} where user_id = $1`, [user])).rows[0]?.n ?? 0;
      for (const { t } of tables) {
        expect(await count(t, USER), t).toBe(0);
      }
      expect(await count('attempts', OTHER)).toBe(1);
      const queued = async (user: string) =>
        (await client.query<{ n: number }>(`select count(*)::int as n from pgmq.q_exams_symbolic where message ->> 'userId' = $1`, [user])).rows[0]?.n;
      expect(await queued(USER)).toBe(0);
      expect(await queued(OTHER)).toBe(1);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
