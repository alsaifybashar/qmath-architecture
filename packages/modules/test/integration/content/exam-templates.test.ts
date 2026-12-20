import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { contractErrors, rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { call, consumerFor, contractErrors as studentContractErrors, examsApi } from '../exams/support.js';
import { signIn } from '../profile/support.js';
import { withoutPublisherLock } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const ctx = { correlationId: 'corr-content-exam-template-0001' };

/** Content's outbox through the platform dispatcher into exams_events, keeping only this template's messages. */
async function dispatch(owner: pg.Client, templateId: string): Promise<void> {
  await owner.query('select platform.dispatch_outbox()');
  await owner.query(`delete from pgmq.q_exams_events where message -> 'data' ->> 'itemId' is distinct from $1`, [templateId]);
}

describe.skipIf(url === undefined)('exam template authoring (ADR-0045) from the CMS to the student list', () => {
  it('creates and versions a template, publishes it into exams.templates and the student list, and hides it on unpublish', { timeout: 60_000 }, async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const content = dbFor('content');
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const reviewer: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(content);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const write = { title: { en: 'Final exam', sv: 'Sluttenta' }, durationSec: 1800, questionCount: 5, passRatio: 0.6, selection: { types: ['tf' as const] } };

      const created = await cms.createExamTemplate(author, courseId, { ...write, title: { en: 'Final exam', sv: ' ' } });
      expect(contractErrors('CmsExamTemplate', created)).toEqual([]);
      const id = created.templateId;
      expect(await cms.getItem(author, id)).toMatchObject({ itemType: 'examTemplate', courseId, latestVersion: 1, state: 'draft' });
      await expect(cms.createVersion(author, id, { locale: 'en', body: 'x', changeNote: 'n' })).rejects.toMatchObject({ code: 'CONFLICT' });
      // Version 1 has no Swedish title: it can be approved but not published.
      await cms.submitVersion(author, id, 1);
      await cms.approveVersion(reviewer, id, 1);
      await expect(cms.publishVersion(reviewer, id, 1, ctx)).rejects.toMatchObject({ code: 'CONFLICT', extra: { missing: ['title.sv'] } });

      const v2 = await cms.updateExamTemplate(author, id, write);
      expect(v2).toMatchObject({ templateId: id, version: 2, courseId, title: write.title, passRatio: 0.6, premium: false, selection: write.selection });
      const versions = await owner.query('select version, locale, status from content.item_versions where item_id = $1 order by version, locale', [id]);
      expect(versions.rows).toEqual([
        { version: 1, locale: 'en', status: 'approved' }, { version: 1, locale: 'sv', status: 'approved' },
        { version: 2, locale: 'en', status: 'draft' }, { version: 2, locale: 'sv', status: 'draft' },
      ]);
      const listed = await cms.listExamTemplates(author, courseId, { cursor: undefined, limit: 20 });
      expect(contractErrors('CmsExamTemplatePage', listed)).toEqual([]);
      expect(listed).toEqual({ items: [v2], nextCursor: null });

      const student = await signIn(owner, NOW_MS, 'cnt-exam-template');
      const api = examsApi(dbFor('exams'), NOW_MS);
      const studentList = () => call(api.listTemplates, `/exam-templates?courseId=${courseId}`, { token: student.token() });
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, createExamContentSource(content));
      // dispatch_outbox takes a bounded share per module; older pending rows on a shared local stack must not crowd this one out.
      await owner.query('update content.outbox set published_at = now() where published_at is null');
      await owner.query('delete from pgmq.q_exams_events');
      await cms.submitVersion(author, id, 2);
      await cms.approveVersion(reviewer, id, 2);
      await cms.publishVersion(reviewer, id, 2, ctx);
      const noop = async () => undefined;
      const store = { putPublic: noop, putPremium: noop, putPrivate: noop };
      await createContentPublisher({ db: withoutPublisherLock(content), store, purge: noop })();
      expect((await owner.query('select status from content.publish_jobs where item_id = $1', [id])).rows).toEqual([{ status: 'succeeded' }]);
      expect(await cms.getItem(author, id)).toMatchObject({ state: 'published', publishedVersion: 2 });

      await dispatch(owner, id);
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1, failed: 0 });
      const projected = () =>
        owner.query(
          `select version, course_id, title, duration_sec, question_count, selection, pass_ratio::float8 as pass_ratio, premium, unpublished_at is null as live
             from exams.templates where template_id = $1`,
          [id],
        );
      expect((await projected()).rows).toEqual([
        { version: 2, course_id: courseId, title: write.title, duration_sec: 1800, question_count: 5, selection: write.selection, pass_ratio: 0.6, premium: false, live: true },
      ]);

      const before = await studentList();
      expect(studentContractErrors('ExamTemplateList', before.body)).toEqual([]);
      expect(before.body).toEqual({ items: [{ templateId: id, courseId, title: 'Final exam', durationSec: 1800, questionCount: 5, passRatio: 0.6, premium: false }] });

      await cms.unpublishItem(reviewer, id, ctx);
      await dispatch(owner, id);
      expect((await consume()).body).toMatchObject({ read: 1, handled: 1, failed: 0 });
      expect((await projected()).rows).toMatchObject([{ live: false }]);
      expect((await studentList()).body).toEqual({ items: [] });
    } finally {
      await rollback();
    }
  });
});
