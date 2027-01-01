import { describe, expect, it } from 'vitest';
import { problems } from '@qmath/server';
import { ADMIN_ID, NOW, adminClaims, fakeAdminDb, invoke } from '../../admin/api/admin.test-helper.js';
import { createWithAdmin } from '../../admin/index.js';
import { createCmsHandlers } from './http.js';
import type { ContentAdminPort } from './index.js';

const ITEM = '01JTESTCMS1TEM000000000001';
const COURSE = '01JTESTCMSC0VRSE0000000001';
const QID = '01JTESTQVEST10N00000000000';
const ORIGIN = 'https://admin.qmath.invalid';
const question = { type: 'numeric', stem: { en: '2+2?', sv: '2+2?' }, answerKey: 4, tolerance: 0 };
const args = (p: Record<string, string> = { itemId: ITEM, version: '2' }) => ({ params: Promise.resolve(p) });

function build(roles: string[] | null = ['cms-editor', 'cms-reviewer'], port: Partial<ContentAdminPort> = {}) {
  // null: no admin.admins row, as for a student.
  const fake = fakeAdminDb({ roles: roles ?? undefined });
  const portCalls: unknown[][] = [];
  const handler = new Proxy({} as ContentAdminPort, {
    get: (_t, name: string) =>
      (port as Record<string, unknown>)[name] ??
      (async (...a: unknown[]) => {
        portCalls.push([name, ...a.slice(1)]);
        return name === 'publishVersion' ? { publishJobId: '01JTESTPVB000000000000000A' } : { ok: name };
      }),
  });
  let n = 0;
  const withAdmin = createWithAdmin({
    db: fake.db,
    verifyToken: async (t) => (t === 'good' ? adminClaims() : Promise.reject(problems.unauthenticated())),
    now: () => NOW,
    newId: () => `01JTESTID${String(++n).padStart(17, '0')}`,
    log: () => undefined,
  });
  return { api: createCmsHandlers(withAdmin, handler, () => '01JTESTJ0B0000000000000001'), portCalls, ...fake };
}

