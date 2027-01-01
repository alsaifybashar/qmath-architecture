import type { AdminGroup } from '@qmath/authz';
import { BODY_LIMITS, parseJsonBody, parsePageParams, problems, readBody, ulid } from '@qmath/server';
import type { HttpResult, ValidationIssue } from '@qmath/server';
import { DIFFICULTY_LEVELS } from '@qmath/contracts/events';
import { z } from 'zod';
import { createJob } from '../../admin/index.js';
import type { AdminContext, WithAdmin } from '../../admin/index.js';
import { errorsSchema, ruleSchema } from '../domain/answer-rule.js';
import { REVIEW_STEPS, type ReviewStep } from '../domain/review.js';
import type {
  AssetUploadInput,
  CmsCourseInput,
  CmsExamTemplateInput,
  CmsImport,
  CmsLessonInput,
  CmsLessonUpdateInput,
  CmsTopicInput,
  CmsVersionInput,
  ContentAdminPort,
  ExamQuestionInput,
  ExerciseAttachInput,
  ExerciseInput,
  QuestionInput,
} from './index.js';

/** Next.js 15 passes dynamic segments as a promise. */
export interface CmsRouteArgs {
  params: Promise<{ courseId?: string; lessonId?: string; topicId?: string; itemId?: string; version?: string; questionId?: string; templateId?: string }>;
}

const bilingual = z.strictObject({ en: z.string(), sv: z.string() });
const ulidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
/** shared.yaml `Id`: an opaque ID, a ULID with an optional type prefix such as `top_`. */
const opaqueId = z.string().min(1).max(64);
const expectedUpdatedAt = z.iso.datetime({ offset: true }).optional();
const courseSchema = z.strictObject({
  title: bilingual,
  description: bilingual.optional(),
  premium: z.boolean().optional(),
  chapters: z.array(z.strictObject({ title: bilingual, lessonIds: z.array(ulidSchema) })).optional(),
  expectedUpdatedAt,
});
const lessonSchema = z.strictObject({ title: bilingual, chapterIndex: z.number().int().min(0).optional(), premium: z.boolean().optional(), expectedUpdatedAt });
/** content.items.position is a Postgres integer. */
const position = z.number().int().min(0).max(2_147_483_647).optional();
const lessonUpdateSchema = z.strictObject({ title: bilingual, position });
const topicName = z.string().trim().min(1).max(200);
const names = z.strictObject({ en: topicName, sv: topicName });
/** shared.yaml `BookSection`. Without line breaks, like the check of `content.topics`, and without what jsonb refuses: NUL and half a surrogate pair. */
const bookId = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/);
const bookSection = z.strictObject({ bookId, sectionId: bookId, title: z.string().regex(/^[^\p{Cc}\p{Cs}]{1,250}$/u) });
const topicSchema = z.strictObject({ title: names, buildsOn: z.array(opaqueId).max(10).optional(), bookSections: z.array(bookSection).max(5).optional() });
const versionSchema = z.strictObject({
  locale: z.enum(['en', 'sv']),
  body: z.string().max(200_000),
  widgets: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
  tutorMode: z.enum(['hint', 'socratic', 'full', 'off']).optional(),
  changeNote: z.string().min(1).max(500),
});
const rejectSchema = z.strictObject({ comments: z.string().min(1).max(2000) });
const assetSchema = z.strictObject({
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'audio/mpeg', 'video/mp4']),
  sizeBytes: z.number().int().min(1).max(52_428_800),
  fileName: z.string().max(200).optional(),
});
const questionType = z.enum(['mc', 'tf', 'numeric', 'symbolic', 'aiGraded']);
const hintText = z.string().max(2000).refine((text) => text.trim() !== '', 'A hint needs a text in both languages');
const questionSchema = z.strictObject({
  type: questionType,
  stem: bilingual,
  answerKey: z.union([z.array(z.string()), z.boolean(), z.number(), z.string()]),
  solution: z.strictObject({ en: z.string().max(20_000), sv: z.string().max(20_000) }).optional(),
  tolerance: z.number().min(0).optional(),
  units: z.string().max(32).optional(),
  symbolicForm: z.string().max(500).optional(),
  options: z.array(z.string().min(1).max(64)).min(2).max(10).optional(),
  rubric: z.array(z.strictObject({ step: z.string().max(500), maxPoints: z.number().min(0) })).optional(),
  // Only the shape: `variableErrors` checks the values and says what is wrong in an author's words.
  variables: z.array(z.strictObject({ name: z.string(), min: z.number(), max: z.number(), step: z.number(), exclude: z.array(z.number()).optional() })).optional(),
  hints: z.array(z.strictObject({ en: hintText, sv: hintText })).min(1).max(3).optional(),
  answerRule: ruleSchema.optional(),
  typicalErrors: errorsSchema.optional(),
  difficulty: z.enum(DIFFICULTY_LEVELS).optional(),
  topicIds: z.array(opaqueId).min(1).max(20).optional(),
  premium: z.boolean().optional(),
});
const examQuestionSchema = questionSchema.omit({ difficulty: true }).extend({ topicIds: z.array(opaqueId).min(1).max(20) });
const exerciseAttachSchema = z.strictObject({ lessonId: opaqueId, position });
const exerciseSchema = questionSchema.extend(exerciseAttachSchema.shape);
const questionUpdateSchema = questionSchema.extend({ lessonId: opaqueId.optional(), position });
const templateSchema = z.strictObject({
  title: bilingual,
  // exams.templates allows at most 4 h (PO 2026-12-20); the contract's 28800 would dead-letter in the exams consumer.
  durationSec: z.number().int().min(60).max(14_400),
  questionCount: z.number().int().min(1).max(100),
  selection: z.strictObject({ topicIds: z.array(opaqueId).max(50).optional(), types: z.array(questionType).optional() }).optional(),
  passRatio: z.number().gt(0).max(1),
  premium: z.boolean().optional(),
});

