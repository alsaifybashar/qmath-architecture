import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { verifyEntitlement } from '../domain/entitlement.js';
import { createContentApi } from './handlers.js';
import type { ApiContext, ContentApiDeps, ContentHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const COURSE = '01JF9A00000000000000000002';
const LESSON = '01JF9A00000000000000000003';
const KEY = 'k'.repeat(40);
const NOW = Date.parse('2026-12-11T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;
interface Options {
  maintenance?: boolean;
  configured?: boolean;
  token?: string | undefined;
}

function setup(respond: Responder = () => [], options: Options = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const deps: ContentApiDeps = {
    db,
    maintenance: new MaintenanceChecker({ module: 'content', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    entitlementKeys: () => [KEY],
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  };
  return { api: createContentApi(deps), deps, calls };
}

async function call<P>(
  handler: ContentHandler<P>,
  params: P,
  init: { method?: string; path?: string; headers?: Record<string, string>; body?: string } = {},
) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test${init.path ?? '/api/content/v1/x'}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: init.body }),
  });
  try {
    return { result: await handler(request, ctx, params), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string; status?: number } };
  }
}

const lessonRow = {
  lesson_id: LESSON,
  course_id: COURSE,
  premium: false,
  topic_ids: ['algebra'],
  version: 3,
  body: { title: 'Intro', markdown: 'Hello $x$', widgets: [{ type: 'plot', fn: 'x' }, { nope: 1 }], tutorMode: 'socratic' },
};
const lessonResponder =
  (premium: boolean, entitlement: unknown[] = []): Responder =>
  (text) => {
    if (text.includes('from content.entitlements')) return entitlement;
    if (text.includes("i.item_type = 'lesson'")) return [{ ...lessonRow, premium }];
    return undefined;
  };

describe('public catalogue routes', () => {
  it('lists courses in the Accept-Language locale as the system actor', async () => {
    const { api, calls } = setup(() => [{ course_id: COURSE, slug: 'linear-algebra', title: 'Linjär algebra', premium: true, topics: [{ topicId: '01JTESTT0P1C00000000000000', title: 'Baser' }] }]);
    const { result } = await call(api.listCourses, undefined, { headers: { 'Accept-Language': 'sv-SE,sv;q=0.9' } });
    expect(result?.status).toBe(200);
    expect(result?.body).toEqual({ locale: 'sv', courses: [{ courseId: COURSE, title: 'Linjär algebra', premium: true, topics: [{ topicId: '01JTESTT0P1C00000000000000', title: 'Baser' }] }] });
    expect(contractErrors('Catalog', result?.body)).toEqual([]);
    expect(calls[0]?.actor).toEqual({ kind: 'system' });
    expect(calls[0]?.values).toEqual(['sv']);
    expect(result?.headers?.['cache-control']).toBe('no-store');
  });

  it('builds an outline grouped by chapter', async () => {
    const { api } = setup(() => [
      { lesson_id: 'l1', premium: false, body: { title: 'A', chapter: { id: 'ch1', title: 'One' } }, slug: 'calculus', title: null, chapters: [] },
      { lesson_id: 'l2', premium: true, body: { title: 'B', chapter: { id: 'ch1', title: 'One' } }, slug: 'calculus', title: null },
      { lesson_id: 'l3', premium: true, body: { title: 'C' }, slug: 'calculus', title: null },
    ]);
    const { result } = await call(api.getCourseOutline, { courseId: COURSE });
    expect(contractErrors('CourseOutline', result?.body)).toEqual([]);
    const outline = result?.body as { chapters: { chapterId: string; lessons: unknown[] }[] };
    expect(outline.chapters.map((c) => [c.chapterId, c.lessons.length])).toEqual([
      ['ch1', 2],
      [COURSE, 1],
    ]);
  });

  it('answers 404 for an unpublished course and for a malformed id without touching the database', async () => {
    const { api, calls } = setup();
    expect((await call(api.getCourseOutline, { courseId: COURSE })).error?.code).toBe('NOT_FOUND');
    expect((await call(api.getCourseOutline, { courseId: "x'; drop" })).error?.code).toBe('NOT_FOUND');
    expect(calls).toHaveLength(1);
  });
});

