import { assertPublishable } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { dispatchAiGrading } from '../../../src/exams/ai-grading/index.js';
import { rolledBackExamsDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres (the owner, for fixtures). Rolled back.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const USER = '01JTESTEXAMSA1D1SPATCH0001';
const ATTEMPT = '01JTESTEXAMSA1D1SPATCHA001';
const OPEN = '01JTESTEXAMSA1D1SPATCHA002';
const Q = ['01JTESTEXAMSA1D1SPATCHQ001', '01JTESTEXAMSA1D1SPATCHQ002', '01JTESTEXAMSA1D1SPATCHQ003'];

describe.skipIf(url === undefined)('dispatchAiGrading against Postgres as qm_exams', () => {
  it('requests each submitted AI item once, with the tier from the entitlement copy, and never an open attempt', async () => {
    const { db, owner, rollback } = await rolledBackExamsDb(url as string);
    try {
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [USER]);
      await owner.query(`insert into exams.attempts (attempt_id, user_id, mode, status, seed, deadline, submitted_at)
        values ($1, $3, 'timed', 'SUBMITTED', 1, now(), now()), ($2, $3, 'timed', 'ACTIVE', 1, now() + interval '1 hour', null)`, [ATTEMPT, OPEN, USER]);
      await owner.query(`insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, max_score, status, answer)
        values ($1, $3, $2, 3, 0, 5, 'GRADING_AI', '"because"'), ($1, $4, $2, 1, 1, 1, 'GRADED', 'true'), ($5, $3, $2, 3, 0, 5, 'GRADING_AI', '"x"')`,
        [ATTEMPT, USER, Q[0], Q[1], OPEN]);
      await owner.query("select set_config('qm.actor', '', true)");

      const writes = new Map<string, string>();
      expect(await dispatchAiGrading(db, { put: async (key, body) => void writes.set(key, body), deleteUser: async () => 0 })).toEqual({ requested: 1, items: 1, failed: 0 });
      expect([...writes.keys()]).toEqual([`${USER}/${ATTEMPT}/${Q[0]}.json`]);
      expect(JSON.parse(writes.get(`${USER}/${ATTEMPT}/${Q[0]}.json`) ?? '')).toEqual({ questionId: Q[0], answer: 'because' });
      // A second run finds nothing left to request.
      expect(await dispatchAiGrading(db, { put: async () => undefined, deleteUser: async () => 0 })).toEqual({ requested: 0, items: 0, failed: 0 });

      const { rows } = await owner.query<{ envelope: unknown }>(
        `select envelope from exams.outbox where detail_type = 'ai.grading.requested' and envelope -> 'data' ->> 'attemptId' = $1`, [ATTEMPT],
      );
      expect(rows).toHaveLength(1);
      const data = assertPublishable('exams', rows[0]?.envelope).data as { requestId: string };
      expect(data).toMatchObject({
        kind: 'exam', userId: USER, tier: 'premium',
        items: [{ questionId: Q[0], answerS3Key: `${USER}/${ATTEMPT}/${Q[0]}.json`, gradingPackKey: `grading-packs/${Q[0]}/3.json`, maxScore: 5 }],
      });
      const { rows: items } = await owner.query(`select question_id, ai_request_id from exams.attempt_items where user_id = $1 order by attempt_id, position`, [USER]);
      expect(items).toEqual([
        { question_id: Q[0], ai_request_id: data.requestId },
        { question_id: Q[1], ai_request_id: null },
        { question_id: Q[0], ai_request_id: null },
      ]);
    } finally {
      await rollback();
    }
  });
});
