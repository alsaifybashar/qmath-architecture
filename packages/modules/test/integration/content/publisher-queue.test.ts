import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createContentPublisher, type PublishStore } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres (the owner, for fixtures).
const url = process.env['QMATH_TEST_DATABASE_URL'];
const noop = async () => undefined;
const store: PublishStore = { putPublic: noop, putPremium: noop, putPrivate: noop };

// Two publishers need two connections, so this test commits its rows and deletes them. Its jobs unpublish, which emits no event.
describe.skipIf(url === undefined)('two publishers at once against Postgres', () => {
  it('the extra one reads and hides nothing, and the first finishes every message on its first read', async () => {
    const owner = new pg.Client({ connectionString: url });
    const dbs = [createModuleDb('content', { connectionString: url as string }), createModuleDb('content', { connectionString: url as string })] as const;
    const courseId = ulid();
    const jobs = [ulid(), ulid(), ulid()];
    const messages = async (table: 'q' | 'a') =>
      (
        await owner.query<{ read_ct: number; visible: boolean }>(
          `select read_ct, vt <= clock_timestamp() as visible from pgmq.${table}_content_publish where message ->> 'jobId' = any($1) order by msg_id`,
          [jobs],
        )
      ).rows;
    let release = () => {};
    let first: Promise<unknown> = Promise.resolve();
    await owner.connect();
    try {
      const { rows } = await owner.query('select 1 from pgmq.q_content_publish');
      expect(rows, 'the publish queue must be empty: this test would drain it into a fake store').toHaveLength(0);
      await owner.query(`insert into content.courses (id, slug, created_by, title) values ($1, $2, $3, '{"en": "Synthetic course", "sv": "Syntetisk kurs"}')`, [courseId, courseId.toLowerCase(), ulid()]);
      for (const jobId of jobs) {
        const itemId = ulid();
        await owner.query(`insert into content.items (id, course_id, item_type, created_by) values ($1, $2, 'lesson', $3)`, [itemId, courseId, ulid()]);
        await owner.query(`insert into content.publish_jobs (id, item_id, version, action, requested_by) values ($1, $2, 1, 'unpublish', $3)`, [jobId, itemId, ulid()]);
        await owner.query(`select pgmq.send('content_publish', $1::jsonb)`, [JSON.stringify({ jobId })]);
      }

      const released = new Promise<void>((resolve) => (release = resolve));
      let started = () => {};
      const working = new Promise<void>((resolve) => (started = resolve));
      const putPublic = async () => {
        started();
        await released;
      };
      const drain = createContentPublisher({ db: dbs[0], store: { ...store, putPublic }, purge: noop })();
      first = drain.catch(() => undefined);
      await Promise.race([working, drain]);

      expect(await createContentPublisher({ db: dbs[1], store, purge: noop })()).toMatchObject({ read: 0, busy: 1 });
      expect(await messages('q')).toEqual([
        { read_ct: 1, visible: false },
        { read_ct: 0, visible: true },
        { read_ct: 0, visible: true },
      ]);

      release();
      expect(await drain).toMatchObject({ read: 3, succeeded: 3, busy: 0 });
      expect((await messages('a')).map((m) => m.read_ct)).toEqual([1, 1, 1]);
      expect((await owner.query('select distinct status from content.publish_jobs where id = any($1)', [jobs])).rows).toEqual([{ status: 'succeeded' }]);
    } finally {
      release();
      await first;
      for (const table of ['q', 'a']) await owner.query(`delete from pgmq.${table}_content_publish where message ->> 'jobId' = any($1)`, [jobs]);
      await owner.query('delete from content.publish_jobs where id = any($1)', [jobs]);
      await owner.query('delete from content.items where course_id = $1', [courseId]);
      await owner.query('delete from content.courses where id = $1', [courseId]);
      await Promise.all([owner.end(), ...dbs.map((db) => db.end())]);
    }
  });
});