const importVersion = versionSchema.pick({ body: true, widgets: true });
const importStem = z.string().trim().min(1);
const importQuestionSchema = questionSchema
  .pick({ answerKey: true, solution: true, variables: true, tolerance: true, units: true, options: true, hints: true, answerRule: true, typicalErrors: true, difficulty: true })
  .extend({ type: questionType.exclude(['aiGraded']), stem: z.strictObject({ en: importStem, sv: importStem }), topics: z.array(names).min(1).max(20) });
/** Checking one can take 2 s, and an admin route has 25 s. The console says it first (import-file.ts). */
const MAX_RANDOM_QUESTIONS = 10;
const importSchema = z
  .strictObject({
    topics: z.array(z.strictObject({ title: names, buildsOn: z.array(names).max(10).optional() })).min(1).max(50).optional(),
    lesson: z.strictObject({ title: names, chapter: names.optional(), versions: z.strictObject({ en: importVersion, sv: importVersion }) }).optional(),
    exercises: z.array(importQuestionSchema).min(1).max(100).optional(),
    examQuestions: z.array(importQuestionSchema.omit({ difficulty: true })).min(1).max(100).optional(),
    examTemplate: templateSchema.pick({ durationSec: true, questionCount: true, passRatio: true }).extend({ title: names, topics: z.array(names).max(50).optional() }).optional(),
  })
  .refine((f) => Object.keys(f).length > 0, 'The file holds nothing to import')
  .refine(
    (f) => {
      const used = [...(f.exercises ?? []), ...(f.examQuestions ?? []), ...(f.examTemplate ? [f.examTemplate] : [])].flatMap((x) => x.topics ?? []);
      const listed = (f.topics ?? []).flatMap((t) => [t.title, ...(t.buildsOn ?? [])]);
      return new Set([...used, ...listed].map((t) => `${t.sv} / ${t.en}`)).size <= 50;
    },
    'The file names more than 50 different topics',
  )
  .refine(
    (f) => [...(f.exercises ?? []), ...(f.examQuestions ?? [])].filter((q) => q.variables !== undefined).length <= MAX_RANDOM_QUESTIONS,
    `At most ${MAX_RANDOM_QUESTIONS} questions of a file can have random numbers`,
  )
  .refine((f) => f.exercises === undefined || f.lesson !== undefined, { path: ['exercises'], message: 'Exercises need their lesson' });

const EDITOR: readonly AdminGroup[] = ['cms-editor'];
const REVIEWER: readonly AdminGroup[] = ['cms-reviewer'];

