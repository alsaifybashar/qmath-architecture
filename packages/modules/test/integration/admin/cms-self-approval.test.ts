import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createWithAdmin, isOnlyActiveAdmin } from '../../../src/admin/index.js';
import { adminClaims, invoke, NOW, req } from '../../../src/admin/api/admin.test-helper.js';
import { createCmsHandlers, createContentAdmin } from '../../../src/content/admin/index.js';
import { rolledBackAdminDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in one rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('ADR-0054 content self-approval, against Postgres', () => {
  it('lets the only active admin approve their own version, audited, and keeps two people otherwise', async () => {
    const { db, dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const solo = ulid();
      const second = ulid();
      const addAdmin = (userId: string, roles: string) =>
        owner.query('insert into admin.admins (admin_id, user_id, roles) values ($1, $2, $3)', [ulid(), userId, roles]);
      await owner.query('update admin.admins set disabled_at = now() where disabled_at is null');
      // No admin-super: RLS shows this admin only their own row, so the count must not come from their view.
      await addAdmin(solo, '{cms-editor,cms-reviewer}');

      const author = { adminId: solo, groups: ['cms-editor' as const] };
      const withAdmin = createWithAdmin({ db, verifyToken: async (token) => adminClaims({ 'qm:uid': token }), now: () => NOW, log: () => undefined });
      const cms = createContentAdmin(dbFor('content'), (adminId) => isOnlyActiveAdmin(db, adminId));
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const inReview = async () => {
        const { itemId } = await cms.createLesson(author, courseId, { title: { en: 'Synthetic lesson', sv: 'Syntetisk lektion' } });
        await cms.createVersion(author, itemId, { locale: 'en', body: '# Synthetic', changeNote: 'first draft' });
        await cms.submitVersion(author, itemId, 1);
        return itemId;
      };
      const approve = (itemId: string, token: string, port = cms) =>
        invoke(createCmsHandlers(withAdmin, port).approveCmsItemVersion, req(`/v1/cms/items/${itemId}/versions/1/approve`, { token, method: 'POST' }), {
          params: Promise.resolve({ itemId, version: '1' }),
        });
      const row = async (itemId: string) =>
        (await owner.query('select status, reviewer_id, self_approved from content.item_versions where item_id = $1', [itemId])).rows[0];
      const outcome = async (itemId: string) =>
        (await owner.query(
          `select result, reason from admin.audit_log where action = 'cms.version.approve' and phase = 'outcome' and target_id = $1 order by seq desc limit 1`,
          [itemId],
        )).rows[0];
      const untouched = { status: 'review', reviewer_id: null, self_approved: false };

      const own = await inReview();
      expect(await approve(own, solo)).toMatchObject({ status: 200, body: { state: 'approved' } });
      expect(await row(own)).toEqual({ status: 'approved', reviewer_id: solo, self_approved: true });
      expect(await outcome(own)).toEqual({ result: 'SUCCESS', reason: expect.stringContaining('Self-approval') });

      const unchecked = await inReview();
      const failing = createContentAdmin(dbFor('content'), async () => Promise.reject(new Error('admin database down')));
      expect(await approve(unchecked, solo, failing)).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      expect(await row(unchecked)).toEqual(untouched);
      expect(await outcome(unchecked)).toEqual({ result: 'FAILURE', reason: null });

      await addAdmin(second, '{cms-reviewer}');
      const pair = await inReview();
      expect(await approve(pair, solo)).toMatchObject({ status: 403, code: 'FORBIDDEN' });
      expect(await row(pair)).toEqual(untouched);
      expect(await approve(pair, second)).toMatchObject({ status: 200 });
      expect(await row(pair)).toEqual({ status: 'approved', reviewer_id: second, self_approved: false });
      expect(await outcome(pair)).toEqual({ result: 'SUCCESS', reason: null });

      await owner.query('update admin.admins set disabled_at = now() where user_id = $1', [second]);
      expect(await isOnlyActiveAdmin(db, second)).toBe(false);
      const again = await inReview();
      expect(await approve(again, solo)).toMatchObject({ status: 200 });
      expect(await row(again)).toEqual({ status: 'approved', reviewer_id: solo, self_approved: true });
    } finally {
      await rollback();
    }
  });
});
