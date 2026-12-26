import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import type { Catalog } from '../../../src/content/domain/catalog.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import * as exams from '../exams/support.js';
import { signIn } from '../profile/support.js';
import { adaptiveApi, call, consumerFor, emptyQueue, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;

/** The envelopes a producer wrote for one item, as the platform relay would deliver them. */
const envelopes = async (owner: pg.Client, producer: 'content' | 'exams', itemId: string) =>
  (
    await owner.query<{ envelope: object }>(
      `select envelope from ${producer}.outbox where envelope -> 'data' ->> $1 = $2`,
      [producer === 'content' ? 'itemId' : 'exerciseId', itemId],
    )
  ).rows.map((r) => r.envelope);

describe.skipIf(url === undefined)('a CMS topic from the console to the dashboard', () => {
  it('gives a student who answers an exercise a dashboard topic whose name is in the published catalogue', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await emptyQueue(owner);
      await exams.emptyQueue(owner);
      await owner.query('delete from pgmq.q_content_publish');
      const files = new Map<string, string>();
      const publish = createContentPublisher({
        db: dbFor('content'),
        store: { putPublic: async (key, json) => void files.set(key, json), putPremium: async () => undefined, putPrivate: async () => undefined },
        purge: async () => undefined,
      });
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(dbFor('content'));
      const release = async (itemId: string, version: number) => {
        await cms.submitVersion(author, itemId, version);
        await cms.approveVersion(approver, itemId, version);
        await cms.publishVersion(approver, itemId, version, { correlationId: 'corr-topic-names' });
        expect((await publish()).succeeded).toBe(1);
      };

      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: { en: 'Lesson', sv: 'Lektion' } });
      await cms.createVersion(author, lessonId, { locale: 'sv', body: 'Text', changeNote: 'n' });
      await release(lessonId, 1);
      // Created after the lesson went live, so only the exercise's own publish can bring its name to the catalogue.
      const { topicId } = await cms.createTopic(author, courseId, { title: { en: 'Limits', sv: 'Gränsvärden' } });
      const write = { type: 'tf' as const, stem: { en: 'Is 1 < 2?', sv: 'Är 1 < 2?' }, answerKey: true, solution: { en: 'Yes.', sv: 'Ja.' }, lessonId };
      await expect(cms.createExercise(author, courseId, { ...write, topicIds: ['limits'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      // Nobody has reviewed these names yet: one topic has no item, the other only a draft.
      await cms.createTopic(author, courseId, { title: { en: 'Unused', sv: 'Oanvänt' } });
      const { topicId: draftOnly } = await cms.createTopic(author, courseId, { title: { en: 'Draft', sv: 'Utkast' } });
      await cms.createExercise(author, courseId, { ...write, topicIds: [draftOnly] });
      const { questionId: exerciseId } = await cms.createExercise(author, courseId, { ...write, topicIds: [topicId] });
      await release(exerciseId, 1);

      const learner = consumerFor(dbFor('adaptive'), NOW_MS);
      for (const envelope of await envelopes(owner, 'content', exerciseId)) {
        await exams.send(owner, envelope);
        await send(owner, envelope);
      }
      // A batch is read in no fixed order, so the exercise is drained before the attempt that needs it.
      expect((await learner.consume()).body).toMatchObject({ read: 1, handled: 1 });
      expect((await exams.consumerFor(dbFor('exams'), NOW_MS, createExamContentSource(dbFor('content'))).consume()).body).toMatchObject({ handled: 1 });

      const token = (await signIn(owner, NOW_MS, 'topic-names')).token();
      await exams.call(exams.examsApi(dbFor('exams'), NOW_MS).submitExerciseAttempt, '', { token, body: { answer: false }, params: { exerciseId } });
      for (const envelope of await envelopes(owner, 'exams', exerciseId)) await send(owner, envelope);
      expect((await learner.consume()).body).toMatchObject({ read: 1, handled: 1 });

      const dashboard = (await call(adaptiveApi(dbFor('adaptive'), NOW_MS).getDashboard, '/dashboard', { token })).body as {
        weaknesses: { topicId: string }[];
        topRecommendation?: object;
      };
      expect(dashboard.weaknesses.map((t) => t.topicId)).toEqual([topicId]);
      // The topic's only exercise is attempted, so there is nothing left to recommend (ADR-0055).
      expect(dashboard.topRecommendation).toBeUndefined();
      const topics = () => (JSON.parse(files.get('sv/catalog.json') ?? '{}') as Catalog).courses.find((c) => c.courseId === courseId)?.topics;
      expect(topics()).toEqual([{ topicId, title: 'Gränsvärden', hasExercises: true }]);

      await cms.unpublishItem(approver, exerciseId, { correlationId: 'corr-topic-names' });
      expect((await publish()).succeeded).toBe(1);
      expect(topics()).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