// Commits its rows and deletes them, like the test above: the job lock only matters between connections.
describe.skipIf(url === undefined)('restoring the public files while another session holds the job lock', () => {
  it('waits for the lock, and reports a lock that does not come free', async () => {
    const owner = new pg.Client({ connectionString: url });
    const holder = new pg.Client({ connectionString: url });
    const db = createModuleDb('content', { connectionString: url as string });
    const courseId = ulid();
    const jobs: string[] = [];
    const errors: unknown[] = [];
    const keys: string[] = [];
    const publish = createContentPublisher({
      db,
      store: { ...store, putPublic: async (key) => void keys.push(key) },
      purge: noop,
      onError: (error) => void errors.push(error),
    });
    /** A job whose fifth attempt died. */
    const died = async () => {
      const [jobId, itemId] = [ulid(), ulid()];
      jobs.push(jobId);
      await owner.query(`insert into content.items (id, course_id, item_type, created_by) values ($1, $2, 'lesson', $3)`, [itemId, courseId, ulid()]);
      await owner.query(`insert into content.publish_jobs (id, item_id, version, action, requested_by) values ($1, $2, 1, 'unpublish', $3)`, [jobId, itemId, ulid()]);
      await owner.query(`select pgmq.send('content_publish', $1::jsonb)`, [JSON.stringify({ jobId })]);
      await owner.query(`update pgmq.q_content_publish set read_ct = 5 where message ->> 'jobId' = $1`, [jobId]);
    };
    await Promise.all([owner.connect(), holder.connect()]);
    try {
      expect((await owner.query('select 1 from pgmq.q_content_publish')).rows, 'the publish queue must be empty').toHaveLength(0);
      await owner.query(`insert into content.courses (id, slug, created_by, title) values ($1, $2, $3, '{"en": "Synthetic course", "sv": "Syntetisk kurs"}')`, [courseId, courseId.toLowerCase(), ulid()]);
      await holder.query(`select pg_advisory_lock(hashtextextended('content-publisher', 0))`);

      await died();
      expect(await publish()).toMatchObject({ read: 0 });
      expect(keys).toEqual([]);
      expect(errors).toEqual([expect.objectContaining({ cause: expect.objectContaining({ code: '55P03' }) })]);

      await died();
      const drain = publish();
      await new Promise((resolve) => setTimeout(resolve, 500));
      await holder.query('select pg_advisory_unlock_all()');
      await drain;
      const restored = ['en', 'sv'].flatMap((l) => [`${l}/catalog.json`, `${l}/courses/${courseId}/formulas.json`, `${l}/courses/${courseId}/outline.json`, `${l}/search.json`]);
      expect([...keys].sort()).toEqual(restored);
      expect(errors).toHaveLength(1);
      expect((await owner.query('select distinct status from content.publish_jobs where id = any($1)', [jobs])).rows).toEqual([{ status: 'failed' }]);
    } finally {
      await holder.end();
      for (const table of ['q_content_publish', 'a_content_publish', 'q_content_publish_dlq']) await owner.query(`delete from pgmq.${table} where message ->> 'jobId' = any($1)`, [jobs]);
      await owner.query('delete from content.publish_jobs where id = any($1)', [jobs]);
      await owner.query('delete from content.items where course_id = $1', [courseId]);
      await owner.query('delete from content.courses where id = $1', [courseId]);
      await Promise.all([owner.end(), db.end()]);
    }
  }, 60_000);
});

