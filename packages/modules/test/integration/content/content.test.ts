import type { AdminIdentity } from '@qmath/authz';
import { eventFixtures } from '@qmath/contracts/events';
import { assertPublishable, REPLAY_HEADER, signConsumerToken } from '@qmath/events';
import { createIdempotencyRunner, lowerCaseHeaders, problems, ulid, type HttpResult } from '@qmath/server';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { contractErrors } from '../../../src/content/api/contract.test-helper.js';
import { createContentApi } from '../../../src/content/api/handlers.js';
import { createContentConsumer } from '../../../src/content/events/index.js';
import { contentMaintenance } from '../../../src/content/ops/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres (the owner, for fixtures).
// Every test runs in one transaction that is rolled back, so the shared database keeps no rows.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const SECRET = 'current-secret-for-tests-0123456789';
const ENTITLEMENT_KEY = 'entitlement-key-for-tests-0123456789abcdef';
const CORR = 'corr-content-it-0001';

interface Ctx {
  db: ModuleDb;
  owner: pg.Client;
  rollback: () => Promise<void>;
  student: string;
  courseId: string;
  freeLesson: string;
  premiumLesson: string;
  exerciseId: string;
  stored: string[];
}

const editor = (): AdminIdentity => ({ adminId: ulid(), groups: ['cms-editor'] });
const reviewer = (): AdminIdentity => ({ adminId: ulid(), groups: ['cms-reviewer'] });

/** Author, review and publish one locale of a lesson through the CMS port and the publisher, as production does. */
async function publishLesson(ctx: Ctx, courseId: string, premium: boolean, markdown: string, files = new Map<string, string>()): Promise<string> {
  const cms = createContentAdmin(ctx.db);
  const author = editor();
  const item = await cms.createLesson(author, courseId, { title: { en: 'Synthetic lesson', sv: 'Syntetisk lektion' }, premium });
  const { version } = await cms.createVersion(author, item.itemId, { locale: 'en', body: markdown, changeNote: 'first draft' });
  await cms.submitVersion(author, item.itemId, version);
  const approver = reviewer();
  await cms.approveVersion(approver, item.itemId, version);
  await cms.publishVersion(approver, item.itemId, version, { correlationId: CORR });
  const publisher = createContentPublisher({
    db: ctx.db,
    store: {
      putPublic: async (key, json) => {
        ctx.stored.push(key);
        files.set(key, json);
      },
      putPremium: async (key) => void ctx.stored.push(key),
      putPrivate: async (key) => void ctx.stored.push(key),
    },
    purge: async () => undefined,
  });
  expect((await publisher()).succeeded).toBeGreaterThanOrEqual(1);
  return item.itemId;
}

function api(ctx: Ctx, db: ModuleDb = ctx.db) {
  return createContentApi({
    db,
    maintenance: contentMaintenance(db),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'content') }),
    verifyToken: async (token) => {
      if (token !== 'student') throw problems.unauthenticated();
      return { role: 'authenticated', 'qm:uid': ctx.student, 'qm:tenant': 'b2c' };
    },
    accessToken: async (request) => request.headers.get('authorization')?.replace(/^Bearer /, ''),
    entitlementKeys: () => [ENTITLEMENT_KEY],
    configured: () => true,
    version: 'it',
  });
}

