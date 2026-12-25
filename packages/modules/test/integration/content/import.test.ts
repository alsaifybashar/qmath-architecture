import { readFileSync } from 'node:fs';
import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createContentAdmin, type CmsImport } from '../../../src/content/admin/index.js';
import { createModuleDb } from '../../../src/db.js';
import { contractErrors } from '../admin/rolled-back-db.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const ROOT = new URL('../../../../../', import.meta.url);
// The console's own parser on the files authors copy, so parser, contract and import cannot drift apart.
const { parseImportFile } = (await import(new URL('apps/admin/features/cms/import-file.ts', ROOT).href)) as {
  parseImportFile: (text: string) => { ok: true; file: CmsImport } | { ok: false; errors: unknown[] };
};
const sample = (name: string): CmsImport => {
  const parsed = parseImportFile(readFileSync(new URL(`docs/operations/sample-course/${name}.txt`, ROOT), 'utf8'));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.file;
};
const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
const title = { en: 'Sample course', sv: 'Exempelkurs' };
const question = (n: number, topic = { en: 'Limits', sv: 'Gränsvärden' }) => ({
  type: 'numeric' as const, stem: { en: `What is 3 + ${n}?`, sv: `Vad är 3 + ${n}?` }, answerKey: 3 + n, topics: [topic],
});
const lesson = (over: Partial<NonNullable<CmsImport['lesson']>> = {}): NonNullable<CmsImport['lesson']> => ({
  title: { en: 'Limits', sv: 'Gränsvärden' }, versions: { en: { body: 'Text' }, sv: { body: 'Text' } }, ...over,
});
const COUNTS = `select (select count(*) from content.items where course_id = $1)::int as items,
  (select count(*) from content.item_versions v join content.items i on i.id = v.item_id where i.course_id = $1)::int as versions,
  (select count(*) from content.questions)::int as questions, (select count(*) from content.topics where course_id = $1)::int as topics,
  (select chapters from content.courses where id = $1) as chapters`;

async function withCourse(run: (t: { cms: ReturnType<typeof createContentAdmin>; owner: pg.Client; courseId: string; counts: () => Promise<Record<string, unknown>> }) => Promise<void>) {
  const { db, owner, rollback } = await rolledBackContentDb(url as string);
  try {
    const cms = createContentAdmin(db);
    const { courseId } = await cms.createCourse(author, { title });
    await run({ cms, owner, courseId, counts: async () => (await owner.query(COUNTS, [courseId])).rows[0] });
  } finally {
    await rollback();
  }
}

