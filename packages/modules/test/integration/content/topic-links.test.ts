import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createContentAdmin, type CmsImport } from '../../../src/content/admin/index.js';
import { createCoursePlan } from '../../../src/content/course-plan/index.js';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { contractErrors } from '../admin/rolled-back-db.js';
import { rolledBackContentDb } from './rolled-back-db.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
const title = { en: 'Course', sv: 'Kurs' };
const name = (n: string) => ({ en: `${n} en`, sv: `${n} sv` });
const label = (n: string) => `"${n} sv / ${n} en"`;
/** `list('A', 'B:A')`: A without links given, and B, which builds on A. `'A:'` is an empty list. */
const list = (...entries: string[]): CmsImport => ({
  topics: entries.map((entry) => {
    const [topic = '', on] = entry.split(':');
    return { title: name(topic), ...(on === undefined ? {} : { buildsOn: on.split(',').filter(Boolean).map(name) }) };
  }),
});
const refused = (path: string, message: unknown) => ({ code: 'VALIDATION_FAILED', extra: { errors: [{ path, message }] } });
const cycle = (...names: string[]) => `A topic cannot build on itself, also not through others: ${names.map(label).join(' builds on ')}`;

type Cms = ReturnType<typeof createContentAdmin>;

async function withCourse(run: (t: { db: ModuleDb; cms: Cms; owner: pg.Client; courseId: string; links: () => Promise<Record<string, string[]>>; id: (n: string) => Promise<string>; add: (file: CmsImport) => ReturnType<Cms['importFile']> }) => Promise<void>) {
  const { db, owner, rollback } = await rolledBackContentDb(url as string);
  try {
    const cms = createContentAdmin(db);
    const { courseId } = await cms.createCourse(author, { title });
    const topics = async () => (await cms.getCourse(author, courseId)).topics ?? [];
    await run({
      db,
      cms,
      owner,
      courseId,
      add: async (file) => {
        expect(contractErrors('CmsImport', file)).toEqual([]);
        const result = await cms.importFile(author, courseId, file);
        expect(contractErrors('CmsImportResult', result)).toEqual([]);
        return result;
      },
      id: async (n) => (await topics()).find((t) => t.title.en === name(n).en)?.topicId ?? '',
      links: async () => {
        const all = await topics();
        const short = new Map(all.map((t) => [t.topicId, t.title.en.replace(' en', '')]));
        return Object.fromEntries(all.map((t) => [short.get(t.topicId), (t.buildsOn ?? []).map((id) => short.get(id) ?? id)]));
      },
    });
  } finally {
    await rollback();
  }
}

