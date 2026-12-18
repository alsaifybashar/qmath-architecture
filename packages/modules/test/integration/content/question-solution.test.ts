import type { AdminIdentity } from '@qmath/authz';
import { ProblemError, ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const CORR = 'corr-content-solution-0001';
const stem = { en: 'What is 2 + 2?', sv: 'Vad är 2 + 2?' };
const solution = { en: 'Add the terms: $2 + 2 = 4$.', sv: 'Addera termerna: $2 + 2 = 4$.' };

describe.skipIf(url === undefined)('ADR-0047 question solutions against Postgres as qm_content', () => {
  it('blocks publishing until the question has a solution in both locales, then puts it in the grading pack and the exams projection only', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { questionId } = await cms.createQuestion(author, { type: 'numeric', stem, answerKey: 4, tolerance: 0.01, solution: { en: solution.en, sv: '' } });
      // The course exam-question route (ADR-0045) is not built yet, so the examQuestion item is a fixture row.
      await owner.query(`insert into content.items (id, course_id, item_type, created_by) values ($1, $2, 'examQuestion', $3)`, [questionId, courseId, author.adminId]);
      const approved = async (version: number) => {
        await owner.query(
          `insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
           values ($1, $2, 'sv', 'approved', '{}', $3, $4, now())`,
          [questionId, version, author.adminId, approver.adminId],
        );
      };

      await approved(1);
      const refused = await cms.publishVersion(approver, questionId, 1, { correlationId: CORR }).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ProblemError);
      expect(refused).toMatchObject({ code: 'CONFLICT', extra: { missing: ['solution.sv'] } });
      expect((await owner.query('select 1 from content.publish_jobs where item_id = $1', [questionId])).rows).toHaveLength(0);

      await cms.updateQuestion(author, questionId, { type: 'numeric', stem, answerKey: 4, tolerance: 0.01, solution });
      await approved(2);
      await cms.publishVersion(approver, questionId, 2, { correlationId: CORR });
      const stored: { bucket: string; key: string; json: string }[] = [];
      const publish = createContentPublisher({
        db,
        store: {
          putPublic: async (key, json) => void stored.push({ bucket: 'public', key, json }),
          putPremium: async (key, json) => void stored.push({ bucket: 'premium', key, json }),
          putPrivate: async (key, json) => void stored.push({ bucket: 'private', key, json }),
        },
        purge: async () => undefined,
      });
      expect((await publish()).succeeded).toBe(1);

      expect(stored.map((s) => `${s.bucket}:${s.key}`)).toEqual([`private:grading-packs/${questionId}/2.json`]);
      expect(JSON.parse(stored[0]?.json ?? '').question).toMatchObject({ answerKey: 4, solution: solution.sv, stem: stem.sv });
      expect((await createExamContentSource(db).question(questionId, 2))?.solution).toEqual(solution);
    } finally {
      await rollback();
    }
  });
});
