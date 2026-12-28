import { assertPublishable } from '@qmath/events';
import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { finalizeAttempt } from '../../../src/exams/repo/exams-repo.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const USER = '01JTESTEXAMSGRADED00000001';
const TEMPLATE = '01JTESTEXAMSGRADEDTP000001';
const COURSE = '01JTESTEXAMSGRADEDC0000001';
const TOPIC = '01JTESTEXAMSGRADEDT0P00001';
const Q = ['01JTESTEXAMSGRADEDQ0000001', '01JTESTEXAMSGRADEDQ0000002'];
const ATTEMPTS = ['01JTESTEXAMSGRADEDA0000001', '01JTESTEXAMSGRADEDA0000002'];

describe.skipIf(url === undefined)('finalizeAttempt against Postgres as qm_exams', () => {
  it('stores the result and writes exam.graded in the same transaction, final only once nothing is pending', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    try {
      await client.query('begin');
      await client.query("select set_config('qm.actor', 'system', true)");
      await client.query(`insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count)
        values ($1, $2, 1, '{"en": "T", "sv": "T"}', 3600, 2)`, [TEMPLATE, COURSE]);
      for (const q of Q) {
        await client.query(`insert into exams.question_bank (item_id, question_id, version, course_id, type, stem, answer_key, topic_ids, published_at)
          values ($1, $1, 1, $2, 'tf', '{"en": "Q", "sv": "Q"}', 'true', $3, now())`, [q, COURSE, [TOPIC]]);
      }
      for (const [n, attempt] of ATTEMPTS.entries()) {
        await client.query(`insert into exams.attempts (attempt_id, user_id, template_id, mode, status, seed, deadline, submitted_at, created_at)
          values ($1, $2, $3, 'timed', 'SUBMITTED', 1, now(), now(), now() - make_interval(mins => 60 - $4::int))`, [attempt, USER, TEMPLATE, n]);
        await client.query(`insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, max_score, status, score)
          values ($1, $2, $3, 1, 0, 2, 'GRADED', 2), ($1, $4, $3, 1, 1, 2, 'PENDING_SYMBOLIC', null)`, [attempt, Q[0], USER, Q[1]]);
      }
      // A practice attempt before them is not an earlier exam: attemptNo stays 2.
      await client.query(`insert into exams.attempts (attempt_id, user_id, template_id, mode, status, seed, deadline, submitted_at, created_at)
        values ('01JTESTEXAMSGRADEDA0000003', $1, $2, 'adaptive', 'SUBMITTED', 1, now(), now(), now() - interval '70 minutes')`, [USER, TEMPLATE]);
      await client.query('set local role qm_exams');
      const attempt = ATTEMPTS[1] as string;

      const partial = await finalizeAttempt(tx, USER, attempt, { correlationId: '01JTESTEXAMSGRADEDC0RR0001' });
      expect(partial).toMatchObject({ gradingStatus: 'PARTIAL', final: false, score: 2, maxScore: 4 });

      await client.query(`update exams.attempt_items set status = 'GRADED', score = 1 where attempt_id = $1 and question_id = $2`, [attempt, Q[1]]);
      await finalizeAttempt(tx, USER, attempt, { correlationId: '01JTESTEXAMSGRADEDC0RR0002' });
      // Nothing changed: no second final.
      await finalizeAttempt(tx, USER, attempt, { correlationId: '01JTESTEXAMSGRADEDC0RR0003' });
      await client.query('reset role');

      const { rows: events } = await client.query<{ envelope: unknown }>(
        `select envelope from exams.outbox where detail_type = 'exam.graded' and envelope -> 'data' ->> 'attemptId' = $1 order by created_at, event_id`,
        [attempt],
      );
      const data = events.map((e) => assertPublishable('exams', e.envelope).data);
      expect(data).toHaveLength(2);
      expect(data[0]).toMatchObject({ final: false, score: 2, maxScore: 4 });
      expect(data[1]).toMatchObject({
        userId: USER, templateId: TEMPLATE, courseId: COURSE, final: true, score: 3, maxScore: 4, passed: true, attemptNo: 2,
        perTopic: [{ topicId: TOPIC, score: 3, max: 4 }],
      });
      const { rows } = await client.query(`select grading_status, score, passed, graded_at is not null as graded from exams.attempts where attempt_id = $1`, [attempt]);
      expect(rows[0]).toEqual({ grading_status: 'COMPLETE', score: '3', passed: true, graded: true });
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
