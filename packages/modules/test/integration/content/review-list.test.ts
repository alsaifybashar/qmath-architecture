import type { AdminIdentity } from '@qmath/authz';
import { decodeCursor, ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin, type CmsReviewEntry } from '../../../src/content/admin/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { contractErrors } from '../admin/rolled-back-db.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const title = { en: 'Lesson', sv: 'Lektion' };
const stem = { en: 'What is 3 + 4?', sv: 'Vad är 3 + 4?' };
const key = (e: CmsReviewEntry) => [e.itemType, e.itemId, e.version, e.locales.join(), e.state];

describe.skipIf(url === undefined)('the CMS review list against Postgres as qm_content', () => {
  it('lists the newest version per item and locale in publish order, pages it, filters by step, and shows publish outcomes', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title });
      const { courseId: otherCourse } = await cms.createCourse(author, { title });
      const { topicId } = await cms.createTopic(author, courseId, { title });
      const template = await cms.createExamTemplate(author, courseId, { title, durationSec: 600, questionCount: 1, passRatio: 0.5 });
      const question = { type: 'numeric' as const, stem, answerKey: 7, topicIds: [topicId] };
      const exam = await cms.createExamQuestion(author, courseId, question);
      const [one, two] = [await cms.createLesson(author, courseId, { title }), await cms.createLesson(author, courseId, { title })];
      const second = await cms.createExercise(author, courseId, { ...question, lessonId: two.itemId });
      const first = await cms.createExercise(author, courseId, { ...question, lessonId: one.itemId });
      const draft = (itemId: string, locale: 'en' | 'sv') => cms.createVersion(author, itemId, { locale, body: '# Text', changeNote: 'n' });
      await draft(two.itemId, 'en');
      await draft(one.itemId, 'en');
      await draft(one.itemId, 'sv');
      await draft(one.itemId, 'en');

      const expected = [
        ['lesson', one.itemId, 2, 'sv', 'draft'],
        ['lesson', one.itemId, 3, 'en', 'draft'],
        ['lesson', two.itemId, 1, 'en', 'draft'],
        ['exercise', first.questionId, 1, 'en,sv', 'draft'],
        ['exercise', second.questionId, 1, 'en,sv', 'draft'],
        ['examQuestion', exam.questionId, 1, 'en,sv', 'draft'],
        ['examTemplate', template.templateId, 1, 'en,sv', 'draft'],
      ];
      const list = (filter: Parameters<typeof cms.listReview>[2] = {}, limit = 50) => cms.listReview(author, courseId, filter, { cursor: undefined, limit });
      const all = await list();
      expect(all.items.map(key)).toEqual(expected);
      expect(all.items[5]).toMatchObject({ title: stem, authorId: author.adminId, questionId: exam.questionId });
      expect(all.items[0]).not.toHaveProperty('questionId');
      expect(contractErrors('CmsReviewPage', all)).toEqual([]);

      const paged: CmsReviewEntry[] = [];
      let cursor: string | null = null;
      do {
        const page = await cms.listReview(author, courseId, {}, { cursor: cursor === null ? undefined : decodeCursor(cursor), limit: 2 });
        paged.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(paged).toEqual(all.items);

      expect((await cms.listReview(author, otherCourse, { versions: [`${one.itemId}.2`] }, { cursor: undefined, limit: 50 })).items).toEqual([]);
      await expect(cms.listReview(author, ulid(), {}, { cursor: undefined, limit: 50 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(cms.listReview(author, courseId, {}, { cursor: { id: 'x' }, limit: 50 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(cms.listReview(approver, courseId, {}, { cursor: undefined, limit: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await cms.submitVersion(author, one.itemId, 2);
      expect((await list({ step: 'approve' })).items.map(key)).toEqual([['lesson', one.itemId, 2, 'sv', 'review']]);
      await cms.approveVersion(approver, one.itemId, 2);
      const ctx = { correlationId: 'corr-review-list-0001' };
      const { publishJobId } = await cms.publishVersion(approver, one.itemId, 2, ctx);
      expect((await list({ step: 'publish' })).items).toMatchObject([{ itemId: one.itemId, version: 2, publishJob: { version: 2, status: 'queued' } }]);

      // A retried job is still running for the editor; its code shows only once the publisher gives up.
      await owner.query(`update content.publish_jobs set error_code = 'PUBLISH_ERROR' where id = $1`, [publishJobId]);
      expect((await cms.getItem(author, one.itemId)).publishJob).toEqual({ version: 2, status: 'queued' });
      await owner.query(`update content.publish_jobs set status = 'failed' where id = $1`, [publishJobId]);
      const failed = { version: 2, status: 'failed', error: 'PUBLISH_ERROR' };
      expect((await list({ step: 'publish' })).items[0]?.publishJob).toEqual(failed);
      const shown = await cms.getItem(author, one.itemId);
      expect(shown.publishJob).toEqual(failed);
      expect(contractErrors('CmsItem', shown)).toEqual([]);

      // Retry: the version is still approved, and the item has no active job.
      const retry = await cms.publishVersion(approver, one.itemId, 2, ctx);
      await owner.query(`update content.publish_jobs set created_at = now() + interval '1 second' where id = $1`, [retry.publishJobId]);
      const publish = createContentPublisher({ db, store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async () => undefined }, purge: async () => undefined });
      expect((await publish()).succeeded).toBeGreaterThanOrEqual(1);
      expect((await list({ step: 'publish' })).items).toEqual([]);
      // A newer draft of the same language does not hide the version that was published.
      await draft(one.itemId, 'sv');
      expect((await list({ versions: [`${one.itemId}.2`, `${one.itemId}.3`] })).items).toMatchObject([
        { version: 2, state: 'published', publishJob: { status: 'succeeded' } },
        { version: 3, state: 'draft' },
      ]);
    } finally {
      await rollback();
    }
  });
});
