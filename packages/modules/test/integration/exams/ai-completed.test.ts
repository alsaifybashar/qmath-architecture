import { assertPublishable } from '@qmath/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { applyAiGradingCompleted } from '../../../src/exams/ai-grading/index.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const USER = '01JTESTEXAMSA1RESV1T000001';
const TEMPLATE = '01JTESTEXAMSA1RESV1TTP0001';
const COURSE = '01JTESTEXAMSA1RESV1TC00001';
const ATTEMPT = '01JTESTEXAMSA1RESV1TA00001';
const REQUEST = '01JTESTEXAMSA1RESV1TR00001';
const Q = ['01JTESTEXAMSA1RESV1TQ00001', '01JTESTEXAMSA1RESV1TQ00002'];

const completed = (eventId: string) =>
  ({
    detailType: 'ai.grading.completed',
    source: 'qmath.tutor',
    meta: { eventId, correlationId: REQUEST },
    data: {
      requestId: REQUEST, attemptId: ATTEMPT, status: 'COMPLETED', modelPath: 'haiku', promptVersion: 'v1', inputTokens: 10, outputTokens: 10, costMicroUsd: 5,
      items: Q.map((questionId) => ({ questionId, score: 3, maxScore: 4, provisional: true, confidence: 0.8, feedbackS3Key: `${USER}/${ATTEMPT}/${questionId}.feedback.json` })),
    },
  }) as unknown as ConsumedEvent<'ai.grading.completed'>;

describe.skipIf(url === undefined)('ai.grading.completed against Postgres as qm_exams', () => {
  it('writes provisional grades, sends final exam.graded with pass from non-provisional scores only, and ignores a duplicate', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    const ctx = { tx, replayName: null, sideEffects: true } as HandlerContext;
    try {
      await client.query('begin');
      await client.query("select set_config('qm.actor', 'system', true)");
      await client.query(`insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count)
        values ($1, $2, 1, '{"en": "T", "sv": "T"}', 3600, 2)`, [TEMPLATE, COURSE]);
      await client.query(`insert into exams.attempts (attempt_id, user_id, template_id, mode, status, seed, deadline, submitted_at)
        values ($1, $2, $3, 'timed', 'SUBMITTED', 1, now(), now())`, [ATTEMPT, USER, TEMPLATE]);
      await client.query(`insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, max_score, status, ai_request_id)
        values ($1, $3, $2, 1, 0, 4, 'GRADING_AI', $5), ($1, $4, $2, 1, 1, 4, 'GRADING_AI', $5)`, [ATTEMPT, USER, Q[0], Q[1], REQUEST]);
      await client.query('set local role qm_exams');

      await applyAiGradingCompleted(completed('01JTESTEXAMSA1RESV1TE00001'), ctx);
      await applyAiGradingCompleted(completed('01JTESTEXAMSA1RESV1TE00002'), ctx);
      await client.query('reset role');

      const { rows: items } = await client.query(
        `select status, score, provisional, ai_feedback_key is not null as feedback from exams.attempt_items where attempt_id = $1 order by position`, [ATTEMPT],
      );
      expect(items).toEqual([
        { status: 'GRADED', score: '3', provisional: true, feedback: true },
        { status: 'GRADED', score: '3', provisional: true, feedback: true },
      ]);
      const { rows: events } = await client.query<{ envelope: unknown }>(
        `select envelope from exams.outbox where detail_type = 'exam.graded' and envelope -> 'data' ->> 'attemptId' = $1`, [ATTEMPT],
      );
      expect(events.map((e) => assertPublishable('exams', e.envelope).data)).toEqual([
        expect.objectContaining({ final: true, score: 6, maxScore: 8, passed: false, perTopic: [] }),
      ]);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