describe.skipIf(url === undefined)('topics that build on others, against Postgres as qm_content', () => {
  it('sets, keeps and removes the links of one topic', async () => {
    await withCourse(async ({ cms, courseId, links }) => {
      const a = await cms.createTopic(author, courseId, { title: name('A') });
      const b = await cms.createTopic(author, courseId, { title: name('B'), buildsOn: [a.topicId] });
      expect(contractErrors('CmsTopic', b)).toEqual([]);
      expect(await links()).toEqual({ A: [], B: ['A'] });
      expect(await cms.renameTopic(author, courseId, b.topicId, { title: name('B2') })).toEqual({ topicId: b.topicId, title: name('B2'), buildsOn: [a.topicId], bookSections: [] });
      expect(await links()).toEqual({ A: [], B2: ['A'] });
      await expect(cms.renameTopic(author, courseId, a.topicId, { title: name('A2'), buildsOn: [b.topicId] })).rejects.toMatchObject(refused('buildsOn', cycle('A2', 'B2', 'A2')));
      await expect(cms.renameTopic(author, courseId, a.topicId, { title: name('A2'), buildsOn: [a.topicId] })).rejects.toMatchObject(refused('buildsOn', cycle('A2', 'A2')));
      expect(await links()).toEqual({ A: [], B2: ['A'] });
      await cms.renameTopic(author, courseId, b.topicId, { title: name('B2'), buildsOn: [] });
      expect(await links()).toEqual({ A: [], B2: [] });
    });
  });

  it('refuses a topic of another course', async () => {
    await withCourse(async ({ cms, courseId, links }) => {
      const { courseId: other } = await cms.createCourse(author, { title });
      const { topicId: foreign } = await cms.createTopic(author, other, { title: name('X') });
      const { topicId } = await cms.createTopic(author, courseId, { title: name('A') });
      const problem = refused('buildsOn', `${foreign} is not a topic of this course`);
      await expect(cms.renameTopic(author, courseId, topicId, { title: name('A'), buildsOn: [foreign] })).rejects.toMatchObject(problem);
      await expect(cms.createTopic(author, courseId, { title: name('B'), buildsOn: [foreign] })).rejects.toMatchObject(problem);
      expect(await links()).toEqual({ A: [] });
    });
  });

  it('imports a list in any order, also twice, and adaptive reads the links at once', async () => {
    await withCourse(async ({ db, cms, courseId, links, add, id }) => {
      const file = list('C:B,A,B', 'B:A', 'D');
      const { newTopics, ...rest } = await add(file);
      expect(rest).toEqual({ exercises: 0, examQuestions: 0 });
      expect(newTopics.map((t) => [t.title.en, t.buildsOn?.length])).toEqual([['C en', 2], ['B en', 1], ['A en', 0], ['D en', 0]]);
      expect(await links()).toEqual({ A: [], B: ['A'], C: ['B', 'A'], D: [] });
      expect((await add(file)).newTopics).toEqual([]);
      expect(await links()).toEqual({ A: [], B: ['A'], C: ['B', 'A'], D: [] });
      expect((await createCoursePlan(db).topicLinks()).get(await id('C'))).toEqual([await id('B'), await id('A')]);

      // Only the named topics with `buildsOn` change; an empty list removes, an entry without it keeps.
      await add(list('B:', 'C', 'D:A'));
      expect(await links()).toEqual({ A: [], B: [], C: ['B', 'A'], D: ['A'] });
      expect((await cms.getCourse(author, courseId)).topics).toHaveLength(4);
    });
  });

  it('takes ten links', async () => {
    await withCourse(async ({ links, add }) => {
      const ten = Array.from({ length: 10 }, (_, i) => `T${i}`);
      await add(list(`Z:${ten.join(',')}`));
      expect((await links())['Z']).toEqual(ten);
      expect(contractErrors('CmsImport', list(`Z:${ten.join(',')},T10`))).not.toEqual([]);
    });
  });

  it.each<[string, CmsImport, string, string]>([
    ['one topic', list('N', 'A:A'), 'topics.1.buildsOn', cycle('A', 'A')],
    ['two', list('A:B', 'B:A'), 'topics.0.buildsOn', cycle('A', 'B', 'A')],
    ['three', list('N:A', 'A:B', 'B:C', 'C:A'), 'topics.1.buildsOn', cycle('A', 'B', 'C', 'A')],
    ['links that the course already has', list('N', 'P:Q'), 'topics.1.buildsOn', cycle('P', 'Q', 'P')],
  ])('refuses a file with a cycle of %s and creates nothing', async (_, file, path, message) => {
    await withCourse(async ({ links, add }) => {
      await add(list('Q:P'));
      const lesson = { title: name('L'), versions: { en: { body: 'x' }, sv: { body: 'x' } } };
      await expect(add({ ...file, lesson })).rejects.toMatchObject(refused(path, message));
      expect(await links()).toEqual({ P: [], Q: ['P'] });
    });
  });

  it('turns a link around in one list, and is not stopped by a cycle elsewhere in the course', async () => {
    await withCourse(async ({ links, add, id, owner }) => {
      await add(list('B:A', 'X', 'Y'));
      for (const [topic, on] of [['X', 'Y'], ['Y', 'X']] as const) await owner.query('update content.topics set builds_on = $2 where id = $1', [await id(topic), [await id(on)]]);
      await add(list('A:B', 'B:', 'X'));
      expect(await links()).toEqual({ A: ['B'], B: [], X: ['Y'], Y: ['X'] });
      await add(list('Z:X'));
      expect((await links())['Z']).toEqual(['X']);
      await expect(add(list('X:Y'))).rejects.toMatchObject(refused('topics.0.buildsOn', cycle('X', 'Y', 'X')));
    });
  });

  it('refuses a topic that is in the list twice, and a name that matches in one language only', async () => {
    await withCourse(async ({ links, add }) => {
      await add(list('A'));
      const half = { en: 'A en', sv: 'Annat' };
      const shares = expect.stringContaining('shares a name with "A sv / A en"');
      await expect(add(list('B:A', 'C', 'B:C'))).rejects.toMatchObject(refused('topics.2.title', '"B sv / B en" is in the list more than once'));
      await expect(add({ topics: [{ title: name('B') }, { title: half }] })).rejects.toMatchObject(refused('topics.1.title', shares));
      await expect(add({ topics: [{ title: name('B'), buildsOn: [name('C'), half] }] })).rejects.toMatchObject(refused('topics.0.buildsOn.1', shares));
      expect(await links()).toEqual({ A: [] });
    });
  });

  it('leaves the links alone when a file has no list, and uses the topics of the list in its questions', async () => {
    await withCourse(async ({ links, add }) => {
      const question = (n: number) => ({ type: 'numeric' as const, stem: { en: `1 + ${n}?`, sv: `1 + ${n}?` }, answerKey: 1 + n, topics: [name('B')] });
      expect((await add({ ...list('B:A'), examQuestions: [question(1)] })).newTopics).toHaveLength(2);
      expect((await add({ examQuestions: [question(2)] })).newTopics).toEqual([]);
      expect(await links()).toEqual({ A: [], B: ['A'] });
    });
  });

  it('lets only one of two saves at the same time through when together they would close a cycle', async () => {
    // Needs connections that really commit, so it removes what it made.
    const db = createModuleDb('content', { connectionString: url as string });
    const owner = new pg.Client({ connectionString: url });
    await owner.connect();
    const cms = createContentAdmin(db);
    const { courseId } = await cms.createCourse(author, { title });
    try {
      const { newTopics } = await cms.importFile(author, courseId, list('A', 'B'));
      const [a = '', b = ''] = newTopics.map((t) => t.topicId);
      const settled = await Promise.allSettled([
        cms.renameTopic(author, courseId, a, { title: name('A'), buildsOn: [b] }),
        cms.renameTopic(author, courseId, b, { title: name('B'), buildsOn: [a] }),
      ]);
      expect(settled.map((s) => s.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(settled.find((s) => s.status === 'rejected')).toMatchObject({ reason: { code: 'VALIDATION_FAILED' } });
      expect((await cms.getCourse(author, courseId)).topics.map((t) => t.buildsOn?.length).sort()).toEqual([0, 1]);
    } finally {
      await owner.query('delete from content.topics where course_id = $1', [courseId]);
      await owner.query('delete from content.courses where id = $1', [courseId]);
      await owner.end();
      await db.end();
    }
  });
});
