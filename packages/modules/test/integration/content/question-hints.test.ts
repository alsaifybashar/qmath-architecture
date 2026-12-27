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
const hints = [{ en: 'Add $2$.', sv: 'Addera $2$.' }, { en: 'Count on.', sv: 'Fortsätt räkna.' }];
const fixed = { type: 'numeric' as const, stem: both('Compute 2 + 2.'), answerKey: 4, solution: both('It is 4.'), hints };

describe.skipIf(url === undefined)('hints of a question (LRN-05)', () => {
  it('go with the exercise in the language of the student, in each way to make one, and never to exams', async () => {
    const { db, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
      const { topicId } = await cms.createTopic(author, courseId, { title: both('Sums') });
      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
      const packs: string[] = [];
      const run = createContentPublisher({
        db,
        store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async (_key, json) => void packs.push(json) },
        purge: async () => undefined,
      });
      const exercise = async (itemId: string, version: number, locale = 'en') => {
        const { rows } = await db.run({ kind: 'system' }, (tx) => tx.query<{ body: unknown }>('select body from content.item_versions where item_id = $1 and version = $2 and locale = $3', [itemId, version, locale]));
        return toExercise({ exercise_id: itemId, body: rows[0]?.body });
      };

      const question = await cms.createExamQuestion(author, courseId, { ...fixed, topicIds: [topicId] });
      const attached = await cms.attachItem(author, question.questionId, { itemType: 'exercise', lessonId });
      expect(await exercise(question.questionId, 1)).not.toHaveProperty('hints');
      expect(await exercise(attached.itemId, 1)).toMatchObject({ hints: ['Add $2$.', 'Count on.'] });
      expect(await exercise(attached.itemId, 1, 'sv')).toEqual({ exerciseId: attached.itemId, type: 'numeric', stem: 'Compute 2 + 2.', hints: ['Addera $2$.', 'Fortsätt räkna.'] });

      for (const id of [question.questionId, attached.itemId]) {
        await cms.submitVersion(author, id, 1);
        await cms.approveVersion(approver, id, 1);
        await cms.publishVersion(approver, id, 1, { correlationId: 'corr-content-hints-0001' });
        expect((await run()).succeeded).toBe(1);
        expect(JSON.stringify(await createExamContentSource(db).question(id, 1))).not.toContain('Count on.');
      }
      expect(packs).toHaveLength(2);
      expect(packs.join()).not.toContain('Count on.');

      const random = { ...fixed, stem: both('Compute ${{a}} + 2$.'), answerKey: 'a + 2', solution: both('${{a + 2}}$'), variables: [{ name: 'a', min: 3, max: 9, step: 1 }] };
      await cms.updateQuestion(author, question.questionId, random);
      expect(await cms.getQuestion(author, question.questionId)).toMatchObject({ version: 2, hints });
      expect(await exercise(attached.itemId, 2)).toEqual({ exerciseId: attached.itemId, type: 'numeric', stem: '', randomNumbers: true, hints: ['Add $2$.', 'Count on.'] });
      const { hints: _hints, ...without } = fixed;
      await cms.updateQuestion(author, question.questionId, without);
      expect(await cms.getQuestion(author, question.questionId)).not.toHaveProperty('hints');
      expect(await exercise(attached.itemId, 3)).not.toHaveProperty('hints');

      const created = await cms.createExercise(author, courseId, { ...fixed, stem: both('Another'), lessonId, topicIds: [topicId] });
      expect(await exercise(created.questionId, 1)).toMatchObject({ hints: ['Add $2$.', 'Count on.'] });

      const refused = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [expect.objectContaining({ path })] } });
      await expect(cms.updateQuestion(author, question.questionId, { ...random, hints: [both('ok'), { en: 'Take ${{a}}$', sv: 'ok' }] })).rejects.toMatchObject(refused('hints.1.en'));
      await expect(cms.updateQuestion(author, question.questionId, { ...fixed, hints: [{ en: 'ok', sv: '<script>' }] })).rejects.toMatchObject(refused('hints[0].sv'));
      const imported = { ...fixed, stem: both('Imported'), topics: [both('Sums')] };
      const file = { lesson: { title: both('Second'), versions: { en: { body: 'Text' }, sv: { body: 'Text' } } }, exercises: [imported] };
      await expect(cms.importFile(author, courseId, { ...file, exercises: [{ ...imported, hints: [both('{{a}}')] }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await cms.importFile(author, courseId, file);
      const saved = (await cms.listQuestions(author, { cursor: undefined, limit: 5 })).items.find((q) => q.stem.en === 'Imported');
      expect(await exercise(saved?.questionId ?? '', 1)).toMatchObject({ hints: ['Add $2$.', 'Count on.'] });
    } finally {
      await rollback();
    }
  });
});