describe.skipIf(url === undefined)('a publish message on its last read against Postgres', () => {
  const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
  const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
  let ctx: Awaited<ReturnType<typeof rolledBackContentDb>>;
  let courseId: string;
  let itemId: string;
  let version: number;
  let jobId: string;

  const requestPublish = () => createContentAdmin(ctx.db).publishVersion(approver, itemId, version, { correlationId: 'corr-publisher-queue-0001' });
  const setReads = (reads: number) =>
    ctx.owner.query(`update pgmq.q_content_publish set read_ct = $1, vt = clock_timestamp() where message ->> 'jobId' = $2`, [reads, jobId]);
  const job = async () => (await ctx.owner.query('select status, error_code from content.publish_jobs where id = $1', [jobId])).rows[0];
  const count = async (table: string) =>
    (await ctx.owner.query<{ n: number }>(`select count(*)::int as n from pgmq.${table} where message ->> 'jobId' = $1`, [jobId])).rows[0]?.n;

  beforeEach(async () => {
    ctx = await rolledBackContentDb(url as string);
    try {
      await ctx.owner.query('delete from pgmq.q_content_publish');
      const cms = createContentAdmin(ctx.db);
      ({ courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } }));
      ({ itemId } = await cms.createLesson(author, courseId, { title: { en: 'Synthetic lesson', sv: 'Syntetisk lektion' }, premium: false }));
      ({ version } = await cms.createVersion(author, itemId, { locale: 'en', body: '# Lesson\n\n:::formula Rule\n$x$\n:::', changeNote: 'first draft' }));
      await cms.submitVersion(author, itemId, version);
      await cms.approveVersion(approver, itemId, version);
      ({ publishJobId: jobId } = await requestPublish());
    } catch (error) {
      await ctx.rollback();
      throw error;
    }
  });
  afterEach(() => ctx.rollback());

  it('a fifth attempt that fails fails the job, and the next read dead-letters the message', async () => {
    const putPublic = async () => {
      throw new Error('storage down');
    };
    const publish = createContentPublisher({ db: ctx.db, store: { ...store, putPublic }, purge: noop });
    await setReads(3);
    expect(await publish()).toMatchObject({ read: 1, retried: 1 });
    expect(await job()).toEqual({ status: 'queued', error_code: 'PUBLISH_ERROR' });
    await setReads(4);
    expect(await publish()).toMatchObject({ read: 1, failed: 1 });
    expect(await job()).toEqual({ status: 'failed', error_code: 'PUBLISH_ERROR' });
    await setReads(5);
    expect(await publish()).toMatchObject({ read: 0 });
    expect([await count('q_content_publish'), await count('q_content_publish_dlq')]).toEqual([0, 1]);
  });

  it.each([
    ['a fifth attempt that fails', 'en'],
    ['a fifth attempt that fails', 'sv'],
    ['a fifth attempt that died', 'en'],
    ['a fifth attempt that died', 'sv'],
  ])('%s, after a write of %s/catalog.json failed, leaves every public file as it was', async (ending, locale) => {
    const files = new Map<string, string>();
    let down = false;
    const putPublic = async (key: string, json: string) => {
      if (down && key === `${locale}/catalog.json`) {
        down = false;
        throw new Error('storage down');
      }
      if (/(catalog|search|outline|formulas)\.json$/.test(key)) files.set(key, json);
    };
    const errors: unknown[] = [];
    const publish = createContentPublisher({ db: ctx.db, store: { ...store, putPublic }, purge: noop, onError: (error) => void errors.push(error) });
    const cms = createContentAdmin(ctx.db);
    // The first lesson of the course is live; the second one would bring the first formula sheet entry in Swedish and a new topic.
    expect(await publish()).toMatchObject({ succeeded: 1 });
    const before = new Map(files);
    expect(before.size).toBe(8);
    const { topicId } = await cms.createTopic(author, courseId, { title: { en: 'Sums', sv: 'Summor' } });
    ({ itemId } = await cms.createLesson(author, courseId, { title: { en: 'Never live', sv: 'Aldrig publicerad' }, premium: false }));
    await ctx.owner.query('update content.items set topic_ids = $2 where id = $1', [itemId, [topicId]]);
    ({ version } = await cms.createVersion(author, itemId, { locale: 'sv', body: '# Lektion\n\n:::formula Regel\n$y$\n:::', changeNote: 'first draft' }));
    await cms.submitVersion(author, itemId, version);
    await cms.approveVersion(approver, itemId, version);
    ({ publishJobId: jobId } = await requestPublish());

    down = true;
    await setReads(3);
    expect(await publish()).toMatchObject({ retried: 1 });
    for (const file of [`sv/courses/${courseId}/outline.json`, 'sv/search.json', `sv/courses/${courseId}/formulas.json`]) expect(files.get(file)).toContain(itemId);
    expect(files.get(`${locale === 'en' ? 'sv' : 'en'}/catalog.json`)).toContain(topicId);

    if (ending === 'a fifth attempt that died') {
      await setReads(5);
      expect(await publish()).toMatchObject({ read: 0 });
    } else {
      down = true;
      await setReads(4);
      expect(await publish()).toMatchObject({ failed: 1 });
    }
    expect(await job()).toEqual({ status: 'failed', error_code: 'PUBLISH_ERROR' });
    expect(files).toEqual(before);
    expect(errors).toEqual([]);
  });

  it('a fifth attempt that died fails the job when the message is dead-lettered, so the item can be published again', async () => {
    await setReads(5);
    await expect(requestPublish()).rejects.toMatchObject({ code: 'CONFLICT' });
    const publish = createContentPublisher({ db: ctx.db, store, purge: noop });
    expect(await publish()).toMatchObject({ read: 0, failed: 0 });
    expect(await job()).toEqual({ status: 'failed', error_code: 'PUBLISH_ERROR' });
    expect([await count('q_content_publish'), await count('q_content_publish_dlq')]).toEqual([0, 1]);

    await requestPublish();
    expect(await publish()).toMatchObject({ read: 1, succeeded: 1 });
  });
});

