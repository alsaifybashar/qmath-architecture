import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { toExercise } from '../../../src/content/domain/catalog.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const both = (text: string) => ({ en: text, sv: text });
const fixed = { type: 'numeric' as const, stem: both('Compute 2 + 2.'), answerKey: 4, solution: both('It is 4.') };

describe.skipIf(url === undefined)('difficulty of an exercise (LRN-57)', () => {
  it('is saved with each version, goes into the event of an exercise only, and never into a bundle or a pack', async () => {
    const { db, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
      const { topicId } = await cms.createTopic(author, courseId, { title: both('Sums') });
      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
      const stored: string[] = [];
      const run = createContentPublisher({
        db,
        store: { putPublic: async (_k, json) => void stored.push(json), putPremium: async () => undefined, putPrivate: async (_k, json) => void stored.push(json) },
        purge: async () => undefined,
      });
      const event = async (itemId: string) => {
        const { rows } = await db.run({ kind: 'system' }, (tx) =>
          tx.query<{ data: Record<string, unknown> }>(`select envelope -> 'data' as data from content.outbox where detail_type = 'content.published' and envelope -> 'data' ->> 'itemId' = $1`, [itemId]),
        );
        expect(rows).toHaveLength(1);
        return rows[0]?.data;
      };
      const publish = async (id: string) => {
        await cms.submitVersion(author, id, 1);
        await cms.approveVersion(approver, id, 1);
        await cms.publishVersion(approver, id, 1, { correlationId: 'corr-content-level-0001' });
        expect((await run()).succeeded).toBe(1);
      };

      const hard = await cms.createExercise(author, courseId, { ...fixed, lessonId, topicIds: [topicId], difficulty: 'hard' });
      expect(hard).toMatchObject({ difficulty: 'hard' });
      const plain = await cms.createExercise(author, courseId, { ...fixed, stem: both('Another'), lessonId, topicIds: [topicId] });
      expect(plain).not.toHaveProperty('difficulty');
      await publish(hard.questionId);
      await publish(plain.questionId);
      expect(await event(hard.questionId)).toMatchObject({ itemType: 'exercise', difficulty: 'hard' });
      expect(await event(plain.questionId)).not.toHaveProperty('difficulty');
      expect(stored.join()).not.toContain('difficulty');
      // What students are given of an exercise comes from its version body and the exam source: neither has the level.
      const { rows } = await db.run({ kind: 'system' }, (tx) => tx.query<{ body: unknown }>('select body from content.item_versions where item_id = $1 and version = 1 and locale = $2', [hard.questionId, 'en']));
      expect(JSON.stringify(toExercise({ exercise_id: hard.questionId, body: rows[0]?.body }))).not.toContain('difficulty');
      expect(JSON.stringify(await createExamContentSource(db).question(hard.questionId, 1))).not.toContain('difficulty');

      const next = await cms.updateQuestion(author, plain.questionId, { ...fixed, stem: both('Another'), difficulty: 'easy' });
      expect(next).toMatchObject({ version: 2, difficulty: 'easy' });
      expect(await cms.getQuestion(author, plain.questionId)).toMatchObject({ difficulty: 'easy' });
      const { difficulty: _level, ...cleared } = { ...fixed, stem: both('Another'), difficulty: 'easy' as const };
      expect(await cms.updateQuestion(author, plain.questionId, cleared)).not.toHaveProperty('difficulty');

      const exam = await cms.createExamQuestion(author, courseId, { ...fixed, stem: both('For the exam'), topicIds: [topicId] });
      await expect(cms.updateQuestion(author, exam.questionId, { ...fixed, stem: both('For the exam'), difficulty: 'easy' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(cms.createQuestion(author, { ...fixed, stem: both('Loose'), difficulty: 'easy' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(cms.attachItem(author, hard.questionId, { itemType: 'examQuestion' })).rejects.toMatchObject({ code: 'CONFLICT' });
      await cms.updateQuestion(author, hard.questionId, { ...fixed });
      await expect(cms.attachItem(author, hard.questionId, { itemType: 'examQuestion' })).resolves.toMatchObject({ itemType: 'examQuestion' });
      await publish(exam.questionId);
      expect(await event(exam.questionId)).toMatchObject({ itemType: 'examQuestion' });
      expect(await event(exam.questionId)).not.toHaveProperty('difficulty');

      const imported = { ...fixed, stem: both('Imported'), topics: [both('Sums')], difficulty: 'medium' as const };
      await cms.importFile(author, courseId, { lesson: { title: both('Second'), versions: { en: { body: 'Text' }, sv: { body: 'Text' } } }, exercises: [imported] });
      const saved = (await cms.listQuestions(author, { cursor: undefined, limit: 10 })).items.find((q) => q.stem.en === 'Imported');
      expect(saved).toMatchObject({ difficulty: 'medium' });
    } finally {
      await rollback();
    }
  });
});