describe('getLesson', () => {
  it('serves a free lesson to any signed-in student, without an entitlement lookup', async () => {
    const { api, calls } = setup(lessonResponder(false));
    const { result } = await call(api.getLesson, { courseId: COURSE, lessonId: LESSON });
    expect(result?.status).toBe(200);
    expect(contractErrors('Lesson', result?.body)).toEqual([]);
    expect((result?.body as { widgets: unknown[] }).widgets).toEqual([{ type: 'plot', fn: 'x' }]);
    expect((result?.body as { body: string }).body).toBe('Hello $x$');
    expect(calls.some((c) => c.text.includes('content.entitlements'))).toBe(false);
    expect(calls[0]?.actor).toEqual({ kind: 'student', claims });
  });

  it('rejects a premium lesson from the entitlement copy, never from the qm:tier claim', async () => {
    const { api } = setup(lessonResponder(true, []));
    const { error } = await call(api.getLesson, { courseId: COURSE, lessonId: LESSON });
    expect(error?.code).toBe('TIER_REQUIRED');
    expect(error?.status).toBe(403);
    const expired = setup(lessonResponder(true, [{ tier: 'premium', status: 'canceled' }]));
    expect((await call(expired.api.getLesson, { courseId: COURSE, lessonId: LESSON })).error?.code).toBe('TIER_REQUIRED');
  });

  it('serves a premium lesson to a premium entitlement', async () => {
    const { api, calls } = setup(lessonResponder(true, [{ tier: 'premium', status: 'active' }]));
    const { result } = await call(api.getLesson, { courseId: COURSE, lessonId: LESSON });
    expect(result?.status).toBe(200);
    expect(calls.find((c) => c.text.includes('content.entitlements'))?.values).toEqual([USER]);
  });

  it('requires a verified token and answers 404 for an unknown lesson', async () => {
    const anonymous = setup(lessonResponder(false), { token: undefined });
    expect((await call(anonymous.api.getLesson, { courseId: COURSE, lessonId: LESSON })).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup().api.getLesson, { courseId: COURSE, lessonId: LESSON })).error?.code).toBe('NOT_FOUND');
  });

  it('rejects a verified token that has no qm:uid', async () => {
    const { deps, calls } = setup(lessonResponder(false));
    const api = createContentApi({ ...deps, verifyToken: async () => ({ role: 'authenticated', 'qm:tenant': 'b2c', sub: USER }) });
    expect((await call(api.getLesson, { courseId: COURSE, lessonId: LESSON })).error?.code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });
});

describe('listLessonExercises', () => {
  it('projects stems and never the answer key', async () => {
    const body = {
      type: 'MC',
      stem: 'What is $1+1$?',
      maxScore: 2,
      options: ['1', '2'],
      answer: '2',
      answerKey: { value: 2 },
      rubric: 'secret',
      solution: 'two',
    };
    const { api } = setup((text) => {
      if (text.includes("i.item_type = 'lesson'")) return [lessonRow];
      if (text.includes("i.item_type = 'exercise'")) return [{ exercise_id: 'ex1', body }];
      return undefined;
    });
    const { result } = await call(api.listLessonExercises, { lessonId: LESSON });
    expect(contractErrors('ExerciseList', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ items: [{ exerciseId: 'ex1', type: 'MC', stem: 'What is $1+1$?', maxScore: 2, options: ['1', '2'] }] });
    expect(JSON.stringify(result?.body)).not.toMatch(/answer|rubric|solution|secret/);
  });

  it.each([
    ['a free user', [], false],
    ['a premium user', [{ tier: 'premium', status: 'active' }], true],
  ])('asks for premium exercises of a free lesson only for %s', async (_who, entitlement, expected) => {
    const { api, calls } = setup((text) => {
      if (text.includes("i.item_type = 'lesson'")) return [lessonRow];
      if (text.includes('content.entitlements')) return entitlement;
      return undefined;
    });
    await call(api.listLessonExercises, { lessonId: LESSON });
    const query = calls.find((c) => c.text.includes("i.item_type = 'exercise'"));
    expect(query?.text).toContain('archived_at is null');
    expect(query?.values[3]).toBe(expected);
  });

  it('requires premium for a premium lesson and 404 for an unknown one', async () => {
    expect((await call(setup(lessonResponder(true)).api.listLessonExercises, { lessonId: LESSON })).error?.code).toBe('TIER_REQUIRED');
    expect((await call(setup().api.listLessonExercises, { lessonId: LESSON })).error?.code).toBe('NOT_FOUND');
  });
});