const request = (path: string, init: { method?: string; body?: unknown; token?: string; key?: string } = {}) =>
  new Request(`https://qmath.invalid/api/content${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'accept-language': 'en',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(init.key ? { 'idempotency-key': init.key } : {}),
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

/** Calls a handler the way `route()` does with a thrown problem, so tests can assert status and code. */
async function invoke<P>(
  handler: (r: Request, c: { correlationId: string; headers: Record<string, string> }, p: P) => Promise<HttpResult>,
  r: Request,
  params: P,
): Promise<HttpResult & { code?: string }> {
  try {
    return await handler(r, { correlationId: CORR, headers: lowerCaseHeaders(r.headers) }, params);
  } catch (error) {
    const e = error as { code?: string; status?: number };
    if (e.code === undefined || e.status === undefined) throw error;
    return { status: e.status, code: e.code };
  }
}

async function outbox(ctx: Ctx, detailType: string) {
  const { rows } = await ctx.owner.query<{ envelope: unknown }>(
    `select envelope from content.outbox where detail_type = $1 and envelope -> 'meta' ->> 'correlationId' = $2`,
    [detailType, CORR],
  );
  return rows.map((r) => assertPublishable('content', r.envelope));
}

describe.skipIf(url === undefined)('content routes and events against Postgres', () => {
  let ctx: Ctx;

  beforeEach(async () => {
    const { db, owner, rollback } = await rolledBackContentDb(url as string);
    try {
      ctx = { db, owner, rollback, student: ulid(), courseId: '', freeLesson: '', premiumLesson: '', exerciseId: ulid(), stored: [] };
      const course = await createContentAdmin(db).createCourse(editor(), { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      ctx.courseId = course.courseId;
      ctx.freeLesson = await publishLesson(ctx, ctx.courseId, false, '# Free synthetic lesson');
      ctx.premiumLesson = await publishLesson(ctx, ctx.courseId, true, '# Premium synthetic lesson');
      // The CMS port has no exercise authoring yet, so the live exercise is a fixture row.
      await owner.query(
        `insert into content.items (id, course_id, item_type, created_by, published_version, published_version_en) values ($1, $2, 'exercise', $3, 1, 1)`,
        [ctx.exerciseId, ctx.courseId, ulid()],
      );
      await owner.query(
        `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, published_at)
         values ($1, 1, 'en', 'published', $2, repeat('a', 64), $3, $4, now())`,
        [ctx.exerciseId, JSON.stringify({ lessonId: ctx.freeLesson, type: 'numeric', stem: 'What is 2 + 2?' }), ulid(), ulid()],
      );
    } catch (error) {
      await rollback();
      throw error;
    }
  });

  afterEach(async () => ctx.rollback());

  it('publishing through the CMS port emits content.published and writes the bundle, outline and catalogue', async () => {
    const published = await outbox(ctx, 'content.published');
    expect(published.map((e) => (e.data as { itemId: string }).itemId).sort()).toEqual([ctx.freeLesson, ctx.premiumLesson].sort());
    expect(ctx.stored).toContain('en/catalog.json');
    expect(ctx.stored).toContain(`en/courses/${ctx.courseId}/outline.json`);
  });

  it('publishes the course title of each locale, and an edited title at the next publish', async () => {
    const cms = createContentAdmin(ctx.db);
    const files = new Map<string, string>();
    const titles = (locale: string) => ({
      catalog: (JSON.parse(files.get(`${locale}/catalog.json`) ?? '') as { courses: { courseId: string; title: string }[] }).courses.find((c) => c.courseId === courseId)?.title,
      outline: (JSON.parse(files.get(`${locale}/courses/${courseId}/outline.json`) ?? '') as { title: string }).title,
    });
    const { courseId } = await cms.createCourse(editor(), { title: { en: 'Calculus', sv: 'Envariabelanalys' } });
    await publishLesson(ctx, courseId, false, '# Limits', files);
    expect(titles('en')).toEqual({ catalog: 'Calculus', outline: 'Calculus' });
    // Only the English version is live, so the course is not in the Swedish catalogue yet.
    expect(titles('sv')).toEqual({ catalog: undefined, outline: 'Envariabelanalys' });

    const { chapters, premium } = await cms.getCourse(editor(), courseId);
    await cms.updateCourse(editor(), courseId, { title: { en: 'Calculus I', sv: 'Envariabelanalys I' }, chapters, premium });
    const outline = await invoke(api(ctx).getCourseOutline, request(`/v1/courses/${courseId}`), { courseId });
    expect((outline.body as { title: string }).title).toBe('Calculus I');
    expect(titles('en').catalog).toBe('Calculus');
    await publishLesson(ctx, courseId, false, '# Derivatives', files);
    expect(titles('en')).toEqual({ catalog: 'Calculus I', outline: 'Calculus I' });
  });

  it('groups lessons in the course chapters and follows a moved lesson, live at once and in the static outline at the next publish', async () => {
    const cms = createContentAdmin(ctx.db);
    const files = new Map<string, string>();
    const title = { en: 'Course', sv: 'Kurs' };
    const { courseId } = await cms.createCourse(editor(), { title });
    const first = await publishLesson(ctx, courseId, false, '# One', files);
    const second = await publishLesson(ctx, courseId, false, '# Two', files);
    const chapters = [{ title: { en: 'Limits', sv: 'Gränsvärden' }, lessonIds: [first, second] }];
    await cms.updateCourse(editor(), courseId, { title, chapters });
    const renamed = { en: 'Renamed', sv: 'Ny titel' };
    expect(await cms.updateLesson(editor(), courseId, second, { title: renamed, position: 0 })).toMatchObject({ itemId: second, title: renamed });
    expect((await cms.getCourse(editor(), courseId)).lessons.map((l) => [l.lessonId, l.title.en])).toEqual([[second, 'Renamed'], [first, 'Synthetic lesson']]);

    type Outline = { chapters: { title: string; lessons: { lessonId: string }[] }[] };
    const shape = (o: Outline) => o.chapters.map((c) => [c.title, c.lessons.map((l) => l.lessonId)]);
    const live = await invoke(api(ctx).getCourseOutline, request(`/v1/courses/${courseId}`), { courseId });
    expect(contractErrors('CourseOutline', live.body)).toEqual([]);
    expect(shape(live.body as Outline)).toEqual([['Limits', [second, first]]]);
    const stored = () => shape(JSON.parse(files.get(`en/courses/${courseId}/outline.json`) ?? '') as Outline);
    expect(stored()).toEqual([['Course', [first, second]]]);
    const third = await publishLesson(ctx, courseId, false, '# Three', files);
    expect(stored()).toEqual([['Limits', [second, first]], ['Course', [third]]]);
    await expect(cms.updateLesson(editor(), ctx.courseId, second, { title: renamed })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('serves the catalogue and the course outline to anyone, in the contract shape', async () => {
    const a = api(ctx);
    const catalog = await invoke(a.listCourses, request('/v1/courses'), undefined);
    expect(catalog.status).toBe(200);
    expect(contractErrors('Catalog', catalog.body)).toEqual([]);
    expect(JSON.stringify(catalog.body)).toContain(ctx.courseId);

    const outline = await invoke(a.getCourseOutline, request(`/v1/courses/${ctx.courseId}`), { courseId: ctx.courseId });
    expect(outline.status).toBe(200);
    expect(contractErrors('CourseOutline', outline.body)).toEqual([]);
    expect((await invoke(a.getCourseOutline, request(`/v1/courses/${ulid()}`), { courseId: ulid() })).status).toBe(404);
  });

  it('says for each language which topics have an exercise that every student can open, live and in the static catalogue', async () => {
    const cms = createContentAdmin(ctx.db);
    const topicId = async (name: string) => (await cms.createTopic(editor(), ctx.courseId, { title: { en: name, sv: name } })).topicId;
    const topics = { open: await topicId('Open'), none: await topicId('None'), premium: await topicId('Premium'), locked: await topicId('Locked'), swedish: await topicId('Swedish'), offline: await topicId('Offline'), draft: await topicId('Draft') };
    const live = async (over: { topic: string; lessonId: string; premium?: boolean; locale?: 'en' | 'sv'; type?: 'exercise' | 'lesson'; live?: boolean }) => {
      const id = ulid();
      const { topic, lessonId, premium = false, locale = 'en', type = 'exercise' } = over;
      const version = over.live === false ? null : 1;
      await ctx.owner.query(
        `insert into content.items (id, course_id, item_type, created_by, premium, topic_ids, published_version, published_version_${locale}) values ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [id, ctx.courseId, type, ulid(), premium, [topic], version],
      );
      await ctx.owner.query(
        `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, published_at)
         values ($1, 1, $2, $3, $4, repeat('a', 64), $5, $6, now())`,
        [id, locale, version === null ? 'approved' : 'published', JSON.stringify({ lessonId, type: 'numeric', stem: 'What is 2 + 2?' }), ulid(), ulid()],
      );
      return id;
    };
    const files = new Map<string, string>();
    const offlineLesson = await publishLesson(ctx, ctx.courseId, false, '# Offline', files);
    const swedishLesson = await live({ topic: topics.swedish, lessonId: '', type: 'lesson', locale: 'sv' });
    const openExercise = await live({ topic: topics.open, lessonId: ctx.freeLesson });
    await live({ topic: topics.premium, lessonId: ctx.freeLesson, premium: true });
    await live({ topic: topics.locked, lessonId: ctx.premiumLesson });
    await live({ topic: topics.swedish, lessonId: swedishLesson, locale: 'sv' });
    await live({ topic: topics.offline, lessonId: offlineLesson });
    // A topic is listed through any live item, here a lesson, and a draft exercise adds nothing.
    await ctx.owner.query('update content.items set topic_ids = $2 where id = $1', [ctx.freeLesson, [topics.none, topics.draft]]);
    await live({ topic: topics.draft, lessonId: ctx.freeLesson, live: false });

    type Body = { courses: { courseId: string; topics: { title: string; hasExercises: boolean }[] }[] };
    const open = (body: Body) => {
      const listed = body.courses.find((c) => c.courseId === ctx.courseId)?.topics ?? [];
      return { listed: listed.length, open: listed.filter((t) => t.hasExercises).map((t) => t.title) };
    };
    const served = async (locale: string) => {
      const { body } = await invoke(api(ctx).listCourses, new Request('https://qmath.invalid/api/content/v1/courses', { headers: { 'accept-language': locale } }), undefined);
      expect(contractErrors('Catalog', body)).toEqual([]);
      return open(body as Body);
    };
    const stored = (locale: string) => open(JSON.parse(files.get(`${locale}/catalog.json`) ?? '') as Body);
    expect(await served('en')).toEqual({ listed: 7, open: ['Open', 'Offline'] });
    expect(await served('sv')).toEqual({ listed: 7, open: ['Swedish'] });

    await cms.unpublishItem(reviewer(), offlineLesson, { correlationId: CORR });
    expect(await served('en')).toEqual({ listed: 7, open: ['Open'] });
    await publishLesson(ctx, ctx.courseId, false, '# Another', files);
    expect(stored('en')).toEqual({ listed: 7, open: ['Open'] });
    expect(stored('sv')).toEqual({ listed: 7, open: ['Swedish'] });

    await cms.unpublishItem(reviewer(), openExercise, { correlationId: CORR });
    expect(await served('en')).toEqual({ listed: 6, open: [] });
  });

  it('serves a free lesson and its exercises, and refuses a premium lesson until subscription.changed arrives', async () => {
    const a = api(ctx);
    const free = await invoke(a.getLesson, request(`/v1/courses/${ctx.courseId}/lessons/${ctx.freeLesson}`, { token: 'student' }), {
      courseId: ctx.courseId,
      lessonId: ctx.freeLesson,
    });
    expect(free.status).toBe(200);
    expect(contractErrors('Lesson', free.body)).toEqual([]);

    const exercises = await invoke(a.listLessonExercises, request(`/v1/lessons/${ctx.freeLesson}/exercises`, { token: 'student' }), { lessonId: ctx.freeLesson });
    expect(contractErrors('ExerciseList', exercises.body)).toEqual([]);
    expect((exercises.body as { items: unknown[] }).items).toHaveLength(1);

    // By ID: the same exercise, in the order asked for, without one that is unknown or behind a premium lesson.
    const locked = ulid();
    await ctx.owner.query(
      `insert into content.items (id, course_id, item_type, created_by, published_version, published_version_en) values ($1, $2, 'exercise', $3, 1, 1)`,
      [locked, ctx.courseId, ulid()],
    );
    await ctx.owner.query(
      `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, published_at)
       values ($1, 1, 'en', 'published', $2, repeat('a', 64), $3, $4, now())`,
      [locked, JSON.stringify({ lessonId: ctx.premiumLesson, type: 'numeric', stem: 'What is 3 + 3?' }), ulid(), ulid()],
    );
    const byId = async (token?: string) => {
      const res = await invoke(a.listExercises, request(`/v1/exercises?ids=${locked},${ulid()},${ctx.exerciseId}`, token ? { token } : {}), undefined);
      return { ...res, ids: (res.body as { items: { exerciseId: string }[] } | undefined)?.items.map((e) => e.exerciseId) };
    };
    expect((await byId()).status).toBe(401);
    expect((await byId('student')).ids).toEqual([ctx.exerciseId]);
    expect((await byId('student')).body).toEqual(exercises.body);

    const premiumArgs = { courseId: ctx.courseId, lessonId: ctx.premiumLesson };
    const premiumPath = `/v1/courses/${ctx.courseId}/lessons/${ctx.premiumLesson}`;
    expect(await invoke(a.getLesson, request(premiumPath, { token: 'student' }), premiumArgs)).toMatchObject({ status: 403, code: 'TIER_REQUIRED' });
    expect((await invoke(a.getLesson, request(premiumPath), premiumArgs)).status).toBe(401);

    await enqueue(ctx, 'subscription.changed', ulid(), {
      ...eventFixtures['subscription.changed'].data,
      userId: ctx.student,
      tier: 'premium',
      status: 'active',
    });
    await drain(ctx);
    expect((await invoke(a.getLesson, request(premiumPath, { token: 'student' }), premiumArgs)).status).toBe(200);

    const access = await invoke(a.getAccess, request('/v1/access', { token: 'student' }), undefined);
    expect(access.status).toBe(204);
    expect(access.cookies?.[0]).toMatch(/^__Host-qm_ent=/);
  });

  it('records progress, emits lesson.completed once on first completion, and replays by Idempotency-Key', async () => {
    const a = api(ctx);
    const path = `/v1/progress/lessons/${ctx.freeLesson}`;
    const args = { lessonId: ctx.freeLesson };
    const key = ulid();
    const body = { status: 'completed', timeSpentSec: 120, lastSection: 'intro' };
    const first = await invoke(a.putLessonProgress, request(path, { method: 'PUT', token: 'student', body, key }), args);
    expect(first.status).toBe(200);
    expect(contractErrors('LessonProgress', first.body)).toEqual([]);
    expect(await invoke(a.putLessonProgress, request(path, { method: 'PUT', token: 'student', body, key }), args)).toEqual(first);
    expect(await invoke(a.putLessonProgress, request(path, { method: 'PUT', token: 'student', body: { ...body, timeSpentSec: 5 }, key }), args)).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    // now() is fixed for the whole rolled-back transaction, and the repo detects a first completion as
    // first_completed_at = now(); move it back (past the progress_guard trigger) so the next call is a later request.
    await ctx.owner.query('set local session_replication_role = replica');
    await ctx.owner.query("update content.progress set first_completed_at = first_completed_at - interval '1 minute' where user_id = $1", [ctx.student]);
    await ctx.owner.query('set local session_replication_role = origin');
    await invoke(a.putLessonProgress, request(path, { method: 'PUT', token: 'student', body: { status: 'completed', timeSpentSec: 30 } }), args);

    const completed = await outbox(ctx, 'lesson.completed');
    expect(completed).toHaveLength(1);
    expect(completed[0]?.data).toMatchObject({ userId: ctx.student, courseId: ctx.courseId, lessonId: ctx.freeLesson });

    const list = await invoke(a.listProgress, request('/v1/progress', { token: 'student' }), undefined);
    expect(contractErrors('CourseProgressList', list.body)).toEqual([]);
    expect((list.body as { items: { lessonsCompleted: number }[] }).items[0]?.lessonsCompleted).toBe(1);
    const course = await invoke(a.getCourseProgress, request(`/v1/progress/courses/${ctx.courseId}`, { token: 'student' }), { courseId: ctx.courseId });
    expect(contractErrors('CourseLessonProgress', course.body)).toEqual([]);
  });

  it('unpublishing takes the lesson offline at once and emits content.unpublished', async () => {
    await createContentAdmin(ctx.db).unpublishItem(reviewer(), ctx.freeLesson, { correlationId: CORR });
    expect(await outbox(ctx, 'content.unpublished')).toHaveLength(1);
    const res = await invoke(api(ctx).getLesson, request(`/v1/courses/${ctx.courseId}/lessons/${ctx.freeLesson}`, { token: 'student' }), {
      courseId: ctx.courseId,
      lessonId: ctx.freeLesson,
    });
    expect(res.status).toBe(404);
  });

  it('a completed lesson that is unpublished later leaves both the completed count and the total', async () => {
    const a = api(ctx);
    const complete = { method: 'PUT', token: 'student', body: { status: 'completed', timeSpentSec: 60 } };
    for (const lessonId of [ctx.freeLesson, ctx.premiumLesson]) {
      await ctx.owner.query('update content.items set premium = false where id = $1', [lessonId]);
      expect((await invoke(a.putLessonProgress, request(`/v1/progress/lessons/${lessonId}`, complete), { lessonId })).status).toBe(200);
    }
    const counts = async () => ((await invoke(a.listProgress, request('/v1/progress', { token: 'student' }), undefined)).body as { items: unknown[] }).items;
    expect(await counts()).toMatchObject([{ courseId: ctx.courseId, lessonsCompleted: 2, lessonsTotal: 2 }]);
    await createContentAdmin(ctx.db).unpublishItem(reviewer(), ctx.freeLesson, { correlationId: CORR });
    expect(await counts()).toMatchObject([{ courseId: ctx.courseId, lessonsCompleted: 1, lessonsTotal: 1 }]);
  });

  it('config.deployed (once per eventId) puts content into maintenance: 503 MAINTENANCE on routes, health stays up', async () => {
    const eventId = ulid();
    const data = { ...eventFixtures['config.deployed'].data, modulesInMaintenance: ['content'] };
    await enqueue(ctx, 'config.deployed', eventId, data);
    await enqueue(ctx, 'config.deployed', eventId, data);
    expect(await drain(ctx)).toMatchObject({ handled: 1, duplicate: 1 });
    const a = api(ctx);
    expect(await invoke(a.listCourses, request('/v1/courses'), undefined)).toMatchObject({ status: 503, code: 'MAINTENANCE' });
    expect(await invoke(a.getHealth, request('/v1/health'), undefined)).toMatchObject({ status: 200, body: { status: 'ok', module: 'content', version: 'it' } });
  });

  it('user.export.requested writes the part and emits gdpr.export.part.ready; a replay writes nothing', async () => {
    await putProgress(ctx);
    await putNote(ctx, '# Mine <b>only</b>');
    const exportRequestId = 'exp_IT' + ulid();
    const written: { key: string; body: string }[] = [];
    await enqueue(ctx, 'user.export.requested', ulid(), { exportRequestId, userId: ctx.student });
    await enqueue(ctx, 'user.export.requested', ulid(), { exportRequestId: `${exportRequestId}R`, userId: ctx.student }, true);
    await drain(ctx, async (key, body) => void written.push({ key, body }));
    expect(written.map((w) => w.key)).toEqual([`staging/${exportRequestId}/content.json`]);
    const part = JSON.parse(written[0]?.body ?? '{}');
    expect(part.progress).toHaveLength(1);
    expect(part.notes).toMatchObject([{ lesson_id: ctx.freeLesson, course_id: ctx.courseId, note: '# Mine <b>only</b>', bookmarked: false }]);
    const { rows } = await ctx.owner.query<{ envelope: unknown }>(
      "select envelope from content.outbox where detail_type = 'gdpr.export.part.ready' and envelope -> 'data' ->> 'exportRequestId' like $1",
      [`${exportRequestId}%`],
    );
    expect(rows.map((r) => assertPublishable('content', r.envelope).data)).toEqual([expect.objectContaining({ module: 'content', exportRequestId })]);
  });

  it('user.deleted erases progress and entitlement, tombstones the user and emits gdpr.erasure.completed; later events are dropped', async () => {
    await putProgress(ctx);
    await putNote(ctx, 'Mine');
    const erasureRequestId = ulid();
    await enqueue(ctx, 'user.deleted', ulid(), { ...eventFixtures['user.deleted'].data, userId: ctx.student, erasureRequestId });
    await drain(ctx);
    const left = await ctx.owner.query('select 1 from content.progress where user_id = $1 union all select 1 from content.entitlements where user_id = $1 union all select 1 from content.lesson_notes where user_id = $1', [ctx.student]);
    expect(left.rows).toEqual([]);
    expect((await ctx.owner.query('select 1 from content.tombstones where user_id = $1', [ctx.student])).rows).toHaveLength(1);
    const { rows } = await ctx.owner.query<{ envelope: unknown }>(
      "select envelope from content.outbox where detail_type = 'gdpr.erasure.completed' and envelope -> 'data' ->> 'erasureRequestId' = $1",
      [erasureRequestId],
    );
    expect(rows.map((r) => assertPublishable('content', r.envelope).data)).toEqual([expect.objectContaining({ module: 'content', userId: ctx.student })]);

    // The token still works for up to an hour, and the event can come again under another ID.
    const late = await invoke(api(ctx).putLessonNote, request('/v1/notes', { method: 'PUT', token: 'student', body: { text: 'Late', version: null } }), { lessonId: ctx.freeLesson });
    expect(late).toMatchObject({ status: 401 });
    await enqueue(ctx, 'user.deleted', ulid(), { ...eventFixtures['user.deleted'].data, userId: ctx.student, erasureRequestId });
    expect(await drain(ctx)).toMatchObject({ handled: 0, failed: 0 });
    expect((await ctx.owner.query('select 1 from content.lesson_notes where user_id = $1', [ctx.student])).rows).toEqual([]);

    await enqueue(ctx, 'subscription.changed', ulid(), { ...eventFixtures['subscription.changed'].data, userId: ctx.student, tier: 'premium', status: 'active' });
    await drain(ctx);
    expect((await ctx.owner.query('select 1 from content.entitlements where user_id = $1', [ctx.student])).rows).toEqual([]);
  });

  describe('dependency outage', () => {
    it('a failing Storage write leaves the export unacknowledged and emits nothing, so the queue retries it', async () => {
      const exportRequestId = 'exp_IT' + ulid();
      await enqueue(ctx, 'user.export.requested', ulid(), { exportRequestId, userId: ctx.student });
      const result = await drain(ctx, async () => Promise.reject(new Error('storage down')));
      expect(result.failed).toBeGreaterThanOrEqual(1);
      const { rows } = await ctx.owner.query("select 1 from content.outbox where detail_type = 'gdpr.export.part.ready' and envelope -> 'data' ->> 'exportRequestId' = $1", [
        exportRequestId,
      ]);
      expect(rows).toEqual([]);
    });

    it('answers 503 DEPENDENCY_UNAVAILABLE on health when Postgres is unreachable; the maintenance flag fails open', async () => {
      const unreachable = createModuleDb('content', { connectionString: 'postgresql://nobody:x@127.0.0.1:1/none' });
      try {
        const a = api(ctx, unreachable);
        expect(await invoke(a.getHealth, request('/v1/health'), undefined)).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
        expect((await contentMaintenance(unreachable).get()).enabled).toBe(false);
      } finally {
        await unreachable.end();
      }
    });

    it('refuses the consumer route without a valid token', async () => {
      const consume = createContentConsumer({ db: ctx.db, secrets: () => ({ current: SECRET }), writeExportPart: async () => undefined });
      const bad = new Request('https://qmath.invalid/api/internal/consumers/content', { method: 'POST', headers: { authorization: 'Bearer v1.1.00' } });
      await expect(consume(bad)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    });
  });
});