describe.skipIf(url === undefined)('the public search files against Postgres', () => {
  const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
  const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
  const correlationId = 'corr-publisher-search-0001';

  it('hold the published lessons of each language with their own and their exercise topics and headings, no lesson text, and lose an unpublished one', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      await owner.query('delete from pgmq.q_content_publish');
      const cms = createContentAdmin(db);
      const files = new Map<string, string>();
      const publish = createContentPublisher({ db, store: { ...store, putPublic: async (key, json) => void files.set(key, json) }, purge: noop });
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { topicId } = await cms.createTopic(author, courseId, { title: { en: 'Sums', sv: 'Summor' } });
      const search = (locale: string) => (JSON.parse(files.get(`${locale}/search.json`) ?? '') as { lessons: { courseId: string }[] }).lessons.filter((l) => l.courseId === courseId);
      const lesson = async (premium: boolean) =>
        (await cms.createLesson(author, courseId, { title: { en: 'Synthetic lesson', sv: 'Syntetisk lektion' }, premium })).itemId;
      const draft = (itemId: string, locale: 'en' | 'sv', body: string) => cms.createVersion(author, itemId, { locale, body, changeNote: 'first draft' });
      const goLive = async (itemId: string, version: number) => {
        await cms.submitVersion(author, itemId, version);
        await cms.approveVersion(approver, itemId, version);
        await cms.publishVersion(approver, itemId, version, { correlationId });
        expect((await publish()).succeeded).toBe(1);
      };

      const [premium, free, unpublished] = [await lesson(true), await lesson(false), await lesson(false)];
      // The CMS sets no topics on a lesson, but the dev seed does.
      await owner.query('update content.items set topic_ids = $2 where id = $1', [free, [topicId]]);
      await draft(unpublished, 'en', '# Secret draft');
      for (const [itemId, locale, body] of [
        [premium, 'en', '# Adding\n\nSecret premium text'],
        [premium, 'sv', '# Addera\n\nSecret premium text'],
        [free, 'en', '# Counting\n\nText'],
      ] as const) {
        await goLive(itemId, (await draft(itemId, locale, body)).version);
      }
      expect(search('sv')).toMatchObject([{ lessonId: premium, topics: [] }]);
      const both = { en: 'Secret 2 + 2', sv: 'Secret 2 + 2' };
      const exercise = await cms.createExercise(author, courseId, { type: 'numeric', stem: both, answerKey: 4, tolerance: 0.01, solution: both, lessonId: premium, topicIds: [topicId] });
      await goLive(exercise.questionId, 1);
      await draft(free, 'en', '# Secret next version');

      const entry = (lessonId: string, isPremium: boolean, title: string, topic: string, heading: string) => ({ lessonId, courseId, title, premium: isPremium, topics: [topic], headings: [heading] });
      const live = [entry(premium, true, 'Synthetic lesson', 'Sums', 'Adding'), entry(free, false, 'Synthetic lesson', 'Sums', 'Counting')];
      expect(search('en')).toHaveLength(2);
      expect(search('en')).toEqual(expect.arrayContaining(live));
      expect(search('sv')).toEqual([entry(premium, true, 'Syntetisk lektion', 'Summor', 'Addera')]);
      expect([...files.values()].join()).not.toContain('Secret');

      await cms.unpublishItem(approver, premium, { correlationId });
      expect((await publish()).succeeded).toBe(1);
      expect(search('en')).toEqual([live[1]]);
      expect(search('sv')).toEqual([]);
    } finally {
      await rollback();
    }
  });
});

