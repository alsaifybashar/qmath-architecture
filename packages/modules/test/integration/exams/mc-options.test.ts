import type { AdminIdentity } from '@qmath/authz';
import type { EventData } from '@qmath/contracts/events';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { projectPublished } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, examsApi, id, SYSTEM } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;

describe.skipIf(url === undefined)('mc options from the CMS to an exam attempt (F-08)', () => {
  it('shows the options of an mc exam question authored in the CMS when the attempt starts and when it is reloaded', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(dbFor('content'));
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { topicId } = await cms.createTopic(author, courseId, { title: { en: 'Sums', sv: 'Summor' } });
      const options = ['$6$', '$7$', '$8$'];
      const solution = { en: '$3 + 4 = 7$.', sv: '$3 + 4 = 7$.' };
      const question = await cms.createExamQuestion(author, courseId, {
        type: 'mc', stem: { en: 'What is 3 + 4?', sv: 'Vad är 3 + 4?' }, answerKey: ['$7$'], options, solution, topicIds: [topicId],
      });
      const itemId = question.questionId;
      await cms.submitVersion(author, itemId, 1);
      await cms.approveVersion(approver, itemId, 1);
      await cms.publishVersion(approver, itemId, 1, { correlationId: 'corr-f08-exam' });
      const publish = createContentPublisher({
        db: dbFor('content'),
        store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async () => undefined },
        purge: async () => undefined,
      });
      expect((await publish()).succeeded).toBe(1);

      const source = createExamContentSource(dbFor('content'));
      const published = { itemType: 'examQuestion', itemId, version: 1, courseId, topicIds: [topicId], locales: ['en', 'sv'] } as EventData<'content.published'>;
      await dbFor('exams').run(SYSTEM, (tx) => projectPublished(tx, published, source));
      const template = id(40);
      await owner.query(
        `insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
         values ($1, $2, 1, '{"en": "Exam", "sv": "Tenta"}', 600, 1, 0.5)`,
        [template, courseId],
      );

      const api = examsApi(dbFor('exams'), NOW_MS);
      const t = (await signIn(owner, NOW_MS, 'f08-mc-options')).token();
      const started = await call(api.startExam, '/exams', { token: t, key: id(41), body: { templateId: template, mode: 'timed' } });
      const { attemptId, questions } = started.body as { attemptId: string; questions: unknown[] };
      expect(questions).toEqual([{ questionId: itemId, type: 'mc', stem: 'What is 3 + 4?', maxScore: 1, options }]);
      const state = await call(api.getExam, `/exams/${attemptId}`, { token: t, params: { attemptId } });
      expect((state.body as { questions: unknown[] }).questions).toEqual(questions);
    } finally {
      await rollback();
    }
  });
});
