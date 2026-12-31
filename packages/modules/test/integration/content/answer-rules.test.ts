import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { toExercise } from '../../../src/content/domain/catalog.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const both = (text: string) => ({ en: text, sv: text });
const typicalErrors = [{ answer: '1;3|2;4', feedback: both('Rows and columns are swapped.') }];
const matrix = { type: 'symbolic' as const, stem: both('Write the matrix.'), answerKey: '1;2|3;4', solution: both('Row by row.'), answerRule: { kind: 'matrix' as const }, typicalErrors };
const SECRET = /answer_?rule|typical|swapped|1;3\|2;4/i;

describe.skipIf(url === undefined)('answer rule and typical errors of a question (LRN-72)', () => {
  it('are saved and graded with the question, and a student learns only the size of the matrix', async () => {
    const { db, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
      const { topicId } = await cms.createTopic(author, courseId, { title: both('Matrices') });
      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
      const written: string[] = [];
      const store = async (_key: string, json: string) => void written.push(json);
      const run = createContentPublisher({ db, store: { putPublic: store, putPremium: store, putPrivate: store }, purge: async () => undefined });
      const bodies = async (itemId: string, version: number) =>
        (await db.run({ kind: 'system' }, (tx) => tx.query<{ body: unknown }>('select body from content.item_versions where item_id = $1 and version = $2 order by locale', [itemId, version]))).rows.map((r) => r.body);
      const exercise = async (itemId: string, version: number) => toExercise({ exercise_id: itemId, body: (await bodies(itemId, version))[0] });

      const question = await cms.createExamQuestion(author, courseId, { ...matrix, topicIds: [topicId] });
      const attached = await cms.attachItem(author, question.questionId, { itemType: 'exercise', lessonId });
      expect(await cms.getQuestion(author, question.questionId)).toMatchObject({ answerRule: { kind: 'matrix' }, typicalErrors });
      expect(await exercise(question.questionId, 1)).not.toHaveProperty('grid');
      expect(await exercise(attached.itemId, 1)).toEqual({ exerciseId: attached.itemId, type: 'symbolic', stem: 'Write the matrix.', grid: { rows: 2, cols: 2 } });

      for (const id of [question.questionId, attached.itemId]) {
        expect(JSON.stringify(await bodies(id, 1))).not.toMatch(SECRET);
        await cms.submitVersion(author, id, 1);
        await cms.approveVersion(approver, id, 1);
        await cms.publishVersion(approver, id, 1, { correlationId: 'corr-content-rules-0001' });
        expect((await run()).succeeded).toBe(1);
        expect(await createExamContentSource(db).question(id, 1)).toMatchObject({ answerRule: { kind: 'matrix' }, typicalErrors });
      }
      expect(written.length).toBeGreaterThan(0);
      expect(written.join()).not.toMatch(SECRET);

      const { answerRule: _rule, typicalErrors: _errors, ...plain } = matrix;
      await cms.updateQuestion(author, question.questionId, { ...matrix, answerRule: { kind: 'basis' }, answerKey: '1|2', typicalErrors: [{ answer: '2|1', feedback: both('Swapped.') }] });
      expect(await exercise(attached.itemId, 2)).toMatchObject({ grid: { rows: 2, cols: 1 } });
      await cms.updateQuestion(author, question.questionId, { ...plain, answerKey: 'x^2' });
      const last = await cms.getQuestion(author, question.questionId);
      expect(last).not.toHaveProperty('answerRule');
      expect(last).not.toHaveProperty('typicalErrors');
      expect(await exercise(attached.itemId, 3)).toEqual({ exerciseId: attached.itemId, type: 'symbolic', stem: 'Write the matrix.' });

      const created = await cms.createExercise(author, courseId, { ...matrix, stem: both('Another'), lessonId, topicIds: [topicId] });
      expect(await exercise(created.questionId, 1)).toMatchObject({ grid: { rows: 2, cols: 2 } });

      const refused = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [expect.objectContaining({ path })] } });
      await expect(cms.updateQuestion(author, question.questionId, { ...matrix, answerKey: '1;2|3' })).rejects.toMatchObject(refused('answerKey'));
      await expect(cms.updateQuestion(author, question.questionId, { ...matrix, typicalErrors: [{ answer: '1;2 | 3;4', feedback: both('ok') }] })).rejects.toMatchObject(refused('typicalErrors.0.answer'));
      await expect(cms.updateQuestion(author, question.questionId, { ...matrix, typicalErrors: [{ answer: '0;0', feedback: { en: 'ok', sv: '<script>' } }] })).rejects.toMatchObject(refused('typicalErrors[0].feedback.sv'));

      const imported = { ...matrix, stem: both('Imported'), topics: [both('Matrices')] };
      const file = { lesson: { title: both('Second'), versions: { en: { body: 'Text' }, sv: { body: 'Text' } } }, exercises: [imported] };
      await expect(cms.importFile(author, courseId, { ...file, exercises: [{ ...imported, answerKey: '1;2|3' }] })).rejects.toMatchObject(refused('exercises.0.answerKey'));
      await cms.importFile(author, courseId, file);
      const saved = (await cms.listQuestions(author, { cursor: undefined, limit: 5 })).items.find((q) => q.stem.en === 'Imported');
      expect(saved).toMatchObject({ answerRule: { kind: 'matrix' }, typicalErrors });
      expect(await exercise(saved?.questionId ?? '', 1)).toMatchObject({ grid: { rows: 2, cols: 2 } });
    } finally {
      await rollback();
    }
  });
});
