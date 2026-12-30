import { describe, expect, it } from 'vitest';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const AUTHOR = '01JTESTCNTEXSRCA0THR000001';
const COURSE = '01JTESTCNTEXSRCC0VRSE00001';
const Q1 = '01JTESTCNTEXSRCQ0000000010';
const Q2 = '01JTESTCNTEXSRCQ0000000020';
const Q3 = '01JTESTCNTEXSRCQ0000000030';

describe.skipIf(url === undefined)('content exam-source against Postgres as qm_content', () => {
  it('reads only a version live in some locale now, with bank answer data, and nothing for unpublished or bank-less items', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      await owner.query(`insert into content.courses (id, slug, created_by) values ($1, 'exam-source-test', $2)`, [COURSE, AUTHOR]);
      await owner.query(
        `insert into content.items (id, course_id, item_type, premium, topic_ids, published_version, published_version_en, published_version_sv, unpublished_at, created_by) values
           ($1, $4, 'examQuestion', false, '{alg}', 3, 2, 3, null, $5),
           ($2, $4, 'examQuestion', false, '{}', 1, 1, null, now(), $5),
           ($3, $4, 'examQuestion', false, '{}', 1, 1, null, null, $5)`,
        [Q1, Q2, Q3, COURSE, AUTHOR],
      );
      await owner.query(
        `insert into content.questions (question_id, version, type, stem, answer_key, tolerance, author_id, answer_rule, typical_errors) values
           ($1, 1, 'numeric', '{"en": "Old", "sv": "Gammal"}', '3', 0.5, $3, null, null),
           ($1, 2, 'numeric', '{"en": "New", "sv": "Ny"}', '4', 0.1, $3, null, null),
           ($1, 3, 'symbolic', '{"en": "Newer", "sv": "Nyare"}', '"1|2"', null, $3, '{"kind": "matrix"}', '[{"answer": "2|1", "feedback": {"en": "a", "sv": "a"}}]'),
           ($2, 1, 'tf', '{"en": "T", "sv": "T"}', 'true', null, $3, null, null)`,
        [Q1, Q2, AUTHOR],
      );
      const source = createExamContentSource(db);
      expect(await source.question(Q1, 2)).toEqual({
        itemId: Q1, itemType: 'examQuestion', questionId: Q1, version: 2, courseId: COURSE, type: 'numeric', stem: { en: 'New', sv: 'Ny' }, answerKey: 4, tolerance: 0.1, topicIds: ['alg'], premium: false,
      });
      // en is live at 2 and sv at 3: both versions are readable, an older one is not.
      expect(await source.question(Q1, 3)).toMatchObject({
        answerKey: '1|2', answerRule: { kind: 'matrix' }, typicalErrors: [{ answer: '2|1', feedback: { en: 'a', sv: 'a' } }],
      });
      expect(await source.question(Q1, 1)).toBeUndefined();
      expect(await source.question(Q2, 1)).toBeUndefined();
      expect(await source.question(Q3, 1)).toBeUndefined();
    } finally {
      await rollback();
    }
  });
});