const req = (path: string, method = 'GET', body?: unknown) =>
  new Request(`${ORIGIN}/api/admin/v1/cms${path}`, {
    method,
    headers: { authorization: 'Bearer good', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });

describe('CMS routes', () => {
  it('creates a course from a valid body with 201, and refuses one that breaks CmsCourseCreate before calling content', async () => {
    const { api, portCalls } = build();
    const title = { en: 'Algebra', sv: 'Algebra' };
    expect(await invoke(api.createCmsCourse, req('/courses', 'POST', { title }), args({}))).toMatchObject({ status: 201 });
    expect(portCalls).toEqual([['createCourse', { title }]]);
    for (const body of [{}, { title: { en: 'x' } }, { title, extra: 1 }, { title, expectedUpdatedAt: 'yesterday' }, { title, chapters: [{ title, lessonIds: ['nope'] }] }, 'not json']) {
      expect((await invoke(api.createCmsCourse, req('/courses', 'POST', body), args({}))).status).toBe(400);
    }
    expect(portCalls).toHaveLength(1);
  });

  it('renames and moves a lesson against CmsLessonUpdate, editors only', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    const at = `/courses/${COURSE}/lessons/${ITEM}`;
    const ids = args({ courseId: COURSE, lessonId: ITEM });
    const body = { title: { en: 'Limits', sv: 'Gränsvärden' }, position: 2 };
    expect((await invoke(api.updateCmsLesson, req(at, 'PUT', body), ids)).status).toBe(200);
    expect(portCalls).toEqual([['updateLesson', COURSE, ITEM, body]]);
    expect(audits[1]).toMatchObject({ action: 'cms.lesson.update', targetType: 'item', targetId: ITEM });
    for (const bad of [{ position: 1 }, { ...body, position: -1 }, { ...body, position: 1.5 }, { ...body, premium: true }]) {
      expect((await invoke(api.updateCmsLesson, req(at, 'PUT', bad), ids)).status).toBe(400);
    }
    expect((await invoke(api.updateCmsLesson, req(at, 'PUT', body), args({ courseId: COURSE, lessonId: 'x' }))).status).toBe(404);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.updateCmsLesson, req(at, 'PUT', body), ids)).status).toBe(403);
    expect([...portCalls.slice(1), ...reviewer.portCalls]).toEqual([]);
  });

  it('creates and renames a topic with a name in both languages, editors only', async () => {
    const { api, portCalls, audits } = build();
    const at = `/courses/${COURSE}/topics`;
    const ids = args({ courseId: COURSE, topicId: ITEM });
    const body = { title: { en: 'Limits', sv: 'Gränsvärden' } };
    expect((await invoke(api.createCmsTopic, req(at, 'POST', body), ids)).status).toBe(201);
    expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', { title: { ...body.title, en: ' Limit ' } }), ids)).status).toBe(200);
    expect(portCalls).toEqual([['createTopic', COURSE, body], ['renameTopic', COURSE, ITEM, { title: { ...body.title, en: 'Limit' } }]]);
    expect(audits.map((a) => a['action'])).toEqual(expect.arrayContaining(['cms.topic.create', 'cms.topic.update']));
    const ten = Array.from({ length: 10 }, (_, i) => `T${i}`);
    for (const buildsOn of [[], ten]) {
      expect((await invoke(api.createCmsTopic, req(at, 'POST', { ...body, buildsOn }), ids)).status).toBe(201);
      expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', { ...body, buildsOn }), ids)).status).toBe(200);
      expect(portCalls.splice(2)).toEqual([['createTopic', COURSE, { ...body, buildsOn }], ['renameTopic', COURSE, ITEM, { ...body, buildsOn }]]);
    }
    for (const buildsOn of [[...ten, 'T10'], [''], null]) {
      expect((await invoke(api.createCmsTopic, req(at, 'POST', { ...body, buildsOn }), ids)).status).toBe(400);
      expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', { ...body, buildsOn }), ids)).status).toBe(400);
    }
    const section = (n: number, more = {}) => ({ bookId: 'a-book', sectionId: `sec-${n}`, title: `${n} Title`, ...more });
    const five = [1, 2, 3, 4, 5].map((n) => section(n));
    for (const bookSections of [[], five]) {
      expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', { ...body, bookSections }), ids)).status).toBe(200);
      expect(portCalls.splice(2)).toEqual([['renameTopic', COURSE, ITEM, { ...body, bookSections }]]);
    }
    for (const bookSections of [[...five, section(6)], null, [section(1, { bookId: '../x' })], [section(1, { sectionId: '' })], [section(1, { title: '' })], [section(1, { title: 'a\nb' })], [section(1, { title: 'a\u0000b' })], [section(1, { title: 'a\ud83d' })], [section(1, { title: 'x'.repeat(251) })], [section(1, { edition: '1' })]]) {
      expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', { ...body, bookSections }), ids)).status).toBe(400);
    }
    for (const bad of [{ title: { en: 'Limits' } }, { title: { en: ' ', sv: 'x' } }, { title: { en: 'x'.repeat(201), sv: 'x' } }, { ...body, topicId: ITEM }]) {
      expect((await invoke(api.createCmsTopic, req(at, 'POST', bad), ids)).status).toBe(400);
      expect((await invoke(api.updateCmsTopic, req(`${at}/${ITEM}`, 'PUT', bad), ids)).status).toBe(400);
    }
    expect((await invoke(api.updateCmsTopic, req(`${at}/x`, 'PUT', body), args({ courseId: COURSE, topicId: 'x' }))).status).toBe(404);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.createCmsTopic, req(at, 'POST', body), ids)).status).toBe(403);
    expect([...portCalls.slice(2), ...reviewer.portCalls]).toEqual([]);
  });

  it('saves a draft version up to the contract limits', async () => {
    const { api, portCalls } = build();
    const draft = { locale: 'sv', body: '# Hej', changeNote: 'First' };
    expect(await invoke(api.createCmsItemVersion, req(`/items/${ITEM}/versions`, 'POST', draft), args({ itemId: ITEM }))).toMatchObject({ status: 201 });
    expect(portCalls).toEqual([['createVersion', ITEM, draft]]);
    for (const bad of [{ ...draft, locale: 'de' }, { ...draft, changeNote: '' }, { ...draft, tutorMode: 'loud' }, { ...draft, body: 'x'.repeat(200_001) }]) {
      expect((await invoke(api.createCmsItemVersion, req(`/items/${ITEM}/versions`, 'POST', bad), args({ itemId: ITEM }))).status).toBe(400);
    }
  });

  it('records reject comments in the audit row only', async () => {
    const { api, portCalls, audits } = build();
    const result = await invoke(api.rejectCmsItemVersion, req(`/items/${ITEM}/versions/2/reject`, 'POST', { comments: 'Fix step 3' }), args());
    expect(result.status).toBe(200);
    expect(portCalls).toEqual([['rejectVersion', ITEM, 2]]);
    expect(audits[1]).toMatchObject({ action: 'cms.version.reject', targetType: 'item', targetId: ITEM, reason: 'Fix step 3' });
  });

  it('publishes with 202 {jobId} and an admin job naming the item version and content\'s publish job', async () => {
    const { api, portCalls, calls } = build();
    const result = await invoke(api.publishCmsItemVersion, req(`/items/${ITEM}/versions/2/publish`, 'POST'), args());
    expect(result).toMatchObject({ status: 202, body: { jobId: '01JTESTJ0B0000000000000001' } });
    expect(portCalls).toEqual([['publishVersion', ITEM, 2, { correlationId: 'corr-12345678' }]]);
    const job = calls.find((c) => c.text.includes('insert into admin.jobs'));
    expect(job?.values.slice(0, 2)).toEqual(['01JTESTJ0B0000000000000001', 'publish']);
    expect(JSON.parse(job?.values[4] as string)).toEqual({ itemId: ITEM, version: 2, publishJobId: '01JTESTPVB000000000000000A' });
  });

  it('writes no admin job when content refuses the publish', async () => {
    const fake = build(['cms-reviewer'], { publishVersion: async () => Promise.reject(problems.conflict()) });
    expect((await invoke(fake.api.publishCmsItemVersion, req(`/items/${ITEM}/versions/2/publish`, 'POST'), args())).status).toBe(409);
    expect(fake.calls.some((c) => c.text.includes('insert into admin.jobs'))).toBe(false);
  });

  it('answers 404 for a bad item ID or version, and 400 for unknown query parameters', async () => {
    const { api, portCalls } = build();
    expect((await invoke(api.getCmsItemVersion, req(`/items/x/versions/2`), args({ itemId: 'x', version: '2' }))).status).toBe(404);
    expect((await invoke(api.getCmsItemVersion, req(`/items/${ITEM}/versions/0`), args({ itemId: ITEM, version: '0' }))).status).toBe(404);
    expect((await invoke(api.getCmsItem, req(`/items/${ITEM}?x=1`), args({ itemId: ITEM }))).status).toBe(400);
    expect((await invoke(api.listCmsCourses, req('/courses?limit=99'))).status).toBe(400);
    expect(portCalls).toEqual([]);
  });

  it('passes cursor paging through to content', async () => {
    const { api, portCalls } = build();
    await invoke(api.listCmsItemVersions, req(`/items/${ITEM}/versions?limit=5`), args({ itemId: ITEM }));
    expect(portCalls).toEqual([['listVersions', ITEM, { cursor: undefined, limit: 5 }]]);
  });

  it('lists what a course needs, editors only, and refuses an unknown step or item ID', async () => {
    const { api, portCalls } = build(['cms-editor']);
    const get = (query: string) => invoke(api.listCmsReview, req(`/courses/${COURSE}/review${query}`), args({ courseId: COURSE }));
    expect((await get('?step=approve&limit=40')).status).toBe(200);
    expect((await get(`?versions=${ITEM}.1,${QID}.12`)).status).toBe(200);
    expect(portCalls).toEqual([
      ['listReview', COURSE, { step: 'approve' }, { cursor: undefined, limit: 40 }],
      ['listReview', COURSE, { versions: [`${ITEM}.1`, `${QID}.12`] }, { cursor: undefined, limit: 20 }],
    ]);
    for (const bad of ['?step=reject', '?step=toString', '?versions=', `?versions=${ITEM}`, `?versions=${ITEM}.0`, `?versions=${Array(51).fill(`${ITEM}.1`).join()}`, '?limit=51', '?other=1']) expect((await get(bad)).status).toBe(400);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.listCmsReview, req(`/courses/${COURSE}/review`), args({ courseId: COURSE }))).status).toBe(403);
    expect([...portCalls.slice(2), ...reviewer.portCalls]).toEqual([]);
  });

  it('marks a self-approval on the audit outcome, and only that (ADR-0054)', async () => {
    const approve = async (authorId: string) => {
      const { api, audits } = build(['cms-reviewer'], { approveVersion: async () => ({ authorId }) as never });
      expect((await invoke(api.approveCmsItemVersion, req(`/items/${ITEM}/versions/2/approve`, 'POST'), args())).status).toBe(200);
      return audits[1];
    };
    expect(await approve(ADMIN_ID)).toMatchObject({ action: 'cms.version.approve', targetId: ITEM, result: 'SUCCESS', reason: expect.stringContaining('Self-approval') });
    expect(await approve(COURSE)).toMatchObject({ result: 'SUCCESS', reason: null });
  });

  it('refuses a student identity and a wrong admin role before content is called', async () => {
    for (const roles of [null, ['grader']]) {
      const { api, portCalls } = build(roles);
      expect((await invoke(api.getCmsCourse, req(`/courses/${COURSE}`), args({ courseId: COURSE }))).status).toBe(403);
      expect(portCalls).toEqual([]);
    }
    const editorOnly = build(['cms-editor']);
    expect((await invoke(editorOnly.api.approveCmsItemVersion, req(`/items/${ITEM}/versions/2/approve`, 'POST'), args())).status).toBe(403);
    expect(editorOnly.portCalls).toEqual([]);
    const student = build(null);
    const { api: sa } = student;
    expect((await invoke(sa.previewCmsItemVersion, req(`/items/${ITEM}/versions/2/preview`), args())).status).toBe(403);
    expect((await invoke(sa.createAssetUploadUrl, req('/assets/upload-url', 'POST', { contentType: 'image/png', sizeBytes: 1 }), args({}))).status).toBe(403);
    expect((await invoke(sa.listQuestionBank, req('/question-bank'))).status).toBe(403);
    expect((await invoke(sa.getQuestion, req(`/question-bank/${QID}`), args({ questionId: QID }))).status).toBe(403);
    expect((await invoke(sa.updateQuestion, req(`/question-bank/${QID}`, 'PUT', question), args({ questionId: QID }))).status).toBe(403);
    expect(student.portCalls).toEqual([]);
  });

  it('previews a version', async () => {
    const { api, portCalls } = build(['cms-editor']);
    expect((await invoke(api.previewCmsItemVersion, req(`/items/${ITEM}/versions/2/preview`), args())).status).toBe(200);
    expect(portCalls).toEqual([['previewVersion', ITEM, 2]]);
  });

  it('issues an upload URL with 201 for a valid AssetUploadRequest only', async () => {
    const { api, portCalls } = build(['cms-editor']);
    const body = { contentType: 'image/png', sizeBytes: 1024, fileName: 'graph.png' };
    expect((await invoke(api.createAssetUploadUrl, req('/assets/upload-url', 'POST', body), args({}))).status).toBe(201);
    expect(portCalls).toEqual([['createAssetUploadUrl', body]]);
    for (const bad of [{}, { ...body, contentType: 'text/html' }, { ...body, sizeBytes: 52_428_801 }, { ...body, sizeBytes: 1.5 }, { ...body, path: 'x' }, { ...body, fileName: 'x'.repeat(201) }]) {
      expect((await invoke(api.createAssetUploadUrl, req('/assets/upload-url', 'POST', bad), args({}))).status).toBe(400);
    }
    expect(portCalls).toHaveLength(1);
  });

  it('lists, creates and updates bank questions against QuestionWrite', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    expect((await invoke(api.listQuestionBank, req('/question-bank?limit=5'))).status).toBe(200);
    expect((await invoke(api.createQuestion, req('/question-bank', 'POST', question), args({}))).status).toBe(201);
    expect((await invoke(api.updateQuestion, req(`/question-bank/${QID}`, 'PUT', question), args({ questionId: QID }))).status).toBe(200);
    expect(portCalls).toEqual([
      ['listQuestions', { cursor: undefined, limit: 5 }],
      ['createQuestion', question],
      ['updateQuestion', QID, question],
    ]);
    expect(audits.some((a) => a.action === 'cms.question.update' && a.targetType === 'question' && a.targetId === QID)).toBe(true);
    for (const bad of [{ ...question, answerKey: undefined }, { ...question, type: 'essay' }, { ...question, units: 'x'.repeat(33) }, { ...question, rubric: [{ step: 's' }] }, { ...question, extra: 1 },
      { ...question, solution: { en: 'x'.repeat(20_001), sv: 'ok' } }, { ...question, solution: { en: 'ok' } }, { ...question, solution: { en: 'a', sv: 'b', de: 'c' } },
      { ...question, options: ['only'] }, { ...question, options: ['a', ''] }, { ...question, options: ['a', 'x'.repeat(65)] }, { ...question, options: Array.from({ length: 11 }, (_, i) => `${i}`) }]) {
      expect((await invoke(api.createQuestion, req('/question-bank', 'POST', bad), args({}))).status).toBe(400);
    }
    expect((await invoke(api.updateQuestion, req('/question-bank/nope', 'PUT', question), args({ questionId: 'nope' }))).status).toBe(404);
    expect(portCalls).toHaveLength(3);
    const solved = { ...question, solution: { en: 'x'.repeat(20_000), sv: '$4$' } };
    expect((await invoke(api.updateQuestion, req(`/question-bank/${QID}`, 'PUT', solved), args({ questionId: QID }))).status).toBe(200);
    expect(portCalls[3]).toEqual(['updateQuestion', QID, solved]);
  });

  it('reads one bank question by ID', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    expect((await invoke(api.getQuestion, req(`/question-bank/${QID}`), args({ questionId: QID }))).status).toBe(200);
    expect(portCalls).toEqual([['getQuestion', QID]]);
    expect(audits.some((a) => a.action === 'cms.question.view' && a.targetId === QID)).toBe(true);
    expect((await invoke(api.getQuestion, req('/question-bank/x'), args({ questionId: 'x' }))).status).toBe(404);
    expect((await invoke(api.getQuestion, req(`/question-bank/${QID}?v=1`), args({ questionId: QID }))).status).toBe(400);
    expect(portCalls).toHaveLength(1);
  });

  it('creates an exam question under a course against ExamQuestionCreate (topicIds required), editors only', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    const body = { ...question, topicIds: [QID], premium: true, solution: { en: 'a', sv: 'b' } };
    const at = `/courses/${COURSE}/exam-questions`;
    expect((await invoke(api.createExamQuestion, req(at, 'POST', body), args({ courseId: COURSE }))).status).toBe(201);
    expect(portCalls).toEqual([['createExamQuestion', COURSE, body]]);
    expect(audits.some((a) => a.action === 'cms.question.create' && a.targetType === 'course' && a.targetId === COURSE)).toBe(true);
    const prefixed = { ...body, topicIds: ['top_limits'] };
    expect((await invoke(api.createExamQuestion, req(at, 'POST', prefixed), args({ courseId: COURSE }))).status).toBe(201);
    portCalls.pop();
    for (const bad of [question, { ...body, topicIds: [] }, { ...body, difficulty: 'easy' }, { ...body, topicIds: [''] }, { ...body, topicIds: ['x'.repeat(65)] }, { ...body, extra: 1 }]) {
      expect((await invoke(api.createExamQuestion, req(at, 'POST', bad), args({ courseId: COURSE }))).status).toBe(400);
    }
    expect((await invoke(api.createExamQuestion, req('/courses/x/exam-questions', 'POST', body), args({ courseId: 'x' }))).status).toBe(404);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.createExamQuestion, req(at, 'POST', body), args({ courseId: COURSE }))).status).toBe(403);
    expect(reviewer.portCalls).toEqual([]);
    expect(portCalls).toHaveLength(1);
  });
  it('creates and attaches exercises against ExerciseCreate and ExerciseAttach, and moves one through the question PUT (ADR-0049)', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    const LESSON = ITEM;
    const at = `/courses/${COURSE}/exercises`;
    expect((await invoke(api.createExercise, req(at, 'POST', { ...question, lessonId: LESSON }), args({ courseId: COURSE }))).status).toBe(201);
    expect(portCalls.pop()).toEqual(['createExercise', COURSE, { ...question, lessonId: LESSON }]);
    expect((await invoke(api.createExercise, req(at, 'POST', { ...question, lessonId: LESSON, difficulty: 'hard' }), args({ courseId: COURSE }))).status).toBe(201);
    expect(portCalls.pop()).toEqual(['createExercise', COURSE, { ...question, lessonId: LESSON, difficulty: 'hard' }]);
    for (const bad of [{ ...question, lessonId: LESSON, difficulty: 'impossible' }, question, { ...question, lessonId: LESSON, position: -1 }, { ...question, lessonId: LESSON, position: 1.5 }, { ...question, lessonId: LESSON, topicIds: [] }]) {
      expect((await invoke(api.createExercise, req(at, 'POST', bad), args({ courseId: COURSE }))).status).toBe(400);
    }
    const attach = `/question-bank/${QID}/exercise`;
    expect((await invoke(api.attachExercise, req(attach, 'POST', { lessonId: LESSON, position: 0 }), args({ questionId: QID }))).status).toBe(201);
    expect(portCalls.pop()).toEqual(['attachItem', QID, { itemType: 'exercise', lessonId: LESSON, position: 0 }]);
    for (const bad of [{}, { lessonId: LESSON, topicIds: [QID] }]) {
      expect((await invoke(api.attachExercise, req(attach, 'POST', bad), args({ questionId: QID }))).status).toBe(400);
    }
    expect((await invoke(api.attachExamQuestion, req(`/question-bank/${QID}/exam-question`, 'POST'), args({ questionId: QID }))).status).toBe(201);
    expect(portCalls.pop()).toEqual(['attachItem', QID, { itemType: 'examQuestion' }]);
    expect(audits.some((a) => a.action === 'cms.question.attach' && a.targetType === 'question' && a.targetId === QID)).toBe(true);
    const moved = { ...question, lessonId: LESSON, position: 2 };
    expect((await invoke(api.updateQuestion, req(`/question-bank/${QID}`, 'PUT', moved), args({ questionId: QID }))).status).toBe(200);
    expect(portCalls.pop()).toEqual(['updateQuestion', QID, moved]);
    expect(portCalls).toEqual([]);
  });

  it('checks an import file against the contract, and refuses aiGraded, exercises without a lesson and an empty file', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    const name = { en: 'Limits', sv: 'Gränsvärden' };
    const imported = { type: 'tf', stem: name, answerKey: true, topics: [name] };
    const lesson = { title: name, chapter: name, versions: { en: { body: 'x' }, sv: { body: 'x', widgets: [{ type: 'steps' }] } } };
    const hints = [name, name, name];
    const ruled = { ...imported, type: 'symbolic', answerKey: '1|2', answerRule: { kind: 'matrix' }, typicalErrors: [{ answer: '2|1', feedback: name }] };
    const random = { ...imported, type: 'numeric', answerKey: 'a+1', hints, variables: [{ name: 'a', min: 2, max: 9, step: 1, exclude: [5] }] };
    const send = async (body: object) => (await invoke(api.importCmsFile, req(`/courses/${COURSE}/import`, 'POST', body), args({ courseId: COURSE }))).status;
    const file = { lesson, exercises: [{ ...imported, difficulty: 'hard' }], examQuestions: [imported, ruled, ...Array.from({ length: 10 }, () => random)], examTemplate: { title: name, durationSec: 60, questionCount: 1, passRatio: 0.5 } };
    expect(await send({ ...file, lesson: { ...lesson, title: { en: ' Limits ', sv: 'Gränsvärden' } } })).toBe(201);
    expect(portCalls).toEqual([['importFile', COURSE, file]]);
    const topics = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ en: `N${from + i}`, sv: `Ä${from + i}` }));
    const list = [{ title: name }, { title: topics(1)[0], buildsOn: [] }, { title: topics(1, 1)[0], buildsOn: topics(10, 2) }];
    expect(await send({ topics: list })).toBe(201);
    expect(portCalls.pop()).toEqual(['importFile', COURSE, { topics: list }]);
    expect(await send({ topics: topics(50).map((title) => ({ title })) })).toBe(201);
    portCalls.pop();
    expect(audits.some((a) => a.action === 'cms.course.import' && a.targetType === 'course' && a.targetId === COURSE)).toBe(true);
    for (const bad of [
      {},
      { topics: [] },
      { topics: [{ buildsOn: [name] }] },
      { topics: [{ title: { en: 'x' } }] },
      { topics: [{ title: name, buildsOn: topics(11) }] },
      { topics: topics(51).map((title) => ({ title })) },
      { topics: topics(5).map((title, i) => ({ title, buildsOn: topics(10, 10 * (i + 1)) })) },
      { topics: topics(50).map((title) => ({ title })), examQuestions: [imported] },
      { exercises: [imported] },
      { examQuestions: [{ ...imported, type: 'aiGraded' }] },
      { examQuestions: [{ ...imported, topics: [] }] },
      { examQuestions: [0, 1, 2].map((q) => ({ ...imported, topics: Array.from({ length: 17 }, (_, i) => ({ en: `T${q}-${i}`, sv: `Ä${q}-${i}` })) })) },
      { examQuestions: [{ ...imported, topicIds: [QID] }] },
      { examQuestions: [{ ...random, variables: [{ name: 'a', min: 2 }] }] },
      { examQuestions: Array.from({ length: 11 }, () => random) },
      { lesson, exercises: [random], examQuestions: Array.from({ length: 10 }, () => random) },
      { examQuestions: [{ ...imported, stem: { en: ' ', sv: 'x' } }] },
      ...[[], [...hints, name], [{ en: 'x' }], [{ en: 'x', sv: ' ' }], [{ en: 'x', sv: 'x'.repeat(2001) }]].map((h) => ({ examQuestions: [{ ...imported, hints: h }] })),
      ...[{ kind: 'set' }, { kind: 'antiderivative' }, { kind: 'antiderivative', variable: 'e' }, { kind: 'matrix', rows: 2 }].map((answerRule) => ({ examQuestions: [{ ...ruled, answerRule }] })),
      ...[[], Array(6).fill(ruled.typicalErrors[0]), [{ answer: 'x' }], [{ answer: 'x', feedback: { en: 'x', sv: ' ' } }], [{ answer: 'x', feedback: { en: 'x', sv: 'x'.repeat(501) } }], [{ answer: true, feedback: name }]].map((typicalErrors) => ({ examQuestions: [{ ...ruled, typicalErrors }] })),
      { examQuestions: [{ ...imported, difficulty: 'easy' }] },
      { lesson, exercises: [{ ...imported, difficulty: 'extreme' }] },
      { lesson: { ...lesson, versions: { en: { body: 'x' } } } },
    ]) expect(await send(bad)).toBe(400);
    expect(portCalls).toHaveLength(1);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.importCmsFile, req(`/courses/${COURSE}/import`, 'POST', file), args({ courseId: COURSE }))).status).toBe(403);
  });

  it('lists, creates and updates exam templates against CmsExamTemplateWrite, editors only (ADR-0045)', async () => {
    const { api, portCalls, audits } = build(['cms-editor']);
    const TID = ITEM;
    const body = { title: { en: 'Exam', sv: 'Tenta' }, durationSec: 14_400, questionCount: 10, passRatio: 0.6 };
    expect((await invoke(api.listCmsExamTemplates, req(`/exam-templates?courseId=${COURSE}&limit=5`))).status).toBe(200);
    expect((await invoke(api.listCmsExamTemplates, req('/exam-templates'))).status).toBe(200);
    for (const bad of ['?courseId=', `?courseId=${'x'.repeat(65)}`, '?course=1', `?courseId=${COURSE}&courseId=${COURSE}`, '?limit=51']) {
      expect((await invoke(api.listCmsExamTemplates, req(`/exam-templates${bad}`))).status).toBe(400);
    }
    const at = `/courses/${COURSE}/exam-templates`;
    const full = { ...body, premium: true, selection: { topicIds: ['top_limits'], types: ['tf', 'numeric'] } };
    expect((await invoke(api.createCmsExamTemplate, req(at, 'POST', full), args({ courseId: COURSE }))).status).toBe(201);
    expect((await invoke(api.updateCmsExamTemplate, req(`/exam-templates/${TID}`, 'PUT', body), args({ templateId: TID }))).status).toBe(200);
    expect(portCalls).toEqual([
      ['listExamTemplates', COURSE, { cursor: undefined, limit: 5 }],
      ['listExamTemplates', undefined, { cursor: undefined, limit: 20 }],
      ['createExamTemplate', COURSE, full],
      ['updateExamTemplate', TID, body],
    ]);
    expect(audits.some((a) => a.action === 'cms.template.create' && a.targetType === 'course' && a.targetId === COURSE)).toBe(true);
    expect(audits.some((a) => a.action === 'cms.template.update' && a.targetType === 'template' && a.targetId === TID)).toBe(true);
    for (const bad of [
      { ...body, passRatio: undefined }, { ...body, passRatio: 0 }, { ...body, passRatio: 1.01 }, { ...body, durationSec: 59 }, { ...body, durationSec: 14_401 },
      { ...body, durationSec: 60.5 }, { ...body, questionCount: 0 }, { ...body, questionCount: 101 }, { ...body, title: { en: 'Exam' } }, { ...body, extra: 1 },
      { ...body, selection: { types: ['essay'] } }, { ...body, selection: { lessons: [] } }, { ...body, selection: { topicIds: Array(51).fill('t') } },
    ]) {
      expect((await invoke(api.createCmsExamTemplate, req(at, 'POST', bad), args({ courseId: COURSE }))).status).toBe(400);
      expect((await invoke(api.updateCmsExamTemplate, req(`/exam-templates/${TID}`, 'PUT', bad), args({ templateId: TID }))).status).toBe(400);
    }
    expect((await invoke(api.createCmsExamTemplate, req('/courses/x/exam-templates', 'POST', body), args({ courseId: 'x' }))).status).toBe(404);
    expect((await invoke(api.updateCmsExamTemplate, req('/exam-templates/x', 'PUT', body), args({ templateId: 'x' }))).status).toBe(404);
    expect(portCalls).toHaveLength(4);
    const reviewer = build(['cms-reviewer']);
    expect((await invoke(reviewer.api.createCmsExamTemplate, req(at, 'POST', body), args({ courseId: COURSE }))).status).toBe(403);
    expect((await invoke(reviewer.api.listCmsExamTemplates, req('/exam-templates'))).status).toBe(403);
    expect(reviewer.portCalls).toEqual([]);
  });
});
