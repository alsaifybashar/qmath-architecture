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

describe.skipIf(url === undefined)('exam question authoring and ADR-0047 solutions against Postgres as qm_content', () => {
  it('authors, reviews and publishes an exam question through the CMS port: blocked until both solutions, then one pack and the projection', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { topicId: TOPIC } = await cms.createTopic(author, courseId, { title: { en: 'Sums', sv: 'Summor' } });
      const created = await cms.createExamQuestion(author, courseId, {
        type: 'numeric', stem, answerKey: 4, tolerance: 0.01, topicIds: [TOPIC], solution: { en: solution.en, sv: '' },
      });
      const id = created.questionId;
      expect(created.version).toBe(1);
      const rows = async () =>
        (await owner.query(`select version, locale, status from content.item_versions where item_id = $1 order by version, locale`, [id])).rows;
      expect(await rows()).toEqual([
        { version: 1, locale: 'en', status: 'draft' },
        { version: 1, locale: 'sv', status: 'draft' },
      ]);
      await expect(cms.createVersion(author, id, { locale: 'en', body: 'x', changeNote: 'n' })).rejects.toMatchObject({ code: 'CONFLICT' });

      const review = async (version: number) => {
        await cms.submitVersion(author, id, version);
        await cms.approveVersion(approver, id, version);
      };
      await review(1);
      const refused = await cms.publishVersion(approver, id, 1, { correlationId: CORR }).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ProblemError);
      expect(refused).toMatchObject({ code: 'CONFLICT', extra: { missing: ['solution.sv'] } });
      expect((await owner.query('select 1 from content.publish_jobs where item_id = $1', [id])).rows).toHaveLength(0);

      const updated = await cms.updateQuestion(author, id, { type: 'numeric', stem, answerKey: 4, tolerance: 0.01, solution, premium: true });
      expect(updated.version).toBe(2);
      expect((await rows()).filter((r) => r.version === 2).map((r) => r.locale)).toEqual(['en', 'sv']);
      await review(2);
      await cms.publishVersion(approver, id, 2, { correlationId: CORR });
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

      expect(stored.map((s) => `${s.bucket}:${s.key}`)).toEqual([`private:grading-packs/${id}/2.json`, 'public:en/search.json', 'public:sv/search.json', 'public:en/catalog.json', 'public:sv/catalog.json']);
      expect(JSON.parse(stored[0]?.json ?? '').question).toMatchObject({ answerKey: 4, solution, stem });
      const item = (await owner.query('select published_version_en, published_version_sv, premium, topic_ids from content.items where id = $1', [id])).rows[0];
      expect(item).toEqual({ published_version_en: 2, published_version_sv: 2, premium: true, topic_ids: [TOPIC] });
      expect(await createExamContentSource(db).question(id, 2)).toMatchObject({ questionId: id, version: 2, courseId, answerKey: 4, solution, premium: true });
    } finally {
      await rollback();
    }
  });

  it('refuses to publish a symbolic question that an earlier release saved with a tolerance, until it is saved without', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(db);
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { topicId } = await cms.createTopic(author, courseId, { title: { en: 'Powers', sv: 'Potenser' } });
      const input = { type: 'symbolic' as const, stem, answerKey: 'x^2', solution };
      const { questionId: id } = await cms.createExamQuestion(author, courseId, { ...input, topicIds: [topicId] });
      await owner.query('update content.questions set tolerance = 0 where question_id = $1', [id]);
      const publish = async (version: number) => {
        await cms.submitVersion(author, id, version);
        await cms.approveVersion(approver, id, version);
        return cms.publishVersion(approver, id, version, { correlationId: CORR });
      };
      await expect(publish(1)).rejects.toMatchObject({ code: 'CONFLICT', extra: { missing: ['emptyToleranceAndUnits'] } });

      const { tolerance } = await cms.getQuestion(author, id);
      expect(tolerance).toBe(0);
      await expect(cms.updateQuestion(author, id, { ...input, tolerance: 0 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'tolerance' }] } });
      expect((await cms.updateQuestion(author, id, input)).version).toBe(2);
      await expect(publish(2)).resolves.toHaveProperty('publishJobId');
    } finally {
      await rollback();
    }
  });
});