describe('listExercises', () => {
  const list = (query: string, respond?: Parameters<typeof setup>[0]) => {
    const { api, calls } = setup(respond);
    return { calls, answer: call(api.listExercises, undefined, { path: `/api/content/v1/exercises${query}` }) };
  };

  it('projects the exercises asked for, without the answer key', async () => {
    const body = { type: 'numeric', stem: '$1+1$', answerKey: { value: 2 }, solution: 'two' };
    const { calls, answer } = list('?ids=ex1,ex2', (text) => (text.includes("i.item_type = 'exercise'") ? [{ exercise_id: 'ex1', body }] : undefined));
    const { result } = await answer;
    expect(contractErrors('ExerciseList', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ items: [{ exerciseId: 'ex1', type: 'numeric', stem: '$1+1$' }] });
    expect(calls.find((c) => c.text.includes("i.item_type = 'exercise'"))?.values.slice(1)).toEqual([['ex1', 'ex2'], false]);
  });

  it('asks for premium exercises only with the entitlement', async () => {
    const { calls, answer } = list('?ids=ex1', (text) => (text.includes('content.entitlements') ? [{ tier: 'premium', status: 'active' }] : undefined));
    await answer;
    expect(calls.find((c) => c.text.includes("i.item_type = 'exercise'"))?.values[2]).toBe(true);
  });

  it.each(['', '?ids=', '?ids=a,,b', `?ids=${Array(51).fill('a').join(',')}`])('refuses %s', async (query) => {
    expect((await list(query).answer).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('getAccess', () => {
  it.each([
    ['premium', [{ tier: 'premium', status: 'trialing' }]],
    ['free', []],
  ])('sets the signed %s cookie', async (tier, entitlement) => {
    const { api } = setup((text) => (text.includes('content.entitlements') ? entitlement : undefined));
    const { result } = await call(api.getAccess, undefined);
    expect(result?.status).toBe(204);
    const cookie = result?.cookies?.[0] ?? '';
    expect(cookie).toMatch(/^__Host-qm_ent=.*; Path=\/; Max-Age=86400; Secure; HttpOnly; SameSite=Lax$/);
    const value = /^__Host-qm_ent=([^;]+)/.exec(cookie)?.[1];
    expect(verifyEntitlement(value, [KEY], NOW)).toBe(tier);
    expect(verifyEntitlement(value, [KEY], NOW + 24 * 3600 * 1000 + 1000)).toBeUndefined();
  });

  it('answers 503 instead of signing with a key that is too short', async () => {
    const { deps } = setup();
    const api = createContentApi({ ...deps, entitlementKeys: () => ['short'] });
    expect((await call(api.getAccess, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('requires authentication', async () => {
    expect((await call(setup(() => [], { token: undefined }).api.getAccess, undefined)).error?.code).toBe('UNAUTHENTICATED');
  });
});

describe('putLessonProgress', () => {
  const progressRow = (over: Record<string, unknown> = {}) => ({
    lesson_id: LESSON,
    course_id: COURSE,
    status: 'completed',
    time_spent_sec: 120,
    last_section: 'summary',
    updated_at: new Date('2026-12-11T10:00:00Z'),
    first_completed_at: new Date('2026-12-11T10:00:00Z'),
    first_completion: true,
    ...over,
  });
  const responder =
    (over: Record<string, unknown> = {}): Responder =>
    (text) => {
      if (text.includes('from content.items')) return [{ course_id: COURSE, topic_ids: ['algebra'] }];
      if (text.includes('insert into content.progress')) return [progressRow(over)];
      return undefined;
    };
  const put = (api: ReturnType<typeof setup>['api'], body: unknown, headers: Record<string, string> = {}) =>
    call(api.putLessonProgress, { lessonId: LESSON }, { method: 'PUT', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const outbox = (calls: ReturnType<typeof setup>['calls']) => calls.filter((c) => c.text.includes('.outbox'));

  it('stores progress and emits lesson.completed in the same transaction on the first completion', async () => {
    const { api, calls } = setup(responder());
    const { result } = await put(api, { status: 'completed', timeSpentSec: 120, lastSection: 'summary' });
    expect(result?.status).toBe(200);
    expect(contractErrors('LessonProgress', result?.body)).toEqual([]);
    const upsert = calls.find((c) => c.text.includes('insert into content.progress'));
    expect(upsert?.values.slice(0, 3)).toEqual([USER, LESSON, 'b2c']);
    const events = outbox(calls);
    expect(events).toHaveLength(1);
    const envelope = JSON.parse(String(events[0]?.values[3])) as {
      'detail-type': string;
      meta: { correlationId: string };
      data: Record<string, unknown>;
    };
    expect(envelope['detail-type']).toBe('lesson.completed');
    expect(envelope.meta.correlationId).toBe('corr-0001-test');
    expect(envelope.data).toEqual({
      userId: USER,
      courseId: COURSE,
      lessonId: LESSON,
      topicIds: ['algebra'],
      timeSpentSec: 120,
      completedAt: '2026-12-11T10:00:00Z',
      locale: 'en',
    });
  });

  it('emits nothing for a repeat completion', async () => {
    const { api, calls } = setup(responder({ first_completion: false }));
    expect((await put(api, { status: 'completed' })).result?.status).toBe(200);
    expect(outbox(calls)).toHaveLength(0);
  });

  it('rejects invalid bodies with VALIDATION_FAILED and touches nothing', async () => {
    const { api, calls } = setup(responder());
    const bodies = [
      { status: 'done' },
      { status: 'started', userId: 'x' },
      { status: 'started', timeSpentSec: -1 },
      { status: 'started', lastSection: 'x'.repeat(129) },
      '[]',
      'not json',
      '',
    ];
    for (const body of bodies) expect((await put(api, body)).error?.code).toBe('VALIDATION_FAILED');
    expect(calls).toHaveLength(0);
  });

  it('rejects a body over 16 KB', async () => {
    const { api } = setup(responder());
    const { error } = await put(api, JSON.stringify({ status: 'started', lastSection: 'x'.repeat(20_000) }));
    expect(error?.code).toBe('VALIDATION_FAILED');
  });

  it('answers 404 for a lesson that is not published', async () => {
    expect((await put(setup().api, { status: 'started' })).error?.code).toBe('NOT_FOUND');
  });

  it('replays the stored result for the same Idempotency-Key and rejects a different body', async () => {
    const { api, calls } = setup(responder());
    const headers = { 'Idempotency-Key': '01JF9A00000000000000000004' };
    const first = await put(api, { status: 'completed', timeSpentSec: 5 }, headers);
    const replay = await put(api, { status: 'completed', timeSpentSec: 5 }, headers);
    expect(replay.result).toEqual(first.result);
    expect(calls.filter((c) => c.text.includes('insert into content.progress'))).toHaveLength(1);
    expect((await put(api, { status: 'started' }, headers)).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await put(api, { status: 'started' }, { 'Idempotency-Key': 'bad' })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('progress reads', () => {
  it('lists progress per course for the caller only', async () => {
    const { api, calls } = setup(() => [
      { course_id: COURSE, lessons_completed: 2, lessons_total: 5, last_activity_at: new Date('2026-12-10T08:00:00Z') },
    ]);
    const { result } = await call(api.listProgress, undefined);
    expect(contractErrors('CourseProgressList', result?.body)).toEqual([]);
    expect(calls[0]?.values).toEqual([USER]);
  });

  it('lists lesson progress of a course, 404 for an unknown one', async () => {
    const lesson = { lesson_id: LESSON, status: 'started', time_spent_sec: 3, last_section: null, updated_at: new Date('2026-12-10T08:00:00Z') };
    const { api } = setup((text) => {
      if (text.includes('from content.courses')) return [{ '?column?': 1 }];
      return text.includes('from content.progress') ? [lesson] : undefined;
    });
    const { result } = await call(api.getCourseProgress, { courseId: COURSE });
    expect(contractErrors('CourseLessonProgress', result?.body)).toEqual([]);
    expect((await call(setup().api.getCourseProgress, { courseId: COURSE })).error?.code).toBe('NOT_FOUND');
  });
});

describe('notes and bookmarks', () => {
  const V1 = '01JF9A000000000000000000V1';
  const params = { lessonId: LESSON };
  const stored = { note: 'Old', note_version: V1, bookmarked: true };
  /** `row` is what the student has in the lesson; the lesson is live unless `live` is false. */
  const server = (row?: object, { live = true, erased = false } = {}) =>
    setup((text) => {
      if (text.includes('content.lock_notes')) return [{ erased }];
      if (text.startsWith('select note')) return row ? [row] : [];
      return text.includes('from content.items') && live ? [lessonRow] : undefined;
    });
  const save = (api: ReturnType<typeof setup>['api'], body: unknown, headers = {}) => call(api.putLessonNote, params, { method: 'PUT', body: JSON.stringify(body), headers });
  const writes = (calls: { text: string }[]) => calls.filter((c) => /^(insert|update|delete)/.test(c.text));

  it('saves a note as the student it belongs to, under the lock, and keeps the bookmark', async () => {
    const { api, calls } = server(stored);
    const { result } = await save(api, { text: '# not <b>Markdown</b>\n', version: V1 });
    expect(contractErrors('LessonNote', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ lessonId: LESSON, text: '# not <b>Markdown</b>\n', bookmarked: true });
    expect((result?.body as { version: string }).version).not.toBe(V1);
    expect(result?.headers?.['cache-control']).toBe('private, no-store');
    expect(calls[0]?.text).toContain('content.lock_notes');
    expect(calls.every((c) => c.actor.kind === 'student')).toBe(true);
    expect(writes(calls)).toMatchObject([{ values: [USER, LESSON, 'b2c', '# not <b>Markdown</b>\n', expect.any(String), true] }]);
  });

  it('refuses a text that was written on another version, without a word of either text', async () => {
    for (const version of [null, '01JF9A000000000000000000V0']) {
      const { api, calls } = server(stored);
      const { error } = await save(api, { text: 'Mine', version });
      expect(error).toMatchObject({ status: 409, code: 'CONFLICT' });
      expect(JSON.stringify({ ...error, message: String(error) })).not.toMatch(/Mine|Old/);
      expect(writes(calls)).toEqual([]);
    }
  });

  it('answers a repeat of a saved text with the saved note, and keeps no copy for an Idempotency-Key', async () => {
    const { api, calls } = server(stored);
    const { result } = await save(api, { text: 'Old', version: null }, { 'Idempotency-Key': LESSON });
    expect(result?.body).toEqual({ lessonId: LESSON, text: 'Old', version: V1, bookmarked: true });
    expect(writes(calls)).toEqual([]);
    expect((await save(api, { text: 'New', version: V1 }, { 'Idempotency-Key': LESSON })).result?.status).toBe(200);
  });

  it('removes the note with an empty text, and the row when there is no bookmark either', async () => {
    const kept = server(stored);
    expect((await save(kept.api, { text: ' \n', version: V1 })).result?.body).toEqual({ lessonId: LESSON, text: '', version: null, bookmarked: true });
    expect(writes(kept.calls)).toMatchObject([{ values: [USER, LESSON, 'b2c', '', null, true] }]);
    const gone = server({ ...stored, bookmarked: false });
    await save(gone.api, { text: '', version: V1 });
    expect(writes(gone.calls)[0]?.text).toContain('delete from content.lesson_notes');
  });

  it('counts characters like the database, and takes a longest note of 4-byte characters', async () => {
    expect((await save(server().api, { text: '𝑥'.repeat(4000), version: null })).result?.status).toBe(200);
    const { error } = await save(server().api, { text: 'secret'.repeat(700), version: null });
    expect(error?.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(error)).not.toContain('secret');
  });

  it('answers 404 to a read of the note of a lesson that is not live, but reads a note that is kept', async () => {
    expect((await call(server(undefined, { live: false }).api.getLessonNote, params, {})).error?.status).toBe(404);
    expect((await call(server(stored, { live: false }).api.getLessonNote, params, {})).result?.status).toBe(200);
    expect((await call(server().api.getLessonNote, params, {})).result?.body).toMatchObject({ text: '', bookmarked: false });
  });

  it('rejects other fields and types before the database', async () => {
    const { api, calls } = server();
    for (const body of [{ text: 'a' }, { text: 1, version: null }, { text: 'a', version: 1 }, { text: 'a', version: null, userId: USER }, []]) {
      expect((await save(api, body)).error?.code).toBe('VALIDATION_FAILED');
    }
    expect((await call(api.putLessonBookmark, params, { method: 'PUT', body: '{"bookmarked":"yes"}' })).error?.code).toBe('VALIDATION_FAILED');
    expect(calls).toEqual([]);
  });

  it('needs a published lesson for a first note or bookmark, but not to change what the student has', async () => {
    const mark = (api: ReturnType<typeof setup>['api'], bookmarked: boolean) => call(api.putLessonBookmark, params, { method: 'PUT', body: JSON.stringify({ bookmarked }) });
    const none = server(undefined, { live: false });
    expect((await save(none.api, { text: 'New', version: null })).error?.code).toBe('NOT_FOUND');
    expect((await mark(none.api, true)).error?.code).toBe('NOT_FOUND');
    expect(writes(none.calls)).toEqual([]);
    const own = server(stored, { live: false });
    expect((await save(own.api, { text: 'New', version: V1 })).result?.status).toBe(200);
    expect((await mark(own.api, false)).result?.body).toEqual({ lessonId: LESSON, text: 'Old', version: V1, bookmarked: false });
  });

  it('answers a repeated removal in a lesson that is not published, and writes nothing', async () => {
    const { api, calls } = server(undefined, { live: false });
    expect((await save(api, { text: '', version: V1 })).result?.body).toEqual({ lessonId: LESSON, text: '', version: null, bookmarked: false });
    expect((await call(api.putLessonBookmark, params, { method: 'PUT', body: '{"bookmarked":false}' })).result?.status).toBe(200);
    expect(writes(calls)).toEqual([]);
  });

  it('refuses the page of another student on every route, before the database, and never takes the header for the identity', async () => {
    const all = async (api: ReturnType<typeof setup>['api'], owner: string) => {
      const headers = { 'X-Qmath-Page-Owner': owner };
      return [
        await call(api.listNotes, undefined, { headers }),
        await call(api.getLessonNote, params, { headers }),
        await save(api, { text: 'Old', version: V1 }, headers),
        await call(api.putLessonBookmark, params, { method: 'PUT', body: '{"bookmarked":true}', headers }),
      ];
    };
    for (const row of [undefined, stored]) {
      const { api, calls } = server(row);
      for (const other of ['01JF9A00000000000000000THR', '']) {
        const answers = await all(api, other);
        expect(answers.map((a) => a.error?.status)).toEqual(Array(4).fill(401));
        expect(JSON.stringify(answers.map((a) => ({ ...a.error, message: String(a.error) })))).not.toContain('THR');
      }
      expect(calls).toEqual([]);
    }
    const own = server(stored);
    expect((await all(own.api, USER)).map((a) => a.result?.status)).toEqual(Array(4).fill(200));
  });

  it('writes nothing for an erased student whose token still works', async () => {
    const { api, calls } = server(undefined, { erased: true });
    expect((await save(api, { text: 'Late', version: null })).error?.code).toBe('UNAUTHENTICATED');
    expect(writes(calls)).toEqual([]);
  });

  it('reads an empty note where there is none', async () => {
    const { result } = await call(server().api.getLessonNote, params);
    expect(contractErrors('LessonNote', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ lessonId: LESSON, text: '', version: null, bookmarked: false });
  });

  it('lists the notes in pages, with a null title for a lesson that is not live', async () => {
    const row = (n: number) => ({ ...stored, lesson_id: `L${n}`, course_id: COURSE, course_title: 'Algebra', lesson_title: n === 1 ? null : 'Sets', at: String(1e15 + n) });
    const { api, calls } = setup(() => [row(1), row(2)]);
    const first = await call(api.listNotes, undefined, { path: '/api/content/v1/notes?limit=1' });
    expect(contractErrors('LessonNotePage', first.result?.body)).toEqual([]);
    const { items, nextCursor } = first.result?.body as { items: unknown[]; nextCursor: string };
    expect(items).toEqual([{ lessonId: 'L1', text: 'Old', version: V1, bookmarked: true, courseId: COURSE, courseTitle: 'Algebra', lessonTitle: null }]);
    await call(api.listNotes, undefined, { path: `/api/content/v1/notes?cursor=${nextCursor}` });
    expect(calls.map((c) => c.values)).toEqual([['en', USER, null, null, 2], ['en', USER, '1000000000000001', 'L1', 21]]);
    for (const forged of [{ at: 'x', id: 'L1' }, { at: '1' }, { id: 'L1' }]) {
      const cursor = Buffer.from(JSON.stringify(forged)).toString('base64url');
      expect((await call(api.listNotes, undefined, { path: `/x?cursor=${cursor}` })).error?.code).toBe('VALIDATION_FAILED');
    }
    expect(calls).toHaveLength(2);
  });

  it('asks for a session on every route', async () => {
    const { api, calls } = setup(() => [], { token: undefined });
    const answers = [await call(api.listNotes, undefined), await call(api.getLessonNote, params), await save(api, { text: 'a', version: null }), await call(api.putLessonBookmark, params, { method: 'PUT', body: '{"bookmarked":true}' })];
    expect(answers.map((a) => a.error?.code)).toEqual(Array(4).fill('UNAUTHENTICATED'));
    expect(calls).toEqual([]);
  });
});

describe('maintenance and health', () => {
  it('answers 503 MAINTENANCE on every route but health', async () => {
    const { api, calls } = setup(() => [], { maintenance: true });
    const list = await call(api.listCourses, undefined, { path: '/api/content/v1/courses' });
    expect(list.error?.code).toBe('MAINTENANCE');
    const put = await call(api.putLessonProgress, { lessonId: LESSON }, { method: 'PUT', path: `/api/content/v1/progress/lessons/${LESSON}`, body: '{}' });
    expect(put.error?.code).toBe('MAINTENANCE');
    const health = await call(api.getHealth, undefined, { path: '/api/content/v1/health' });
    expect(health.result?.body).toEqual({ status: 'ok', module: 'content', version: 'abc123' });
    expect(contractErrors('Health', health.result?.body, 'shared')).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('reports DEPENDENCY_UNAVAILABLE when configuration or the database is missing', async () => {
    expect((await call(setup(() => [], { configured: false }).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect((await call(setup(() => new Error('connection refused')).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