describe.skipIf(url === undefined)('course file import against Postgres as qm_content', () => {
  it('imports the whole sample course as drafts in file order, and refuses every file the second time', async () => {
    await withCourse(async ({ cms, owner, courseId, counts }) => {
      const names = ['lesson-1', 'lesson-2', 'exam-questions', 'exam'];
      const results = [];
      for (const name of names) {
        expect(contractErrors('CmsImport', sample(name))).toEqual([]);
        results.push(await cms.importFile(author, courseId, sample(name)));
      }
      for (const r of results) expect(contractErrors('CmsImportResult', r)).toEqual([]);
      const [one, two, questions, exam] = results;
      expect(one).toMatchObject({ exercises: 4, examQuestions: 0, newChapter: { sv: 'Derivata', en: 'Derivatives' } });
      expect(two).not.toHaveProperty('newChapter');
      expect(questions).toMatchObject({ exercises: 0, examQuestions: 5 });
      expect(exam).toMatchObject({ newTopics: [] });

      const course = await cms.getCourse(author, courseId);
      expect(course.chapters.map((c) => c.lessonIds)).toEqual([[one?.lessonId, two?.lessonId]]);
      expect(course.lessons.map((l) => l.lessonId)).toEqual([one?.lessonId, two?.lessonId]);
      expect(course.topics).toHaveLength(new Set(course.topics.map((t) => t.title.sv)).size);
      const { rows: exercises } = await owner.query(
        `select v.body ->> 'stem' as stem from content.items i join content.item_versions v on v.item_id = i.id and v.locale = 'sv'
          where v.body ->> 'lessonId' = $1 order by i.position`,
        [one?.lessonId],
      );
      expect(exercises.map((r) => r.stem)).toEqual(sample('lesson-1').exercises?.map((q) => q.stem.sv));
      const review = await cms.listReview(author, courseId, {}, { cursor: undefined, limit: 50 });
      expect(new Set(review.items.map((e) => e.state))).toEqual(new Set(['draft']));
      expect(review.items.filter((e) => e.itemType === 'lesson').map((e) => [e.itemId, e.version, e.locales])).toEqual(
        [one, two].flatMap((r) => [[r?.lessonId, 1, ['sv']], [r?.lessonId, 2, ['en']]]),
      );
      const [template] = (await cms.listExamTemplates(author, courseId, { cursor: undefined, limit: 20 })).items;
      expect(template).toMatchObject({ durationSec: 1200, questionCount: 5, passRatio: 0.6, selection: { types: ['mc', 'tf', 'numeric', 'symbolic'] } });

      const before = await counts();
      for (const name of names) await expect(cms.importFile(author, courseId, sample(name))).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await counts()).toEqual(before);
    });
  });

  it('creates nothing at all when one part of the file is refused, and names that part', async () => {
    await withCourse(async ({ cms, courseId, counts }) => {
      const before = await counts();
      const chapter = { en: 'New', sv: 'Ny' };
      const file = (bad: object): CmsImport => ({ lesson: lesson({ chapter }), exercises: [question(1), { ...question(2), ...bad }] });
      const refused = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [expect.objectContaining({ path })] } });
      await expect(cms.importFile(author, courseId, file({ solution: { en: '<b>x</b>', sv: 'x' } }))).rejects.toMatchObject(refused('exercises.1.solution.en'));
      await expect(cms.importFile(author, courseId, file({ answerKey: true }))).rejects.toMatchObject(refused('exercises.1.answerKey'));
      const long = { en: { body: 'x'.repeat(20_000) }, sv: { body: 'Text' } };
      await expect(cms.importFile(author, courseId, { lesson: lesson({ versions: long }) })).rejects.toMatchObject({
        extra: { tooLongBy: expect.any(Number), errors: [expect.objectContaining({ path: 'lesson.versions.en.body' })] },
      });
      expect(await counts()).toEqual(before);
    });
  });

  it('refuses a name that matches in one language only, and a title or question the course or the file already has', async () => {
    await withCourse(async ({ cms, courseId, counts }) => {
      await cms.importFile(author, courseId, { lesson: lesson({ chapter: { en: 'One', sv: 'Ett' } }), exercises: [question(1)] });
      const before = await counts();
      const other = { title: { en: 'Series', sv: 'Serier' } };
      const half = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [{ path, message: expect.stringMatching(/ shares a name with ".+ \/ .+", but not both/) }] } });
      await expect(cms.importFile(author, courseId, { examQuestions: [question(2, { en: 'Limit', sv: 'Gränsvärden' })] })).rejects.toMatchObject(half('examQuestions.0.topics.0'));
      await expect(cms.importFile(author, courseId, { examQuestions: [question(2, { en: 'Gränsvärden', sv: 'Limits' })] })).rejects.toMatchObject(half('examQuestions.0.topics.0'));
      await expect(cms.importFile(author, courseId, { lesson: lesson({ ...other, chapter: { en: 'One', sv: 'Första' } }) })).rejects.toMatchObject(half('lesson.chapter'));
      const existing = (...entries: object[]) => ({ code: 'CONFLICT', extra: { existing: entries } });
      await expect(cms.importFile(author, courseId, { lesson: lesson({ title: { en: 'Limits', sv: 'Annat' } }), exercises: [question(1), question(3), question(3)] })).rejects.toMatchObject(
        existing({ path: 'lesson.title', name: 'Annat / Limits' }, { path: 'exercises.0.stem', name: 'Vad är 3 + 1? / What is 3 + 1?' }, { path: 'exercises.2.stem', name: 'Vad är 3 + 3? / What is 3 + 3?' }),
      );
      expect(await counts()).toEqual(before);
    });
  });

  it('refuses an admin who is not an editor, and an unknown course', async () => {
    await withCourse(async ({ cms, courseId }) => {
      await expect(cms.importFile({ adminId: ulid(), groups: ['cms-reviewer'] }, courseId, { lesson: lesson() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(cms.importFile(author, ulid(), { lesson: lesson() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  it('creates a file once when it is imported twice at the same moment', async () => {
    // Needs two connections that really commit, so it removes what it made.
    const db = createModuleDb('content', { connectionString: url as string });
    const owner = new pg.Client({ connectionString: url });
    await owner.connect();
    const cms = createContentAdmin(db);
    const { courseId } = await cms.createCourse(author, { title });
    try {
      const settled = await Promise.allSettled([1, 2].map(() => cms.importFile(author, courseId, sample('lesson-1'))));
      expect(settled.map((s) => s.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(settled.find((s) => s.status === 'rejected')).toMatchObject({ reason: { code: 'CONFLICT' } });
      const course = await cms.getCourse(author, courseId);
      expect([course.lessons.length, course.chapters.length, course.chapters[0]?.lessonIds.length]).toEqual([1, 1, 1]);
      expect((await owner.query(COUNTS, [courseId])).rows[0]).toMatchObject({ items: 5, topics: course.topics.length });
    } finally {
      await owner.query('begin');
      await owner.query('set local session_replication_role = replica');
      await owner.query('delete from content.questions where question_id in (select question_id from content.items where course_id = $1)', [courseId]);
      await owner.query('delete from content.item_versions where item_id in (select id from content.items where course_id = $1)', [courseId]);
      for (const table of ['items', 'topics']) await owner.query(`delete from content.${table} where course_id = $1`, [courseId]);
      await owner.query('delete from content.courses where id = $1', [courseId]);
      await owner.query('commit');
      await owner.end();
      await db.end();
    }
  });
});
