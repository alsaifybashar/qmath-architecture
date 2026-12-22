import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createModuleDb } from '../../../src/db.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];

// Two saves at once need two connections, so these transactions commit and the test deletes its own course.
describe.skipIf(url === undefined)('two editors on one course, against Postgres', () => {
  const db = createModuleDb('content', { connectionString: url ?? '' });
  const editor: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
  afterAll(async () => {
    await db.end();
    const owner = new pg.Client({ connectionString: url });
    await owner.connect();
    await owner.query('delete from content.items where created_by = $1', [editor.adminId]);
    await owner.query('delete from content.courses where created_by = $1', [editor.adminId]);
    await owner.end();
  });

  it('keeps the first of two saves made at the same moment, and refuses every later save from the older course', async () => {
    const cms = createContentAdmin(db);
    const title = { en: 'Shared', sv: 'Delad' };
    const { courseId, updatedAt } = await cms.createCourse(editor, { title });
    if (updatedAt === undefined) throw new Error('no updatedAt');
    const save = (en: string) => cms.updateCourse(editor, courseId, { title, chapters: [{ title: { en, sv: en }, lessonIds: [] }], expectedUpdatedAt: updatedAt });
    const results = await Promise.allSettled([save('A'), save('B')]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'CONFLICT' } });
    const kept = results.find((r) => r.status === 'fulfilled')?.value;
    if (kept?.updatedAt === undefined) throw new Error('no save won');

    const lesson = { title, chapterIndex: 0 };
    await expect(cms.createLesson(editor, courseId, { ...lesson, expectedUpdatedAt: updatedAt })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await cms.getCourse(editor, courseId)).toEqual(kept);
    const { itemId } = await cms.createLesson(editor, courseId, { ...lesson, expectedUpdatedAt: kept.updatedAt });
    expect((await cms.getCourse(editor, courseId)).chapters).toEqual([{ ...kept.chapters[0], lessonIds: [itemId] }]);
  });
});