/** zod leaves absent optional keys out, so the parsed value is the port's input type under exactOptionalPropertyTypes. */
const parse = <T>(schema: z.ZodType, raw: string): T => validate<T>(schema, parseJsonBody(raw));

function validate<T>(schema: z.ZodType, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return result.data as T;
}

/** A question that comes from a form and not through a route, checked as the routes check it. */
export const parseQuestion = (value: unknown): QuestionInput => validate(questionSchema, value);

function checkQuery(request: Request, allowed: readonly string[]): URLSearchParams {
  const params = new URL(request.url).searchParams;
  const issues: ValidationIssue[] = [];
  for (const name of new Set(params.keys())) {
    if (!allowed.includes(name)) issues.push({ path: name, message: 'Unknown query parameter' });
    else if (params.getAll(name).length > 1) issues.push({ path: name, message: 'Given more than once' });
  }
  if (issues.length > 0) throw problems.validationFailed(issues);
  return params;
}

async function idOf(args: CmsRouteArgs, name: 'courseId' | 'lessonId' | 'topicId' | 'itemId' | 'questionId' | 'templateId'): Promise<string> {
  const id = (await args.params)[name];
  if (id === undefined || !ulidSchema.safeParse(id).success) throw problems.notFound();
  return id;
}

/** `?step=` and `?versions=` (`itemId.version`, comma-separated, at most a page of them) of the review list. */
function reviewFilter(params: URLSearchParams): { step?: ReviewStep; versions?: string[] } {
  const step = params.get('step');
  const versions = params.get('versions')?.split(',');
  const issues: ValidationIssue[] = [];
  if (step !== null && !Object.hasOwn(REVIEW_STEPS, step)) issues.push({ path: 'step', message: `Must be one of ${Object.keys(REVIEW_STEPS).join(', ')}` });
  if (versions !== undefined && !z.array(z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}\.[1-9]\d{0,8}$/)).max(50).safeParse(versions).success) {
    issues.push({ path: 'versions', message: 'Must be 1 to 50 of itemId.version' });
  }
  if (issues.length > 0) throw problems.validationFailed(issues);
  return { ...(step === null ? {} : { step: step as ReviewStep }), ...(versions === undefined ? {} : { versions }) };
}

async function versionOf(args: CmsRouteArgs): Promise<number> {
  const raw = (await args.params).version ?? '';
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw problems.notFound();
  return Number(raw);
}

const ok = (body: unknown, status = 200): HttpResult => ({ status, body });
const course = async (_r: Request, args: CmsRouteArgs) => ({ type: 'course', id: await idOf(args, 'courseId') });
const item = async (_r: Request, args: CmsRouteArgs) => ({ type: 'item', id: await idOf(args, 'itemId') });
const lesson = async (_r: Request, args: CmsRouteArgs) => ({ type: 'item', id: await idOf(args, 'lessonId') });
const topic = async (_r: Request, args: CmsRouteArgs) => ({ type: 'topic', id: await idOf(args, 'topicId') });
const question = async (_r: Request, args: CmsRouteArgs) => ({ type: 'question', id: await idOf(args, 'questionId') });
const template = async (_r: Request, args: CmsRouteArgs) => ({ type: 'template', id: await idOf(args, 'templateId') });

/**
 * The /v1/cms routes of api.md §4.11 over content's admin port (ADM-02d). `withAdmin` checks aal2, the group and
 * writes the audit rows; the port checks the group again. Bodies are validated here against admin.yaml, up to 2 MB.
 */
