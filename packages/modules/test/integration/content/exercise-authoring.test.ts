import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { toExercise } from '../../../src/content/domain/catalog.js';
import { publishedExercises } from '../../../src/content/repo/content-repo.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const CORR = 'corr-content-exercise-0001';
const stem = { en: 'What is 3 + 4?', sv: 'Vad är 3 + 4?' };
const solution = { en: '$3 + 4 = 7$.', sv: '$3 + 4 = 7$.' };

describe.skipIf(url === undefined)('exercise authoring (ADR-0049) against Postgres as qm_content', () => {
  it('creates an exercise in a lesson, attaches an exam question to it, versions both together and publishes each on its own', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const title = { en: 'Lesson', sv: 'Lektion' };
      const [lesson, other] = [await cms.createLesson(author, courseId, { title }), await cms.createLesson(author, courseId, { title })];
      const write = { type: 'numeric' as const, stem, answerKey: 7 };

      const { topicId: TOPIC } = await cms.createTopic(author, courseId, { title });
      const first = await cms.createExercise(author, courseId, { ...write, lessonId: lesson.itemId, topicIds: [TOPIC] });
      const second = await cms.createExercise(author, courseId, { ...write, lessonId: lesson.itemId, topicIds: [TOPIC] });
      const id = first.questionId;
      expect(await cms.getItem(author, id)).toMatchObject({ itemType: 'exercise', questionId: id, lessonId: lesson.itemId, position: 0, latestVersion: 1 });
      expect(await cms.getItem(author, second.questionId)).toMatchObject({ position: 1 });
      await expect(cms.createExercise(author, courseId, { ...write, lessonId: lesson.itemId })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(cms.createVersion(author, id, { locale: 'en', body: 'x', changeNote: 'n' })).rejects.toMatchObject({ code: 'CONFLICT' });

      const exam = await cms.attachItem(author, id, { itemType: 'examQuestion' });
      expect(exam).toMatchObject({ itemType: 'examQuestion', courseId, questionId: id, latestVersion: 1 });
      await expect(cms.attachItem(author, id, { itemType: 'exercise', lessonId: lesson.itemId })).rejects.toMatchObject({ code: 'CONFLICT' });

      expect((await cms.updateQuestion(author, id, { ...write, solution, lessonId: other.itemId, position: 4 })).version).toBe(2);
      const v2 = await owner.query(`select item_id, locale, body from content.item_versions where version = 2 and item_id = any($1) order by item_id, locale`, [
        [id, exam.itemId],
      ]);
      expect(v2.rows.map((r) => [r.item_id, r.locale])).toEqual(
        [id, exam.itemId].sort().flatMap((item) => [[item, 'en'], [item, 'sv']]),
      );
      expect(v2.rows.find((r) => r.item_id === id && r.locale === 'sv')?.body).toEqual({ markdown: stem.sv, stem: stem.sv, type: 'numeric', lessonId: other.itemId, position: 4, topicIds: [TOPIC] });
      expect(await cms.getItem(author, id)).toMatchObject({ position: 0 });

      const stored: string[] = [];
      const publish = createContentPublisher({
        db,
        store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async (key) => void stored.push(key) },
        purge: async () => undefined,
      });
      for (const itemId of [id, exam.itemId]) {
        await cms.submitVersion(author, itemId, 2);
        await cms.approveVersion(approver, itemId, 2);
        await cms.publishVersion(approver, itemId, 2, { correlationId: CORR });
        expect((await publish()).succeeded).toBe(1);
      }
      expect(stored).toEqual([`grading-packs/${id}/2.json`, `grading-packs/${id}/2.json`]);
      expect(await cms.getItem(author, id)).toMatchObject({ state: 'published', position: 4, lessonId: other.itemId });
      const listed = await db.run({ kind: 'system' }, (tx) => publishedExercises(tx, courseId, other.itemId, 'sv', false));
      expect(listed.map((r) => r.exercise_id)).toEqual([id]);
      // The exams projection reads each item with the shared question; only the exercise has a lesson.
      const source = createExamContentSource(db);
      expect(await source.question(id, 2)).toMatchObject({ itemId: id, itemType: 'exercise', questionId: id, lessonId: other.itemId });
      expect(await source.question(exam.itemId, 2)).toMatchObject({ itemId: exam.itemId, itemType: 'examQuestion', questionId: id, stem });

      const { items } = await cms.listQuestions(author, { cursor: { id: ulid() }, limit: 50 });
      const one = await cms.getQuestion(author, id);
      expect(one).toEqual(items.find((q) => q.questionId === id));
      expect(one).toMatchObject({ version: 2, courseId, topicIds: [TOPIC] });
      expect(items.find((q) => q.questionId === id)?.items).toEqual([
        { itemId: exam.itemId, itemType: 'examQuestion' },
        { itemId: id, itemType: 'exercise' },
      ]);
    } finally {
      await rollback();
    }
  });

  it('round-trips mc options from the CMS to the grading pack and the student exercise list (F-08)', async () => {
    const { db, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const lesson = await cms.createLesson(author, courseId, { title: { en: 'Lesson', sv: 'Lektion' } });
      const { topicId: TOPIC } = await cms.createTopic(author, courseId, { title: { en: 'Sums', sv: 'Summor' } });
      const options = ['$6$', '$7$', '$8$'];
      const mc = { type: 'mc' as const, stem, answerKey: ['$7$'], options, solution, lessonId: lesson.itemId, topicIds: [TOPIC] };
      const { options: _none, ...noOptions } = mc;
      await expect(cms.createExercise(author, courseId, noOptions)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

      const { questionId: id } = await cms.createExercise(author, courseId, mc);
      const { items } = await cms.listQuestions(author, { cursor: { id: ulid() }, limit: 50 });
      expect(items.find((q) => q.questionId === id)).toMatchObject({ options, answerKey: ['$7$'] });

      const packs = new Map<string, string>();
      const publish = createContentPublisher({
        db,
        store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async (key, json) => void packs.set(key, json) },
        purge: async () => undefined,
      });
      await cms.submitVersion(author, id, 1);
      await cms.approveVersion(approver, id, 1);
      await cms.publishVersion(approver, id, 1, { correlationId: CORR });
      expect((await publish()).succeeded).toBe(1);

      const pack = JSON.parse(packs.get(`grading-packs/${id}/1.json`) ?? '{}');
      expect(pack.bodies.en.options).toEqual(options);
      expect(pack.bodies.sv.options).toEqual(options);
      expect(pack.question.answerKey).toEqual(['$7$']);
      const [listed] = await db.run({ kind: 'system' }, (tx) => publishedExercises(tx, courseId, lesson.itemId, 'sv', false));
      expect(listed && toExercise(listed)).toEqual({ exerciseId: id, type: 'mc', stem: stem.sv, options });
    } finally {
      await rollback();
    }
  });
});