const SOURCES: Record<string, string> = {
  'subscription.changed': 'qmath.billing',
  'user.deleted': 'qmath.profile',
  'user.export.requested': 'qmath.profile',
  'config.deployed': 'qmath.admin',
};

async function enqueue(ctx: Ctx, type: keyof typeof SOURCES, eventId: string, data: object, replay = false): Promise<void> {
  const fixture = eventFixtures[type as 'config.deployed'];
  const message = { source: SOURCES[type], 'detail-type': type, meta: { ...fixture.meta, eventId, correlationId: CORR }, data };
  await ctx.owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [
    'content_events',
    JSON.stringify(message),
    JSON.stringify(replay ? { [REPLAY_HEADER]: 'it-replay' } : {}),
  ]);
}

async function drain(ctx: Ctx, writeExportPart: (key: string, body: string) => Promise<void> = async () => undefined) {
  const consume = createContentConsumer({ db: ctx.db, secrets: () => ({ current: SECRET }), writeExportPart });
  const post = new Request('https://qmath.invalid/api/internal/consumers/content', {
    method: 'POST',
    headers: { authorization: `Bearer ${signConsumerToken('content', SECRET, Date.now() / 1000)}` },
  });
  return (await consume(post)).body as { failed: number; handled: number; duplicate: number };
}

async function putNote(ctx: Ctx, text: string): Promise<void> {
  const res = await invoke(api(ctx).putLessonNote, request('/v1/notes', { method: 'PUT', token: 'student', body: { text, version: null } }), { lessonId: ctx.freeLesson });
  expect(res.status).toBe(200);
}

async function putProgress(ctx: Ctx): Promise<void> {
  const res = await invoke(api(ctx).putLessonProgress, request(`/v1/progress/lessons/${ctx.freeLesson}`, { method: 'PUT', token: 'student', body: { status: 'started', timeSpentSec: 10 } }), {
    lessonId: ctx.freeLesson,
  });
  expect(res.status).toBe(200);
}