export function createCmsHandlers(withAdmin: WithAdmin, port: ContentAdminPort, newId: () => string = ulid) {
  /** A write: reads and validates the body, then runs once per Idempotency-Key when one is sent. */
  const write = (
    groups: readonly AdminGroup[],
    action: string,
    target: typeof course | undefined,
    run: (ctx: AdminContext, raw: string, args: CmsRouteArgs) => Promise<HttpResult>,
  ) =>
    withAdmin({ groups, action, ...(target ? { target } : {}) }, async (ctx: AdminContext, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      const raw = await readBody(ctx.request, BODY_LIMITS.cms);
      const path = new URL(ctx.request.url).pathname;
      return ctx.idempotent(`${path}\n${raw}`, () => run(ctx, raw, args), { required: false });
    });

  return {
    /** `GET /v1/cms/courses`. */
    listCmsCourses: withAdmin({ groups: EDITOR, action: 'cms.course.list' }, async (ctx) =>
      ok(await port.listCourses(ctx.admin, parsePageParams(checkQuery(ctx.request, ['cursor', 'limit'])))),
    ),
    /** `POST /v1/cms/courses`: 201. */
    createCmsCourse: write(EDITOR, 'cms.course.create', undefined, async (ctx, raw) => ok(await port.createCourse(ctx.admin, parse<CmsCourseInput>(courseSchema, raw)), 201)),
    /** `GET /v1/cms/courses/{courseId}`. */
    getCmsCourse: withAdmin({ groups: EDITOR, action: 'cms.course.view', target: course }, async (ctx, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      return ok(await port.getCourse(ctx.admin, await idOf(args, 'courseId')));
    }),
    /** `PUT /v1/cms/courses/{courseId}`. */
    putCmsCourse: write(EDITOR, 'cms.course.update', course, async (ctx, raw, args) =>
      ok(await port.updateCourse(ctx.admin, await idOf(args, 'courseId'), parse<CmsCourseInput>(courseSchema, raw))),
    ),
    /** `GET /v1/cms/courses/{courseId}/review`: what still needs submit, approve or publish. */
    listCmsReview: withAdmin({ groups: EDITOR, action: 'cms.review.list', target: course }, async (ctx, args: CmsRouteArgs) => {
      const params = checkQuery(ctx.request, ['step', 'versions', 'cursor', 'limit']);
      return ok(await port.listReview(ctx.admin, await idOf(args, 'courseId'), reviewFilter(params), parsePageParams(params)));
    }),
    /** `POST /v1/cms/courses/{courseId}/lessons`: 201. */
    createCmsLesson: write(EDITOR, 'cms.lesson.create', course, async (ctx, raw, args) =>
      ok(await port.createLesson(ctx.admin, await idOf(args, 'courseId'), parse<CmsLessonInput>(lessonSchema, raw)), 201),
    ),
    /** `PUT /v1/cms/courses/{courseId}/lessons/{lessonId}`: title and place, at once. */
    updateCmsLesson: write(EDITOR, 'cms.lesson.update', lesson, async (ctx, raw, args) =>
      ok(await port.updateLesson(ctx.admin, await idOf(args, 'courseId'), await idOf(args, 'lessonId'), parse<CmsLessonUpdateInput>(lessonUpdateSchema, raw))),
    ),
    /** `POST /v1/cms/courses/{courseId}/topics`: 201. */
    createCmsTopic: write(EDITOR, 'cms.topic.create', course, async (ctx, raw, args) =>
      ok(await port.createTopic(ctx.admin, await idOf(args, 'courseId'), parse<CmsTopicInput>(topicSchema, raw)), 201),
    ),
    /** `PUT /v1/cms/courses/{courseId}/topics/{topicId}`: a new name, the earlier topics it builds on, and its sections of books. */
    updateCmsTopic: write(EDITOR, 'cms.topic.update', topic, async (ctx, raw, args) =>
      ok(await port.renameTopic(ctx.admin, await idOf(args, 'courseId'), await idOf(args, 'topicId'), parse<CmsTopicInput>(topicSchema, raw))),
    ),
    /** `GET /v1/cms/items/{itemId}`. */
    getCmsItem: withAdmin({ groups: EDITOR, action: 'cms.item.view', target: item }, async (ctx, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      return ok(await port.getItem(ctx.admin, await idOf(args, 'itemId')));
    }),
    /** `GET /v1/cms/items/{itemId}/versions`. */
    listCmsItemVersions: withAdmin({ groups: EDITOR, action: 'cms.version.list', target: item }, async (ctx, args: CmsRouteArgs) =>
      ok(await port.listVersions(ctx.admin, await idOf(args, 'itemId'), parsePageParams(checkQuery(ctx.request, ['cursor', 'limit'])))),
    ),
    /** `POST /v1/cms/items/{itemId}/versions`: 201, a new draft. */
    createCmsItemVersion: write(EDITOR, 'cms.version.create', item, async (ctx, raw, args) =>
      ok(await port.createVersion(ctx.admin, await idOf(args, 'itemId'), parse<CmsVersionInput>(versionSchema, raw)), 201),
    ),
    /** `GET /v1/cms/items/{itemId}/versions/{version}`. */
    getCmsItemVersion: withAdmin({ groups: EDITOR, action: 'cms.version.view', target: item }, async (ctx, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      return ok(await port.getVersion(ctx.admin, await idOf(args, 'itemId'), await versionOf(args)));
    }),
    /** `GET .../preview`: the rendered body. */
    previewCmsItemVersion: withAdmin({ groups: EDITOR, action: 'cms.version.preview', target: item }, async (ctx, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      return ok(await port.previewVersion(ctx.admin, await idOf(args, 'itemId'), await versionOf(args)));
    }),
    /** `POST .../submit`: draft → review. */
    submitCmsItemVersion: write(EDITOR, 'cms.version.submit', item, async (ctx, _raw, args) =>
      ok(await port.submitVersion(ctx.admin, await idOf(args, 'itemId'), await versionOf(args))),
    ),
    /** `POST .../approve`: review → approved; the reviewer is the author only while they are the only active admin. */
    approveCmsItemVersion: write(REVIEWER, 'cms.version.approve', item, async (ctx, _raw, args) => {
      const approved = await port.approveVersion(ctx.admin, await idOf(args, 'itemId'), await versionOf(args));
      if (approved.authorId === ctx.admin.adminId) ctx.audit.reason = 'Self-approval: the only active admin (ADR-0054)';
      return ok(approved);
    }),
    /** `POST .../reject`: review → draft. The comments go to the audit row only. */
    rejectCmsItemVersion: write(REVIEWER, 'cms.version.reject', item, async (ctx, raw, args) => {
      ctx.audit.reason = parse<{ comments: string }>(rejectSchema, raw).comments;
      return ok(await port.rejectVersion(ctx.admin, await idOf(args, 'itemId'), await versionOf(args)));
    }),
    /**
     * `POST .../publish`: 202 {jobId}. Content queues the publish first, so a refused publish leaves no admin job; only a
     * failed admin commit could leave a publish without one. The job's params name content's `publishJobId`, which the
     * admin consumer matches on content.published to complete the job and write the audit outcome (ADR-0045).
     */
    publishCmsItemVersion: write(REVIEWER, 'cms.version.publish', item, async (ctx, _raw, args) => {
      const itemId = await idOf(args, 'itemId');
      const version = await versionOf(args);
      const jobId = newId();
      await ctx.run(async (tx) => {
        const { publishJobId } = await port.publishVersion(ctx.admin, itemId, version, { correlationId: ctx.correlationId });
        await createJob(tx, { jobId, kind: 'publish', requestedBy: ctx.admin.adminId, requestId: ctx.requestId, params: { itemId, version, publishJobId } });
      });
      return ok({ jobId }, 202);
    }),
    /** `POST /v1/cms/items/{itemId}/unpublish`. */
    unpublishCmsItem: write(REVIEWER, 'cms.item.unpublish', item, async (ctx, _raw, args) =>
      ok(await port.unpublishItem(ctx.admin, await idOf(args, 'itemId'), { correlationId: ctx.correlationId })),
    ),
    /** `POST /v1/cms/assets/upload-url`: 201, a presigned upload valid 5 minutes. */
    createAssetUploadUrl: write(EDITOR, 'cms.asset.upload_url', undefined, async (ctx, raw) =>
      ok(await port.createAssetUploadUrl(ctx.admin, parse<AssetUploadInput>(assetSchema, raw)), 201),
    ),
    /** `GET /v1/cms/question-bank`. */
    listQuestionBank: withAdmin({ groups: EDITOR, action: 'cms.question.list' }, async (ctx) =>
      ok(await port.listQuestions(ctx.admin, parsePageParams(checkQuery(ctx.request, ['cursor', 'limit'])))),
    ),
    /** `GET /v1/cms/question-bank/{questionId}`. */
    getQuestion: withAdmin({ groups: EDITOR, action: 'cms.question.view', target: question }, async (ctx, args: CmsRouteArgs) => {
      checkQuery(ctx.request, []);
      return ok(await port.getQuestion(ctx.admin, await idOf(args, 'questionId')));
    }),
    /** `POST /v1/cms/question-bank`: 201. Deprecated by ADR-0045 for `POST /v1/cms/courses/{courseId}/exam-questions`. */
    createQuestion: write(EDITOR, 'cms.question.create', undefined, async (ctx, raw) =>
      ok(await port.createQuestion(ctx.admin, parse<QuestionInput>(questionSchema, raw)), 201),
    ),
    /** `POST /v1/cms/courses/{courseId}/exam-questions`: 201, the question and its examQuestion item at version 1. */
    createExamQuestion: write(EDITOR, 'cms.question.create', course, async (ctx, raw, args) =>
      ok(await port.createExamQuestion(ctx.admin, await idOf(args, 'courseId'), parse<ExamQuestionInput>(examQuestionSchema, raw)), 201),
    ),
    /** `POST /v1/cms/courses/{courseId}/exercises`: 201, the question and its exercise item at version 1 (ADR-0049). */
    createExercise: write(EDITOR, 'cms.question.create', course, async (ctx, raw, args) =>
      ok(await port.createExercise(ctx.admin, await idOf(args, 'courseId'), parse<ExerciseInput>(exerciseSchema, raw)), 201),
    ),
    /** `POST /v1/cms/courses/{courseId}/import`: 201, the drafts of one course file, all or nothing. */
    importCmsFile: write(EDITOR, 'cms.course.import', course, async (ctx, raw, args) =>
      ok(await port.importFile(ctx.admin, await idOf(args, 'courseId'), parse<CmsImport>(importSchema, raw)), 201),
    ),
    /** `PUT /v1/cms/question-bank/{questionId}`: the next version. */
    updateQuestion: write(EDITOR, 'cms.question.update', question, async (ctx, raw, args) =>
      ok(await port.updateQuestion(ctx.admin, await idOf(args, 'questionId'), parse<QuestionInput>(questionUpdateSchema, raw))),
    ),
    /** `POST /v1/cms/question-bank/{questionId}/exercise`: 201, a new exercise item for the question (ADR-0049). */
    attachExercise: write(EDITOR, 'cms.question.attach', question, async (ctx, raw, args) => {
      const lesson = parse<ExerciseAttachInput>(exerciseAttachSchema, raw);
      return ok(await port.attachItem(ctx.admin, await idOf(args, 'questionId'), { itemType: 'exercise', ...lesson }), 201);
    }),
    /** `POST /v1/cms/question-bank/{questionId}/exam-question`: 201, a new examQuestion item; any body is ignored. */
    attachExamQuestion: write(EDITOR, 'cms.question.attach', question, async (ctx, _raw, args) =>
      ok(await port.attachItem(ctx.admin, await idOf(args, 'questionId'), { itemType: 'examQuestion' }), 201),
    ),
    /** `GET /v1/cms/exam-templates?courseId=`. */
    listCmsExamTemplates: withAdmin({ groups: EDITOR, action: 'cms.template.list' }, async (ctx) => {
      const params = checkQuery(ctx.request, ['courseId', 'cursor', 'limit']);
      const courseId = params.get('courseId') ?? undefined;
      if (courseId !== undefined && !opaqueId.safeParse(courseId).success) throw problems.validationFailed([{ path: 'courseId', message: 'Not an ID' }]);
      return ok(await port.listExamTemplates(ctx.admin, courseId, parsePageParams(params)));
    }),
    /** `POST /v1/cms/courses/{courseId}/exam-templates`: 201, the template and its examTemplate item at version 1 (ADR-0045). */
    createCmsExamTemplate: write(EDITOR, 'cms.template.create', course, async (ctx, raw, args) =>
      ok(await port.createExamTemplate(ctx.admin, await idOf(args, 'courseId'), parse<CmsExamTemplateInput>(templateSchema, raw)), 201),
    ),
    /** `PUT /v1/cms/exam-templates/{templateId}`: the next version. */
    updateCmsExamTemplate: write(EDITOR, 'cms.template.update', template, async (ctx, raw, args) =>
      ok(await port.updateExamTemplate(ctx.admin, await idOf(args, 'templateId'), parse<CmsExamTemplateInput>(templateSchema, raw))),
    ),
  };
}
