import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { catalogRows, courseProgress, lessonForProgress, outlineLessons, publishedExercises, publishedLesson } from './content-repo.js';

const ID = '01JF9A00000000000000000002';

async function sqlOf(read: Parameters<ReturnType<typeof fakeDb>['db']['run']>[1]): Promise<string> {
  const { db, calls } = fakeDb();
  await db.run({ kind: 'system' }, read);
  return calls.map((c) => c.text.replace(/\s+/g, ' ')).join('\n');
}

describe('student read queries', () => {
  const reads = {
    catalog: (tx) => catalogRows(tx, 'sv'),
    outline: (tx) => outlineLessons(tx, ID, 'sv'),
    lesson: (tx) => publishedLesson(tx, ID, ID, 'sv'),
    exercises: (tx) => publishedExercises(tx, ID, ID, 'sv', true),
    progress: (tx) => lessonForProgress(tx, ID),
    courseProgress: (tx) => courseProgress(tx, ID),
  } satisfies Record<string, Parameters<typeof sqlOf>[0]>;

  it.each(Object.entries(reads))('%s skips unpublished items', async (_, read) => {
    expect(await sqlOf(read)).toContain('i.unpublished_at is null');
  });

  it.each(Object.entries(reads))('%s uses the per-locale live version, never the shared one', async (_, read) => {
    const sql = await sqlOf(read);
    expect(sql).toMatch(/published_version_sv/);
    expect(sql).not.toMatch(/published_version(?!_)/);
  });

  it('counts only free exercises of free lessons as something to practise, because the catalogue is public', async () => {
    const sql = await sqlOf(reads.catalog);
    expect(sql).toMatch(/with lessons as materialized \([^;]*i\.item_type = 'lesson' and not i\.premium\), exercises as/);
    expect(sql).toContain("i.item_type = 'exercise' and not i.premium)");
    expect(sql).toContain('join lessons l on l.id = e.lesson_id and l.course_id = e.course_id');
  });

  it('joins the requested locale to its own live version', async () => {
    expect(await sqlOf(reads.lesson)).toContain(
      "v.locale = $1 and v.status = 'published' and v.version = (case $1::text when 'sv' then i.published_version_sv else i.published_version_en end)",
    );
  });
});