describe.skipIf(url === undefined)('the public formula sheets against Postgres', () => {
  const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
  const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
  const correlationId = 'corr-publisher-formulas-01';

  it('hold only the live formulas of free lessons in each language, and lose those of an unpublished lesson', async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      await owner.query('delete from pgmq.q_content_publish');
      const cms = createContentAdmin(db);
      const files = new Map<string, string>();
      const publish = createContentPublisher({ db, store: { ...store, putPublic: async (key, json) => void files.set(key, json) }, purge: noop });
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const sheet = (locale: string) => JSON.parse(files.get(`${locale}/courses/${courseId}/formulas.json`) ?? '') as unknown;
      const formula = (title: string) => `:::formula ${title}\n$x$\n:::`;
      const lesson = async (premium: boolean) =>
        (await cms.createLesson(author, courseId, { title: { en: 'Synthetic lesson', sv: 'Syntetisk lektion' }, premium })).itemId;
      const draft = (itemId: string, locale: 'en' | 'sv', body: string) => cms.createVersion(author, itemId, { locale, body, changeNote: 'first draft' });
      const goLive = async (itemId: string, locale: 'en' | 'sv', body: string) => {
        const { version } = await draft(itemId, locale, body);
        await cms.submitVersion(author, itemId, version);
        await cms.approveVersion(approver, itemId, version);
        await cms.publishVersion(approver, itemId, version, { correlationId });
        expect((await publish()).succeeded).toBe(1);
      };

      const [free, premium, unpublished] = [await lesson(false), await lesson(true), await lesson(false)];
      await draft(unpublished, 'en', formula('Secret draft'));
      await goLive(free, 'en', `Secret text\n\n${formula('Sum')}`);
      const live = { locale: 'en', courseId, title: 'Synthetic course', lessons: [{ lessonId: free, title: 'Synthetic lesson', markdown: formula('Sum') }], premiumFormulas: false };
      expect(sheet('en')).toEqual(live);
      expect(sheet('sv')).toEqual({ locale: 'sv', courseId, title: 'Syntetisk kurs', lessons: [], premiumFormulas: false });

      await draft(free, 'en', formula('Secret next version'));
      await goLive(premium, 'en', formula('Secret premium'));
      expect(sheet('en')).toEqual({ ...live, premiumFormulas: true });
      expect([...files].filter(([key]) => key.endsWith('formulas.json')).join()).not.toContain('Secret');

      await cms.unpublishItem(approver, free, { correlationId });
      expect((await publish()).succeeded).toBe(1);
      expect(sheet('en')).toEqual({ ...live, lessons: [], premiumFormulas: true });
    } finally {
      await rollback();
    }
  });
});
