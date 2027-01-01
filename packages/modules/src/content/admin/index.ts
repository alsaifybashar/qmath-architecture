import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import { buildEnvelope, writeOutbox, type Sql } from '@qmath/events';
import { renderMarkdown } from '@qmath/render';
import { buildPage, ProblemError, problems, ulid } from '@qmath/server';
import type { Page, ValidationIssue } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { answerRuleErrors, gridOf, type AnswerRule } from '../domain/answer-rule.js';
import { missingTemplateForPublish } from '../domain/exam-template.js';
import { GRADED_ITEM_TYPES, missingForPublish, QUESTION_PACK_COLUMNS, type QuestionPackRow } from '../domain/question.js';
import { REVIEW_STEPS, type ReviewStep } from '../domain/review.js';
import { drawValues, fillQuestion, variableErrors, type VariableQuestion } from '../domain/variables.js';
import { lessonOverflow } from '../publisher/bundle.js';
import { s3AssetUploadSigner, type SignAssetUpload } from './assets.js';
import { assertSafeContent } from './sanitize.js';

type S = AdminComponents['schemas'];
export type CmsCourse = S['CmsCourse'];
export type CmsCourseInput = S['CmsCourseCreate'];
export type CmsLessonInput = S['CmsLessonCreate'];
export type CmsLessonUpdateInput = S['CmsLessonUpdate'];
export type CmsItem = S['CmsItem'];
export type CmsTopic = S['CmsTopic'];
export type CmsTopicInput = S['CmsTopicWrite'];
export type CmsVersion = S['CmsVersion'];
export type CmsImport = S['CmsImport'];
export type CmsImportResult = S['CmsImportResult'];
export type CmsReviewEntry = S['CmsReviewEntry'];
export type CmsVersionInput = S['CmsVersionCreate'];
export type Question = S['Question'];
export type QuestionInput = S['QuestionWrite'];
export type ExamQuestionInput = S['ExamQuestionCreate'];
export type ExerciseInput = S['ExerciseCreate'];
export type ExerciseAttachInput = S['ExerciseAttach'];
export type CmsPreview = S['CmsPreview'];
export type AssetUploadInput = S['AssetUploadRequest'];
export type AssetUploadUrl = S['AssetUploadUrl'];
export type CmsExamTemplate = S['CmsExamTemplate'];
export type CmsExamTemplateInput = S['CmsExamTemplateWrite'];
type CmsState = S['CmsState'];
type Bilingual = S['CmsCourse']['title'];

export interface PageRequest {
  cursor: Record<string, string | number> | undefined;
  limit: number;
}

/**
 * Content operations for the admin CMS (api.md §4.11), called only by admin route handlers inside `withAdmin`, which
 * has already verified the token, `aal2` and written the intent audit row, and has validated the request body against
 * admin.yaml. Each operation checks the role again, so a student identity (no admin groups) is refused here too.
 */
export interface ContentAdminPort {
  listCourses(admin: AdminIdentity, page: PageRequest): Promise<Page<CmsCourse>>;
  createCourse(admin: AdminIdentity, input: CmsCourseInput): Promise<CmsCourse>;
  getCourse(admin: AdminIdentity, courseId: string): Promise<CmsCourse>;
  updateCourse(admin: AdminIdentity, courseId: string, input: CmsCourseInput): Promise<CmsCourse>;
  /**
   * Creates everything one course file holds as drafts, in one transaction. Chapters and topics go by name: found by both
   * names, else created. Refuses a lesson, template or question the course already has. `topics` replaces the links of the
   * topics it names that have `buildsOn`, at once.
   */
  importFile(admin: AdminIdentity, courseId: string, file: CmsImport): Promise<CmsImportResult>;
  createLesson(admin: AdminIdentity, courseId: string, input: CmsLessonInput): Promise<CmsItem>;
  /**
   * Renames a lesson and, with `position`, moves it to that place among the course's lessons, renumbering the rest. The
   * catalogue reads the title from the version body, so students see a new title with the next version of each language.
   */
  updateLesson(admin: AdminIdentity, courseId: string, lessonId: string, input: CmsLessonUpdateInput): Promise<CmsItem>;
  createTopic(admin: AdminIdentity, courseId: string, input: CmsTopicInput): Promise<CmsTopic>;
  /**
   * Students see a new name when the publisher next writes the catalogue (any publish except an exam template's). `buildsOn`
   * and `bookSections` count at once, the latter by a new catalogue; without them the links stay.
   */
  renameTopic(admin: AdminIdentity, courseId: string, topicId: string, input: CmsTopicInput): Promise<CmsTopic>;
  getItem(admin: AdminIdentity, itemId: string): Promise<CmsItem>;
  listVersions(admin: AdminIdentity, itemId: string, page: PageRequest): Promise<Page<CmsVersion>>;
  /**
   * Saves a new draft. Versions are numbered per item, across locales, so `/versions/{version}` names one row. The body,
   * change note and widgets are sanitised on write: unsafe markup is refused with 400. So is a lesson the publisher would
   * reject as too long, with the characters to cut in `extra.tooLongBy`.
   */
  createVersion(admin: AdminIdentity, itemId: string, input: CmsVersionInput): Promise<CmsVersion>;
  getVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsVersion>;
  /** The version's body rendered by `@qmath/render` (sanitised Markdown with KaTeX), with its widgets. */
  previewVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsPreview>;
  /**
   * A presigned PUT to `content-assets` under a server-chosen key, valid 5 minutes and bound to the content type and
   * size. Types and sizes the bucket refuses are 400 here.
   */
  createAssetUploadUrl(admin: AdminIdentity, input: AssetUploadInput): Promise<AssetUploadUrl>;
  /** The latest version of each exam template, of one course or all, in every state (ADR-0045). */
  listExamTemplates(admin: AdminIdentity, courseId: string | undefined, page: PageRequest): Promise<Page<CmsExamTemplate>>;
  /** The template at version 1 and its `examTemplate` item (`itemId = templateId`) with draft versions 1 in both locales. */
  createExamTemplate(admin: AdminIdentity, courseId: string, input: CmsExamTemplateInput): Promise<CmsExamTemplate>;
  /** Saves version N of the template and of both locales' item versions; `premium` applies to the item at once. */
  updateExamTemplate(admin: AdminIdentity, templateId: string, input: CmsExamTemplateInput): Promise<CmsExamTemplate>;
  /**
   * The newest version of each item and locale of the course that still needs a step, or with `versions`
   * (`itemId.version`) exactly those, in any state. Lessons, exercises, exam questions, then exam templates; an item's lowest version first.
   */
  listReview(admin: AdminIdentity, courseId: string, filter: { step?: ReviewStep; versions?: string[] }, page: PageRequest): Promise<Page<CmsReviewEntry>>;
  /** draft → review. */
  submitVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsVersion>;
  /** review → approved; the reviewer must not be the author (403), except the only active admin (ADR-0054). */
  approveVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsVersion>;
  /** review → draft. The comments stay in the admin audit row. */
  rejectVersion(admin: AdminIdentity, itemId: string, version: number): Promise<CmsVersion>;
  /**
   * Queues an approved version for the publisher: a `content.publish_jobs` row and a `{jobId}` message on the
   * `content_publish` queue, in one transaction. The publisher marks the version published and emits content.published.
   * An exercise or exam question whose question lacks its answer key or a solution in either locale is 409 with
   * `extra.missing[]` (ADR-0047); so is an exam template version without a title in either locale.
   */
  publishVersion(admin: AdminIdentity, itemId: string, version: number, ctx: CallContext): Promise<{ publishJobId: string }>;
  /** Takes a published item offline now, emits content.unpublished and queues an `unpublish` job for the catalogue. */
  unpublishItem(admin: AdminIdentity, itemId: string, ctx: CallContext): Promise<CmsItem>;
  /** The latest version of one question. */
  getQuestion(admin: AdminIdentity, questionId: string): Promise<Question>;
  /** The latest version of each question. */
  listQuestions(admin: AdminIdentity, page: PageRequest): Promise<Page<Question>>;
  createQuestion(admin: AdminIdentity, input: QuestionInput): Promise<Question>;
  /**
   * Saves the next version N. A question keeps its type: changing it is 409. Every item the question backs gets draft
   * versions N in both locales in the same transaction, and `topicIds`/`premium` apply to all of them: `premium`
   * at once, `topicIds` when N is published (ADR-0045, ADR-0049). `lessonId` goes into the exercise's version N; `position` alone reorders it at once, with `lessonId` it
   * waits for that version's publish. Item fields the question has no item for are 400.
   */
  updateQuestion(admin: AdminIdentity, questionId: string, input: QuestionInput): Promise<Question>;
  /** The question at version 1 and its `examQuestion` item (`itemId = questionId`) with draft versions 1 in both locales. */
  createExamQuestion(admin: AdminIdentity, courseId: string, input: ExamQuestionInput): Promise<Question>;
  /** As createExamQuestion with an `exercise` item in a lesson of the course; topics default to the lesson's (ADR-0049). */
  createExercise(admin: AdminIdentity, courseId: string, input: ExerciseInput): Promise<Question>;
  /**
   * Adds the item type the question lacks, in the course of its item, copying topics and premium, with draft versions at
   * the question's latest version. 409 when it has that type already or no item at all (ADR-0049).
   */
  attachItem(admin: AdminIdentity, questionId: string, target: AttachTarget): Promise<CmsItem>;
}

export type AttachTarget = { itemType: 'examQuestion' } | ({ itemType: 'exercise' } & ExerciseAttachInput);

export interface CallContext {
  correlationId: string;
}

const EDITOR: readonly AdminGroup[] = ['cms-editor'];
const REVIEWER: readonly AdminGroup[] = ['cms-reviewer'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function assertGroup(admin: AdminIdentity, groups: readonly AdminGroup[]): void {
  if (!ULID.test(admin.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, groups)) throw problems.forbidden();
}

const assertEditor = (admin: AdminIdentity) => assertGroup(admin, EDITOR);

function assertId(id: string): void {
  if (!ULID.test(id)) throw problems.notFound();
}

/** The intersection of AssetUploadRequest and the `content-assets` bucket (20261223140000_content_assets_media.sql). */
const ASSET_TYPES: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'video/mp4': 'mp4',
};
const ASSET_MAX_BYTES = 50 * 1024 * 1024;
const UPLOAD_TTL_SEC = 300;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

interface CourseRow {
  id: string;
  title: Bilingual | null;
  description: Bilingual | null;
  premium: boolean;
  chapters: CmsCourse['chapters'];
  lessons: CmsCourse['lessons'];
  topics: CmsCourse['topics'];
  updated_at: Date;
  published: boolean;
}

const COURSE_COLUMNS = `c.id, c.title, c.description, c.premium, c.chapters, c.updated_at,
  (select coalesce(jsonb_agg(jsonb_build_object('lessonId', l.id, 'title', coalesce(l.title, '{"en": "", "sv": ""}')) order by l.position, l.id), '[]')
     from content.items l where l.course_id = c.id and l.item_type = 'lesson') as lessons,
  (select coalesce(jsonb_agg(jsonb_build_object('topicId', t.id, 'title', t.title, 'buildsOn', t.builds_on, 'bookSections', t.book_sections) order by t.id), '[]') from content.topics t where t.course_id = c.id) as topics,
  exists (select 1 from content.items i where i.course_id = c.id and i.unpublished_at is null
          and (i.published_version_en is not null or i.published_version_sv is not null)) as published`;

const toCourse = (r: CourseRow): CmsCourse => ({
  courseId: r.id,
  title: r.title ?? { en: '', sv: '' },
  ...(r.description ? { description: r.description } : {}),
  state: r.published ? 'published' : 'draft',
  premium: r.premium,
  chapters: r.chapters,
  lessons: r.lessons,
  topics: r.topics,
  // To the millisecond: it is compared with expectedUpdatedAt, and two saves can share a second.
  updatedAt: r.updated_at.toISOString(),
});

async function findCourse(tx: Sql, courseId: string): Promise<CourseRow> {
  const { rows } = await tx.query<CourseRow>(`select ${COURSE_COLUMNS} from content.courses c where c.id = $1 and c.archived_at is null`, [courseId]);
  if (!rows[0]) throw problems.notFound();
  return rows[0];
}

/** Every lesson a chapter lists must be a lesson of this course. */
/** Locks the course, so saves of it, its chapters and its lesson order run one at a time, and refuses one made from an older course. */
async function lockCourse(tx: Sql, courseId: string, expectedUpdatedAt?: string): Promise<CmsCourse['chapters']> {
  const { rows } = await tx.query<Pick<CourseRow, 'chapters' | 'updated_at'>>(
    'select chapters, updated_at from content.courses where id = $1 and archived_at is null for update',
    [courseId],
  );
  if (!rows[0]) throw problems.notFound();
  if (expectedUpdatedAt !== undefined && Date.parse(expectedUpdatedAt) !== rows[0].updated_at.getTime()) {
    throw problems.conflict({ detail: 'The course has changed since it was read.' });
  }
  return rows[0].chapters;
}

async function assertChapterLessons(tx: Sql, courseId: string, chapters: CmsCourseInput['chapters']): Promise<void> {
  const ids = [...new Set((chapters ?? []).flatMap((c) => c.lessonIds))];
  if (ids.length === 0) return;
  const { rows } = await tx.query<{ id: string }>(
    `select id from content.items where id = any($1) and course_id = $2 and item_type = 'lesson'`,
    [ids, courseId],
  );
  const known = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw problems.validationFailed(missing.map((id) => ({ path: 'chapters', message: `${id} is not a lesson of this course` })));
  }
}

/** Adaptive and analytics key a student's results by topic ID, so an ID nobody named would leave the dashboard empty. */
async function assertCourseTopics(tx: Sql, courseId: string, topicIds: readonly string[] | undefined, path = 'topicIds'): Promise<void> {
  const ids = [...new Set(topicIds ?? [])];
  if (ids.length === 0) return;
  const { rows } = await tx.query<{ id: string }>('select id from content.topics where course_id = $1 and id = any($2)', [courseId, ids]);
  const known = new Set(rows.map((r) => r.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) throw problems.validationFailed(unknown.map((id) => ({ path, message: `${id} is not a topic of this course` })));
}

/**
 * The shortest cycle that `start` is part of, from `start` back to itself; undefined when there is none. `links` holds the
 * topics that each topic builds on, and can hold other cycles.
 */
export function topicCycle(links: ReadonlyMap<string, readonly string[]>, start: string): string[] | undefined {
  const from = new Map<string, string>();
  const queue = [start];
  for (const id of queue) {
    for (const next of links.get(id) ?? []) {
      if (next === start) {
        const path = [id, start];
        for (let at = id; at !== start; ) path.unshift((at = from.get(at) as string));
        return path;
      }
      if (from.has(next)) continue;
      from.set(next, id);
      queue.push(next);
    }
  }
  return undefined;
}

/** A course can hold a longer cycle than an author can read. */
const NAMES_IN_CYCLE = 10;

/** Refuses links with which `topicId` would build on itself, directly or through others. */
function assertNoCycle(topics: readonly CmsTopic[], topicId: string, path: string): void {
  const cycle = topicCycle(new Map(topics.map((t) => [t.topicId, t.buildsOn ?? []])), topicId);
  if (!cycle) return;
  const names = new Map(topics.map((t) => [t.topicId, `"${t.title.sv} / ${t.title.en}"`]));
  const shown = [...cycle.slice(0, NAMES_IN_CYCLE).map((id) => names.get(id) ?? id), ...(cycle.length > NAMES_IN_CYCLE ? ['...'] : [])];
  throw problems.validationFailed([{ path, message: `A topic cannot build on itself, also not through others: ${shown.join(' builds on ')}` }]);
}

interface ItemRow {
  id: string;
  item_type: CmsItem['itemType'];
  course_id: string | null;
  question_id: string | null;
  lesson_id: string | null;
  position: number;
  topic_ids: string[];
  title: Bilingual | null;
  /** The newest live version of either locale. */
  published_version: number | null;
  unpublished_at: Date | null;
  latest_version: number | null;
  latest_status: string | null;
}

function itemState(r: ItemRow): CmsState {
  if (r.unpublished_at) return 'unpublished';
  if (r.published_version !== null) return 'published';
  return versionState(r.latest_status ?? 'draft');
}

/** `superseded` is internal: a version that was live and no longer is. */
const versionState = (status: string): CmsState => (status === 'superseded' ? 'unpublished' : (status as CmsState));

const toItem = (r: ItemRow): CmsItem => ({
  itemId: r.id,
  itemType: r.item_type,
  ...(r.course_id ? { courseId: r.course_id } : {}),
  ...(r.title ? { title: r.title } : {}),
  state: itemState(r),
  ...(r.latest_version !== null ? { latestVersion: r.latest_version } : {}),
  ...(r.published_version !== null ? { publishedVersion: r.published_version } : {}),
  ...(r.question_id !== null ? { questionId: r.question_id } : {}),
  ...(r.item_type === 'exercise' ? { position: r.position, ...(r.lesson_id !== null ? { lessonId: r.lesson_id } : {}) } : {}),
});

async function findItem(tx: Sql, itemId: string, lock = false): Promise<ItemRow> {
  const { rows } = await tx.query<ItemRow>(
    `select i.id, i.item_type, i.course_id, i.question_id, i.position, i.topic_ids, i.title,
       greatest(i.published_version_en, i.published_version_sv) as published_version, i.unpublished_at, v.version as latest_version,
       v.status as latest_status, v.body ->> 'lessonId' as lesson_id
     from content.items i
     left join lateral (select version, status, body from content.item_versions where item_id = i.id order by version desc limit 1) v on true
     where i.id = $1${lock ? ' for update of i' : ''}`,
    [itemId],
  );
  if (!rows[0]) throw problems.notFound();
  return rows[0];
}

interface VersionRow {
  item_id: string;
  version: number;
  locale: CmsVersion['locale'];
  status: string;
  body: { markdown?: string; widgets?: CmsVersion['widgets']; tutorMode?: CmsVersion['tutorMode']; changeNote?: string };
  author_id: string;
  created_at: Date;
}

const VERSION_COLUMNS = 'item_id, version, locale, status, body, author_id, created_at';

const toVersion = (r: VersionRow): CmsVersion => ({
  itemId: r.item_id,
  version: r.version,
  locale: r.locale,
  state: versionState(r.status),
  body: r.body.markdown ?? '',
  ...(r.body.widgets ? { widgets: r.body.widgets } : {}),
  ...(r.body.tutorMode ? { tutorMode: r.body.tutorMode } : {}),
  ...(r.body.changeNote ? { changeNote: r.body.changeNote } : {}),
  authorId: r.author_id,
  createdAt: iso(r.created_at),
});

/**
 * Locks every locale row of the version. An exam question writes both locales at one number (ADR-0045), so the workflow
 * moves them together; a lesson version has one row.
 */
async function lockVersion(tx: Sql, itemId: string, version: number, expected: string): Promise<VersionRow[]> {
  if (!Number.isInteger(version) || version < 1) throw problems.notFound();
  const { rows } = await tx.query<VersionRow>(
    `select ${VERSION_COLUMNS} from content.item_versions where item_id = $1 and version = $2 order by locale for update`,
    [itemId, version],
  );
  if (rows.length === 0) throw problems.notFound();
  const other = rows.find((r) => r.status !== expected);
  if (other) throw problems.conflict({ detail: `The version is ${versionState(other.status)}, not ${expected}.` });
  return rows;
}

async function setStatus(tx: Sql, itemId: string, version: number, status: string, reviewerId: string | null, selfApproved = false): Promise<CmsVersion> {
  const { rows } = await tx.query<VersionRow>(
    `update content.item_versions set status = $3, reviewer_id = $4, reviewed_at = case when $4::text is null then null else now() end, self_approved = $5
     where item_id = $1 and version = $2 returning ${VERSION_COLUMNS}`,
    [itemId, version, status, reviewerId, selfApproved],
  );
  return toVersion(rows[0] as VersionRow);
}

interface PublishJobRow {
  version: number;
  status: NonNullable<CmsItem['publishJob']>['status'];
  error_code: string | null;
}

/** A retried job keeps its last error code while it is still queued, so the code counts only once the job has failed. */
const toPublishJob = (r: PublishJobRow): NonNullable<CmsItem['publishJob']> => ({
  version: r.version,
  status: r.status,
  ...(r.status === 'failed' && r.error_code !== null ? { error: r.error_code } : {}),
});

interface ReviewRow {
  id: string;
  item_type: CmsItem['itemType'];
  question_id: string | null;
  title: Bilingual | null;
  /** The start of each locale's text: the question itself for an exercise or exam question. */
  text: Partial<Bilingual>;
  version: number;
  status: string;
  author_id: string;
  locales: CmsVersion['locale'][];
  type_rank: number;
  lesson_position: number;
  position: number;
  job_status: PublishJobRow['status'] | null;
  error_code: string | null;
}

function toReviewEntry(r: ReviewRow): CmsReviewEntry {
  const { en, sv } = r.text;
  const title = r.title ?? (GRADED_ITEM_TYPES.includes(r.item_type) && typeof en === 'string' && typeof sv === 'string' ? { en, sv } : undefined);
  return {
    itemId: r.id,
    itemType: r.item_type,
    version: r.version,
    locales: r.locales,
    state: versionState(r.status),
    authorId: r.author_id,
    ...(title === undefined ? {} : { title }),
    ...(GRADED_ITEM_TYPES.includes(r.item_type) ? { questionId: r.question_id ?? r.id } : {}),
    ...(r.job_status === null ? {} : { publishJob: toPublishJob({ version: r.version, status: r.job_status, error_code: r.error_code }) }),
  };
}

/** One publish or unpublish at a time per item; the publisher owns the job's later states. */
async function queueJob(
  tx: Sql,
  itemId: string,
  version: number,
  action: 'publish' | 'unpublish',
  requestedBy: string,
  correlationId: string,
): Promise<string> {
  const active = await tx.query(`select 1 from content.publish_jobs where item_id = $1 and status in ('queued', 'running') limit 1`, [itemId]);
  if (active.rows.length > 0) throw problems.conflict({ detail: 'A publish job is already queued or running for this item.' });
  const jobId = ulid();
  await tx.query(
    `insert into content.publish_jobs (id, item_id, version, action, requested_by, correlation_id) values ($1, $2, $3, $4, $5, $6)`,
    [jobId, itemId, version, action, requestedBy, correlationId],
  );
  await tx.query(`select pgmq.send('content_publish', $1::jsonb)`, [JSON.stringify({ jobId })]);
  return jobId;
}

interface QuestionRow {
  question_id: string;
  version: number;
  type: Question['type'];
  stem: Question['stem'];
  answer_key: unknown;
  tolerance: string | null;
  units: string | null;
  symbolic_form: string | null;
  rubric: NonNullable<Question['rubric']> | null;
  solution: NonNullable<Question['solution']> | null;
  options: string[] | null;
  variables: NonNullable<Question['variables']> | null;
  hints: NonNullable<Question['hints']> | null;
  answer_rule: NonNullable<Question['answerRule']> | null;
  typical_errors: NonNullable<Question['typicalErrors']> | null;
  difficulty: NonNullable<Question['difficulty']> | null;
  created_at: Date;
  items?: Question['items'];
  course_id?: string | null;
  topic_ids?: string[] | null;
}

const QUESTION_COLUMNS = 'question_id, version, type, stem, answer_key, solution, tolerance, units, symbolic_form, rubric, options, variables, hints, answer_rule, typical_errors, difficulty, created_at';

const toQuestion = (r: QuestionRow): Question => ({
  questionId: r.question_id,
  version: r.version,
  type: r.type,
  stem: r.stem,
  answerKey: r.answer_key,
  ...(r.solution !== null ? { solution: r.solution } : {}),
  ...(r.tolerance !== null ? { tolerance: Number(r.tolerance) } : {}),
  ...(r.units !== null ? { units: r.units } : {}),
  ...(r.symbolic_form !== null ? { symbolicForm: r.symbolic_form } : {}),
  ...(r.rubric !== null ? { rubric: r.rubric } : {}),
  ...(r.options !== null ? { options: r.options } : {}),
  ...(r.variables !== null ? { variables: r.variables } : {}),
  ...(r.hints !== null ? { hints: r.hints } : {}),
  ...(r.answer_rule !== null ? { answerRule: r.answer_rule } : {}),
  ...(r.typical_errors !== null ? { typicalErrors: r.typical_errors } : {}),
  ...(r.difficulty !== null ? { difficulty: r.difficulty } : {}),
  updatedAt: iso(r.created_at),
  ...(r.items !== undefined ? { items: r.items } : {}),
  ...(r.course_id ? { courseId: r.course_id } : {}),
  ...(r.topic_ids ? { topicIds: r.topic_ids } : {}),
});

/**
 * The answer key must fit the question type (QuestionWrite.answerKey); an AI-graded question needs its rubric. An mc
 * question needs distinct options, and its key is exactly one of them (a student picks one): an option is also its option ID.
 * With a tolerance (also 0) or units, the grader reads a symbolic question as a number and refuses every variable.
 * With random numbers a numeric key is an expression, and the publish check runs here, so the author sees each field.
 */
function assertQuestion(input: QuestionContent): void {
  // First: an emptied field often leaves a key such as a*b too, and this says why.
  const unfilled = unfilledPlaceholders(input);
  if (unfilled.length > 0) throw problems.validationFailed(unfilled);
  // Content shows a hint before exams draws the numbers, and typical errors do not work with random numbers.
  const undrawn = [
    ...(input.hints ?? []).map((text, i) => ({ text, path: `hints.${i}`, message: 'A hint cannot hold {{...}}' })),
    ...(input.typicalErrors ?? []).map(({ feedback }, i) => ({ text: feedback, path: `typicalErrors.${i}.feedback`, message: 'The text of a typical error cannot hold {{...}}' })),
  ];
  const drawn = undrawn.flatMap(({ text, path, message }) => (['en', 'sv'] as const).flatMap((l) => (text[l].includes('{{') ? [{ path: `${path}.${l}`, message }] : [])));
  if (drawn.length > 0) throw problems.validationFailed(drawn);
  const key = input.answerKey;
  const options = input.options;
  if (input.type !== 'mc' && options !== undefined) throw problems.validationFailed([{ path: 'options', message: 'Only for an mc question' }]);
  if (input.type === 'mc' && (options === undefined || new Set(options).size !== options.length)) {
    throw problems.validationFailed([{ path: 'options', message: 'An mc question needs distinct options' }]);
  }
  const numericOnly = (['tolerance', 'units'] as const).filter((path) => input.type === 'symbolic' && input[path] !== undefined);
  if (numericOnly.length > 0) throw problems.validationFailed(numericOnly.map((path) => ({ path, message: 'Not for a symbolic question' })));
  const fits: Record<Question['type'], boolean> = {
    mc: Array.isArray(key) && key.length === 1 && options?.includes(key[0] as string) === true,
    tf: typeof key === 'boolean',
    numeric: (typeof key === 'number' && Number.isFinite(key)) || (typeof key === 'string' && input.variables !== undefined),
    symbolic: typeof key === 'string' && key.length > 0 && key.length <= 500,
    aiGraded: (input.rubric?.length ?? 0) > 0,
  };
  if (!fits[input.type]) throw problems.validationFailed([{ path: 'answerKey', message: `Does not fit a ${input.type} question` }]);
  // Before the search for unsafe markup, which has no limit on the length of a text.
  const broken = input.variables === undefined ? [] : variableErrors(input.variables, toVariableQuestion(input));
  if (broken.length > 0) throw problems.validationFailed(broken);
  const faulty = answerRuleErrors({ ...toVariableQuestion(input), options: input.options, variables: input.variables, answer_rule: input.answerRule, typical_errors: input.typicalErrors });
  if (faulty.length > 0) throw problems.validationFailed(faulty.map(({ path, message }) => ({ path, message })));
  assertSafeContent({ stem: input.stem, solution: input.solution, rubric: input.rubric, options: input.options, hints: input.hints, typicalErrors: input.typicalErrors });
}

/**
 * The first `{{name}}` in each text of a numeric or symbolic question without random numbers. KaTeX shows it as a plain
 * "a", so the author would not see that no number comes. `placeholder` lets the console say it in its own language.
 */
export function unfilledPlaceholders(q: Pick<QuestionContent, 'type' | 'stem' | 'solution' | 'variables'>): (ValidationIssue & { placeholder: string })[] {
  if (q.variables !== undefined || (q.type !== 'numeric' && q.type !== 'symbolic')) return [];
  return (['stem', 'solution'] as const).flatMap((part) =>
    (['en', 'sv'] as const).flatMap((locale) => {
      const placeholder = /\{\{\s*[A-Za-z]{1,20}\s*\}\}/.exec(q[part]?.[locale] ?? '')?.[0];
      if (placeholder === undefined) return [];
      return [{ path: `${part}.${locale}`, message: `${placeholder} needs random numbers (variables); add them, or write ${placeholder.slice(1, -1)}`, placeholder }];
    }),
  );
}

/** What a student sees and is graded on; the item fields and the version are left out. */
type QuestionContent = Pick<QuestionInput, 'type' | 'stem' | 'answerKey' | 'solution' | 'variables' | 'tolerance' | 'units' | 'symbolicForm' | 'options' | 'hints' | 'answerRule' | 'typicalErrors'> & { rubric?: readonly object[] };

const toVariableQuestion = (q: QuestionContent): VariableQuestion => ({
  type: q.type,
  stem: q.stem,
  answer_key: q.answerKey,
  symbolic_form: q.symbolicForm ?? null,
  solution: q.solution ?? null,
  tolerance: q.tolerance === undefined ? null : String(q.tolerance),
  units: q.units ?? null,
  options: q.options,
  rubric: q.rubric,
});

/** One draw of a question with random numbers, as a student gets it; the answer is what the grader compares with. */
export interface QuestionExample {
  stem: Bilingual;
  answer: Bilingual;
  solution?: Bilingual;
}

const MAX_EXAMPLES = 3;
/** With few possible draws, enough to find each of them: one of three is missed less than once in ten million times. */
const MAX_DRAWS = 45;

/** Up to three draws that look different. Throws the 400 of a save when the question is refused. */
export function questionExamples(input: QuestionContent, random: () => number = Math.random): QuestionExample[] {
  assertQuestion(input);
  if (input.variables === undefined) return [];
  const q = toVariableQuestion(input);
  const examples = new Map<string, QuestionExample>();
  for (let i = 0; i < MAX_DRAWS && examples.size < MAX_EXAMPLES; i++) {
    const { stem, answer_key, symbolic_form, solution } = fillQuestion(q, drawValues(input.variables, random));
    const key = String(q.type === 'symbolic' ? (symbolic_form ?? answer_key) : answer_key);
    const units = q.units === null ? '' : ` ${q.units}`;
    const answer = { en: key + units, sv: (q.type === 'numeric' ? key.replace('.', ',') : key) + units };
    const example = { stem, answer, ...(solution === null ? {} : { solution }) };
    examples.set(JSON.stringify(example), example);
  }
  return [...examples.values()];
}

/** An exam question saved by the release before ADR-0049 has no question_id; its ID is the question's. */
const ITEM_OF_QUESTION = 'coalesce(i.question_id, i.id)';
const NEWEST_VERSION = '(select version, body from content.item_versions where item_id = i.id order by version desc limit 1)';
/** The topics of the newest version `v`. The item `i` has those of the live one, and a version saved before LRN-18 has none of its own. */
const NEWEST_TOPICS = `case when v.body ? 'topicIds' then array(select jsonb_array_elements_text(v.body -> 'topicIds')) else i.topic_ids end`;
/** `Question.items`, `courseId` and `topicIds` of the question `q`; its items share a course and their newest topics. */
const QUESTION_ITEMS = `(select coalesce(jsonb_agg(jsonb_build_object('itemId', i.id, 'itemType', i.item_type) order by i.item_type), '[]')
             from content.items i where ${ITEM_OF_QUESTION} = q.question_id) as items,
  (select i.course_id from content.items i where ${ITEM_OF_QUESTION} = q.question_id order by i.item_type limit 1) as course_id,
  (select ${NEWEST_TOPICS} from content.items i left join lateral ${NEWEST_VERSION} v on true
    where ${ITEM_OF_QUESTION} = q.question_id order by i.item_type limit 1) as topic_ids`;
const ITEM_FIELDS = ['topicIds', 'premium', 'lessonId', 'position'] as const;

/** ADR-0045, ADR-0049: item fields belong to an item, so a question without that item refuses them. */
function assertNoItemFields(input: QuestionInput, fields: readonly (typeof ITEM_FIELDS)[number][]): void {
  const itemOnly = fields.filter((k) => input[k] !== undefined);
  if (itemOnly.length > 0) throw problems.validationFailed(itemOnly.map((path) => ({ path, message: 'Only for a question with an item of this kind' })));
}

/**
 * Draft item versions N in both locales; the body is the stem, so the item preview shows the question. A question's
 * version also carries its topics, which wait for this version's publish. An exercise version carries its type, stem and
 * lesson too, for the student list (content-repo.ts), and a position that waits likewise. With random numbers it says so
 * instead of the stem: students get that from exams, with their numbers (LRN-04d).
 */
async function insertItemVersions(
  tx: Sql,
  itemId: string,
  version: number,
  stem: QuestionInput['stem'],
  authorId: string,
  question?: { topicIds: readonly string[] } & ({ lessonId?: never } | { type: Question['type']; lessonId: string; position?: number; options?: string[]; randomNumbers?: true; hints?: Bilingual[]; grid?: { rows: number; cols: number } }),
): Promise<void> {
  await tx.query(
    `insert into content.item_versions (item_id, version, locale, status, body, author_id)
     select $1, $2, l.locale, 'draft',
       jsonb_build_object('markdown', $3::jsonb ->> l.locale) || coalesce($5::jsonb, '{}')
         || case when $5::jsonb ? 'lessonId' then jsonb_build_object('stem', case when $5::jsonb ? 'randomNumbers' then '' else $3::jsonb ->> l.locale end) else '{}' end
         || case when $5::jsonb ? 'hints' then jsonb_build_object('hints', jsonb_path_query_array($5::jsonb, ('$.hints[*].' || l.locale)::jsonpath)) else '{}' end, $4
     from unnest(array['en', 'sv']) as l(locale)`,
    [itemId, version, JSON.stringify(stem), authorId, question ? JSON.stringify(question) : null],
  );
}

interface NewItem {
  id: string;
  courseId: string;
  itemType: 'exercise' | 'examQuestion';
  questionId: string;
  premium: boolean;
  topicIds: readonly string[];
  lessonId?: string;
  position?: number;
}

/** The student exercise list reads an mc exercise's options from its item version (content-repo.ts). */
const mcOptions = (options: string[] | undefined) => (options ? { options } : {});
const randomMark = (variables: unknown) => (variables ? { randomNumbers: true as const } : {});
const withHints = (hints: Bilingual[] | null | undefined) => (hints ? { hints } : {});
/** All that a student may know of the rule: an item version is public. */
const withGrid = (rule: Question['answerRule'] | null, key: unknown) => {
  const grid = gridOf(rule as AnswerRule | null | undefined, key);
  return grid ? { grid } : {};
};

/** An exercise without a position goes after the last exercise of its lesson (ADR-0049). */
async function insertItem(tx: Sql, i: NewItem, createdBy: string): Promise<void> {
  await tx.query(
    `insert into content.items (id, course_id, item_type, question_id, premium, topic_ids, created_by, position)
     values ($1, $2, $3, $4, $5, $6, $7, coalesce($8, (select coalesce(max(x.position) + 1, 0) from content.items x
       where x.course_id = $2 and x.item_type = 'exercise'
         and exists (select 1 from content.item_versions v where v.item_id = x.id and v.body ->> 'lessonId' = $9))))`,
    [i.id, i.courseId, i.itemType, i.questionId, i.premium, i.topicIds, createdBy, i.position ?? null, i.lessonId ?? null],
  );
}

/** ADR-0049: an exercise belongs to a lesson item of its own course. Returns the lesson's topics. */
async function lessonTopics(tx: Sql, courseId: string, lessonId: string): Promise<string[]> {
  const { rows } = await tx.query<{ topic_ids: string[] }>(
    `select topic_ids from content.items where id = $1 and course_id = $2 and item_type = 'lesson'`,
    [lessonId, courseId],
  );
  if (!rows[0]) throw problems.validationFailed([{ path: 'lessonId', message: 'Not a lesson of this course' }]);
  return rows[0].topic_ids;
}

/** The latest version, under a per-question lock so two saves cannot both write the same next version. */
async function lockQuestion(tx: Sql, questionId: string) {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended('content-question:' || $1, 0))`, [questionId]);
  const { rows } = await tx.query<Pick<QuestionRow, 'version' | 'type' | 'stem' | 'answer_key' | 'options' | 'variables' | 'hints' | 'answer_rule' | 'difficulty'>>(
    'select version, type, stem, answer_key, options, variables, hints, answer_rule, difficulty from content.questions where question_id = $1 order by version desc limit 1',
    [questionId],
  );
  if (!rows[0]) throw problems.notFound();
  return rows[0];
}

interface QuestionItemRow {
  id: string;
  item_type: 'exercise' | 'examQuestion';
  course_id: string;
  premium: boolean;
  topic_ids: string[];
  latest: number | null;
  lesson_id: string | null;
}

/** The items a question backs (at most one per type), locked, with their latest version, its topics and its lesson. */
async function questionItems(tx: Sql, questionId: string): Promise<QuestionItemRow[]> {
  const { rows } = await tx.query<QuestionItemRow>(
    `select i.id, i.item_type, i.course_id, i.premium, ${NEWEST_TOPICS} as topic_ids, v.version as latest, v.body ->> 'lessonId' as lesson_id
       from content.items i
       left join lateral ${NEWEST_VERSION} v on true
      where ${ITEM_OF_QUESTION} = $1 order by i.item_type for update of i`,
    [questionId],
  );
  return rows;
}

async function insertQuestion(tx: Sql, questionId: string, version: number, input: QuestionInput, authorId: string): Promise<Question> {
  const { rows } = await tx.query<QuestionRow>(
    `insert into content.questions (question_id, version, type, stem, answer_key, tolerance, units, symbolic_form, rubric, author_id, solution, options, variables, hints, difficulty, answer_rule, typical_errors)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning ${QUESTION_COLUMNS}`,
    [
      questionId,
      version,
      input.type,
      input.stem,
      JSON.stringify(input.answerKey ?? null),
      input.tolerance ?? null,
      input.units ?? null,
      input.symbolicForm ?? null,
      input.rubric ? JSON.stringify(input.rubric) : null,
      authorId,
      input.solution ?? null,
      input.options ? JSON.stringify(input.options) : null,
      input.variables ? JSON.stringify(input.variables) : null,
      input.hints ? JSON.stringify(input.hints) : null,
      input.difficulty ?? null,
      input.answerRule ? JSON.stringify(input.answerRule) : null,
      input.typicalErrors ? JSON.stringify(input.typicalErrors) : null,
    ],
  );
  return toQuestion(rows[0] as QuestionRow);
}

/**
 * ADR-0047: the item's question (same ID, same version) needs its answer key and a solution in both locales. A symbolic one saved
 * before `assertQuestion` refused a tolerance and units may still have them.
 */
async function assertQuestionComplete(tx: Sql, questionId: string, version: number): Promise<void> {
  const { rows } = await tx.query<QuestionPackRow>(
    `select ${QUESTION_PACK_COLUMNS} from content.questions where question_id = $1 and version = $2`,
    [questionId, version],
  );
  const q = rows[0];
  const missing = missingForPublish(q);
  if (q?.type === 'symbolic' && (q.tolerance !== null || q.units)) missing.push('emptyToleranceAndUnits');
  if (missing.length > 0) throw problems.conflict({ detail: `The question lacks: ${missing.join(', ')}.`, extra: { missing } });
}

interface TemplateRow {
  template_id: string;
  version: number;
  course_id: string;
  title: Bilingual;
  duration_sec: number;
  question_count: number;
  selection: NonNullable<CmsExamTemplate['selection']>;
  pass_ratio: string;
  premium: boolean;
  created_at: Date;
}

const TEMPLATE_COLUMNS = `t.template_id, t.version, t.course_id, t.title, t.duration_sec, t.question_count, t.selection, t.pass_ratio,
  i.premium, t.created_at`;
const TEMPLATES = 'content.exam_templates t join content.items i on i.id = t.template_id';

const toTemplate = (r: TemplateRow): CmsExamTemplate => ({
  templateId: r.template_id,
  version: r.version,
  courseId: r.course_id,
  title: r.title,
  durationSec: r.duration_sec,
  questionCount: r.question_count,
  selection: r.selection,
  passRatio: Number(r.pass_ratio),
  premium: r.premium,
  updatedAt: iso(r.created_at),
});

/**
 * Version N of the template and draft item versions N in both locales, whose body is the title so the item preview
 * shows it (ADR-0045). The item keeps the latest title for the CMS item view.
 */
async function insertTemplate(tx: Sql, templateId: string, version: number, courseId: string, input: CmsExamTemplateInput, authorId: string) {
  await insertItemVersions(tx, templateId, version, input.title, authorId);
  await tx.query(
    `insert into content.exam_templates (template_id, version, course_id, title, duration_sec, question_count, selection, pass_ratio, author_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [templateId, version, courseId, input.title, input.durationSec, input.questionCount, JSON.stringify(input.selection ?? {}), input.passRatio, authorId],
  );
  const { rows } = await tx.query<TemplateRow>(`select ${TEMPLATE_COLUMNS} from ${TEMPLATES} where t.template_id = $1 and t.version = $2`, [templateId, version]);
  return toTemplate(rows[0] as TemplateRow);
}

async function assertTemplateComplete(tx: Sql, templateId: string, version: number): Promise<void> {
  const { rows } = await tx.query<{ title: Bilingual }>('select title from content.exam_templates where template_id = $1 and version = $2', [templateId, version]);
  const missing = missingTemplateForPublish(rows[0]);
  if (missing.length > 0) throw problems.conflict({ detail: `The exam template lacks: ${missing.join(', ')}.`, extra: { missing } });
}

// The create operations inside a caller's transaction: each route runs one, an import many. Roles are checked by the port.

async function addLesson(tx: Sql, admin: AdminIdentity, courseId: string, input: CmsLessonInput): Promise<CmsItem> {
  const chapters = await lockCourse(tx, courseId, input.expectedUpdatedAt);
  const chapter = input.chapterIndex === undefined ? undefined : chapters[input.chapterIndex];
  if (input.chapterIndex !== undefined && chapter === undefined) {
    throw problems.validationFailed([{ path: 'chapterIndex', message: 'No chapter at this index' }]);
  }
  const id = ulid();
  await tx.query(
    `insert into content.items (id, course_id, item_type, position, premium, title, created_by)
     select $1, $2, 'lesson', coalesce(max(position) + 1, 0), $3, $4, $5
     from content.items where course_id = $2 and item_type = 'lesson'`,
    [id, courseId, input.premium ?? false, input.title, admin.adminId],
  );
  if (chapter) {
    chapter.lessonIds.push(id);
    await tx.query('update content.courses set chapters = $2 where id = $1', [courseId, JSON.stringify(chapters)]);
  }
  return toItem(await findItem(tx, id));
}

type BookSections = NonNullable<CmsTopic['bookSections']>;
const eachOnce = (sections: BookSections): BookSections => [...new Map(sections.map((s) => [`${s.bookId}/${s.sectionId}`, s])).values()];

async function addTopic(tx: Sql, admin: AdminIdentity, courseId: string, input: CmsTopicInput): Promise<CmsTopic> {
  assertSafeContent({ title: input.title });
  await findCourse(tx, courseId);
  // No topic builds on a new one yet, so it cannot close a cycle.
  await assertCourseTopics(tx, courseId, input.buildsOn, 'buildsOn');
  const topicId = ulid();
  const buildsOn = [...new Set(input.buildsOn)];
  const bookSections = eachOnce(input.bookSections ?? []);
  // No item has the new topic yet, so the catalogue does not list it.
  await tx.query('insert into content.topics (id, course_id, title, created_by, builds_on, book_sections) values ($1, $2, $3, $4, $5, $6)', [
    topicId, courseId, input.title, admin.adminId, buildsOn, JSON.stringify(bookSections),
  ]);
  return { topicId, title: input.title, buildsOn, bookSections };
}

async function addVersion(tx: Sql, admin: AdminIdentity, itemId: string, input: CmsVersionInput): Promise<CmsVersion> {
  assertSafeContent({ body: input.body, changeNote: input.changeNote, widgets: input.widgets });
  const item = await findItem(tx, itemId, true);
  // Its versions are written with the question's or template's, so the two never drift (ADR-0045, ADR-0049).
  if (GRADED_ITEM_TYPES.includes(item.item_type) || item.item_type === 'examTemplate') {
    throw problems.conflict({ detail: 'Edit an exercise or exam question through the question bank, an exam template through its own route.' });
  }
  const version = (item.latest_version ?? 0) + 1;
  // The published catalogue reads the lesson title from the version body (content/domain/catalog.ts).
  const body = {
    markdown: input.body,
    ...(input.widgets ? { widgets: input.widgets } : {}),
    ...(input.tutorMode ? { tutorMode: input.tutorMode } : {}),
    changeNote: input.changeNote,
    ...(item.title ? { title: item.title[input.locale] } : {}),
  };
  if (item.item_type === 'lesson') {
    const tooLongBy = lessonOverflow({
      itemId, itemType: 'lesson', courseId: item.course_id ?? '', premium: false, topicIds: item.topic_ids, version, bodies: { [input.locale]: body },
    });
    if (tooLongBy > 0) {
      throw problems.validationFailed([{ path: 'body', message: `The lesson is ${tooLongBy} characters too long to publish` }], { extra: { tooLongBy } });
    }
  }
  const { rows } = await tx.query<VersionRow>(
    `insert into content.item_versions (item_id, version, locale, status, body, author_id)
     values ($1, $2, $3, 'draft', $4, $5) returning ${VERSION_COLUMNS}`,
    [itemId, version, input.locale, JSON.stringify(body), admin.adminId],
  );
  return toVersion(rows[0] as VersionRow);
}

async function addExamTemplate(tx: Sql, admin: AdminIdentity, courseId: string, input: CmsExamTemplateInput): Promise<CmsExamTemplate> {
  assertSafeContent({ title: input.title });
  await findCourse(tx, courseId);
  await assertCourseTopics(tx, courseId, input.selection?.topicIds, 'selection.topicIds');
  const id = ulid();
  await tx.query(
    `insert into content.items (id, course_id, item_type, premium, title, created_by) values ($1, $2, 'examTemplate', $3, $4, $5)`,
    [id, courseId, input.premium ?? false, input.title, admin.adminId],
  );
  return insertTemplate(tx, id, 1, courseId, input, admin.adminId);
}

/** The caller has run `assertQuestion`, which can take seconds, before it opened the transaction. */
async function addExamQuestion(tx: Sql, admin: AdminIdentity, courseId: string, input: ExamQuestionInput): Promise<Question> {
  await findCourse(tx, courseId);
  await assertCourseTopics(tx, courseId, input.topicIds);
  const questionId = ulid();
  const item = { id: questionId, courseId, itemType: 'examQuestion', questionId, premium: input.premium ?? false, topicIds: input.topicIds } as const;
  await insertItem(tx, item, admin.adminId);
  await insertItemVersions(tx, questionId, 1, input.stem, admin.adminId, { topicIds: input.topicIds });
  return insertQuestion(tx, questionId, 1, input, admin.adminId);
}

/** As `addExamQuestion`. */
async function addExercise(tx: Sql, admin: AdminIdentity, courseId: string, input: ExerciseInput): Promise<Question> {
  await findCourse(tx, courseId);
  const fromLesson = await lessonTopics(tx, courseId, input.lessonId);
  const topicIds = input.topicIds ?? fromLesson;
  if (topicIds.length === 0) throw problems.validationFailed([{ path: 'topicIds', message: 'Required: the lesson has no topics' }]);
  await assertCourseTopics(tx, courseId, topicIds);
  const questionId = ulid();
  const { lessonId, position } = input;
  await insertItem(
    tx,
    { id: questionId, courseId, itemType: 'exercise', questionId, premium: input.premium ?? false, topicIds, lessonId, ...(position === undefined ? {} : { position }) },
    admin.adminId,
  );
  await insertItemVersions(tx, questionId, 1, input.stem, admin.adminId, { topicIds, type: input.type, lessonId, ...mcOptions(input.options), ...randomMark(input.variables), ...withHints(input.hints), ...withGrid(input.answerRule, input.answerKey) });
  return insertQuestion(tx, questionId, 1, input, admin.adminId);
}

const isSame = (a: Bilingual, b: Bilingual) => a.en.trim() === b.en.trim() && a.sv.trim() === b.sv.trim();
/** Also when the languages are swapped. */
const sharesName = (a: Bilingual, b: Bilingual) => [a.en, a.sv].some((x) => [b.en, b.sv].some((y) => x.trim() === y.trim()));

/** The index of the chapter or topic with both names, or -1 when neither name is taken. */
function findByNames(known: readonly Bilingual[], wanted: Bilingual, path: string): number {
  const exact = known.findIndex((k) => isSame(k, wanted));
  if (exact !== -1) return exact;
  const half = known.find((k) => sharesName(k, wanted));
  if (half) throw problems.validationFailed([{ path, message: `"${wanted.sv} / ${wanted.en}" shares a name with "${half.sv} / ${half.en}", but not both names in the same languages` }]);
  return -1;
}

/** Refuses a file whose lesson, exam template or questions the course, or the file itself, already has in either language. */
async function assertNotImported(tx: Sql, courseId: string, file: CmsImport): Promise<void> {
  const { rows: titles } = await tx.query<{ item_type: string; title: Bilingual }>(
    `select item_type, title from content.items where course_id = $1 and item_type in ('lesson', 'examTemplate') and title is not null`,
    [courseId],
  );
  const { rows: questions } = await tx.query<{ stem: Bilingual }>(
    `select distinct on (q.question_id) q.stem from content.items i join content.questions q on q.question_id = ${ITEM_OF_QUESTION}
      where i.course_id = $1 and i.item_type in ('exercise', 'examQuestion') order by q.question_id, q.version desc`,
    [courseId],
  );
  const existing: { path: string; name: string }[] = [];
  const check = (known: Bilingual[], wanted: Bilingual, path: string) => {
    if (known.some((k) => sharesName(k, wanted))) existing.push({ path, name: `${wanted.sv} / ${wanted.en}` });
    known.push(wanted);
  };
  const titlesOf = (type: string) => titles.filter((t) => t.item_type === type).map((t) => t.title);
  if (file.lesson) check(titlesOf('lesson'), file.lesson.title, 'lesson.title');
  if (file.examTemplate) check(titlesOf('examTemplate'), file.examTemplate.title, 'examTemplate.title');
  const stems = questions.map((q) => q.stem);
  for (const kind of ['exercises', 'examQuestions'] as const) file[kind]?.forEach((q, i) => check(stems, q.stem, `${kind}.${i}.stem`));
  if (existing.length > 0) throw problems.conflict({ detail: `The course already has: ${existing.map((e) => e.name).join('; ')}`, extra: { existing } });
}

/** Names the part of the file in front of the paths a create operation refuses. */
async function inPart<T>(part: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const errors = error instanceof ProblemError && error.code === 'VALIDATION_FAILED' ? (error.extra?.['errors'] as ValidationIssue[] | undefined) : undefined;
    if (errors === undefined) throw error;
    throw problems.validationFailed(errors.map((e) => ({ ...e, path: `${part}.${e.path}` })), { extra: (error as ProblemError).extra ?? {} });
  }
}

/** `isOnlyActiveAdmin` is the admin module's answer (ADR-0054); without it nobody approves their own version. */
export function createContentAdmin(
  db: ModuleDb,
  isOnlyActiveAdmin: (adminId: string) => Promise<boolean> = async () => false,
  signUpload: SignAssetUpload = s3AssetUploadSigner(),
  now = () => new Date(),
): ContentAdminPort {
  const system = <T>(fn: (tx: Sql) => Promise<T>) => db.run({ kind: 'system' }, fn);

  const readVersion = async (admin: AdminIdentity, itemId: string, version: number): Promise<VersionRow & { item_type: CmsItem['itemType'] }> => {
    assertEditor(admin);
    assertId(itemId);
    if (!Number.isInteger(version) || version < 1) throw problems.notFound();
    const { rows } = await system((tx) =>
      // An exam question version has a row per locale; read the same one every time.
      tx.query<VersionRow & { item_type: CmsItem['itemType'] }>(`select ${VERSION_COLUMNS}, (select i.item_type from content.items i where i.id = item_id) as item_type from content.item_versions where item_id = $1 and version = $2 order by locale limit 1`, [itemId, version]),
    );
    if (!rows[0]) throw problems.notFound();
    return rows[0];
  };

  return {
    async listCourses(admin, page) {
      assertEditor(admin);
      const { rows } = await system((tx) =>
        tx.query<CourseRow>(
          `select ${COURSE_COLUMNS} from content.courses c where c.archived_at is null and ($1::text is null or c.id < $1)
           order by c.id desc limit $2`,
          [typeof page.cursor?.['id'] === 'string' ? page.cursor['id'] : null, page.limit + 1],
        ),
      );
      return buildPage(rows.map(toCourse), page.limit, (c) => ({ id: c.courseId }));
    },

    async createCourse(admin, input) {
      assertEditor(admin);
      const id = ulid();
      return system(async (tx) => {
        await assertChapterLessons(tx, id, input.chapters);
        await tx.query(
          `insert into content.courses (id, slug, title, description, premium, chapters, created_by)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, id.toLowerCase(), input.title, input.description ?? null, input.premium ?? false, JSON.stringify(input.chapters ?? []), admin.adminId],
        );
        return toCourse(await findCourse(tx, id));
      });
    },

    async getCourse(admin, courseId) {
      assertEditor(admin);
      assertId(courseId);
      return toCourse(await system((tx) => findCourse(tx, courseId)));
    },

    async updateCourse(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system(async (tx) => {
        await lockCourse(tx, courseId, input.expectedUpdatedAt);
        await assertChapterLessons(tx, courseId, input.chapters);
        await tx.query(
          'update content.courses set title = $2, description = $3, premium = $4, chapters = $5 where id = $1',
          [courseId, input.title, input.description ?? null, input.premium ?? false, JSON.stringify(input.chapters ?? [])],
        );
        return toCourse(await findCourse(tx, courseId));
      });
    },

    async importFile(admin, courseId, file) {
      assertEditor(admin);
      assertId(courseId);
      // Before the course is locked: ten questions with random numbers can take longer than another save waits.
      for (const kind of ['exercises', 'examQuestions'] as const) {
        for (const [i, question] of (file[kind] ?? []).entries()) {
          await inPart(`${kind}.${i}`, async () => assertQuestion(question));
        }
      }
      return system(async (tx) => {
        // Two imports into one course run one after the other, so the second sees the names and questions of the first.
        const chapters = await lockCourse(tx, courseId);
        await assertNotImported(tx, courseId, file);
        const { topics } = await findCourse(tx, courseId);
        const newTopics: CmsTopic[] = [];
        const topicOf = async (title: Bilingual, at: string, part = at): Promise<CmsTopic> => {
          const found = topics[findByNames(topics.map((t) => t.title), title, at)];
          if (found) return found;
          const topic = await inPart(part, () => addTopic(tx, admin, courseId, { title }));
          topics.push(topic);
          newTopics.push(topic);
          return topic;
        };
        const topicIds = async (wanted: readonly Bilingual[], path: string): Promise<string[]> => {
          const ids = new Set<string>();
          for (const [i, title] of wanted.entries()) ids.add((await topicOf(title, `${path}.${i}`)).topicId);
          return [...ids];
        };
        const result: CmsImportResult = { exercises: file.exercises?.length ?? 0, examQuestions: file.examQuestions?.length ?? 0, newTopics };

        const listed = new Set<string>();
        const linked: { topicId: string; path: string }[] = [];
        for (const [i, { title, buildsOn }] of (file.topics ?? []).entries()) {
          const part = `topics.${i}`;
          const topic = await topicOf(title, `${part}.title`, part);
          if (listed.has(topic.topicId)) throw problems.validationFailed([{ path: `${part}.title`, message: `"${title.sv} / ${title.en}" is in the list more than once` }]);
          listed.add(topic.topicId);
          if (buildsOn === undefined) continue;
          topic.buildsOn = await topicIds(buildsOn, `${part}.buildsOn`);
          linked.push({ topicId: topic.topicId, path: `${part}.buildsOn` });
        }
        // Only once every link is known. A new cycle has an entry of the list in it; an older one elsewhere is not this file's.
        for (const { topicId, path } of linked) assertNoCycle(topics, topicId, path);
        if (linked.length > 0) {
          const links = Object.fromEntries(linked.map(({ topicId }) => [topicId, topics.find((t) => t.topicId === topicId)?.buildsOn]));
          await tx.query(
            `update content.topics t set builds_on = array(select jsonb_array_elements_text(l.value))
               from jsonb_each($2::jsonb) l where t.course_id = $1 and t.id = l.key`,
            [courseId, JSON.stringify(links)],
          );
        }

        if (file.lesson) {
          const { title, chapter, versions } = file.lesson;
          let chapterIndex = chapter ? findByNames(chapters.map((c) => c.title), chapter, 'lesson.chapter') : undefined;
          if (chapter && chapterIndex === -1) {
            chapterIndex = chapters.push({ title: chapter, lessonIds: [] }) - 1;
            await tx.query('update content.courses set chapters = $2 where id = $1', [courseId, JSON.stringify(chapters)]);
            result.newChapter = chapter;
          }
          const { itemId: lessonId } = await addLesson(tx, admin, courseId, { title, ...(chapterIndex === undefined ? {} : { chapterIndex }) });
          result.lessonId = lessonId;
          for (const locale of ['sv', 'en'] as const) {
            await inPart(`lesson.versions.${locale}`, () => addVersion(tx, admin, lessonId, { ...versions[locale], locale, changeNote: 'Import' }));
          }
          for (const [i, { topics: names, ...question }] of (file.exercises ?? []).entries()) {
            const part = `exercises.${i}`;
            const ids = await topicIds(names, `${part}.topics`);
            await inPart(part, () => addExercise(tx, admin, courseId, { ...question, lessonId, topicIds: ids }));
          }
        }
        for (const [i, { topics: names, ...question }] of (file.examQuestions ?? []).entries()) {
          const part = `examQuestions.${i}`;
          const ids = await topicIds(names, `${part}.topics`);
          await inPart(part, () => addExamQuestion(tx, admin, courseId, { ...question, topicIds: ids }));
        }
        if (file.examTemplate) {
          const { topics: names, ...template } = file.examTemplate;
          const ids = await topicIds(names ?? [], 'examTemplate.topics');
          // Named, because an empty list would also draw AI-graded questions, and the tutor that grades them is off.
          const selection = { types: ['mc', 'tf', 'numeric', 'symbolic'] satisfies Question['type'][], ...(ids.length > 0 ? { topicIds: ids } : {}) };
          result.examTemplateId = (await inPart('examTemplate', () => addExamTemplate(tx, admin, courseId, { ...template, selection }))).templateId;
        }
        return result;
      });
    },

    async createLesson(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system((tx) => addLesson(tx, admin, courseId, input));
    },

    async updateLesson(admin, courseId, lessonId, input) {
      assertEditor(admin);
      assertId(courseId);
      assertId(lessonId);
      return system(async (tx) => {
        await lockCourse(tx, courseId);
        const { rows } = await tx.query<{ id: string }>(
          `select id from content.items where course_id = $1 and item_type = 'lesson' order by position, id`,
          [courseId],
        );
        const order = rows.map((r) => r.id);
        if (!order.includes(lessonId)) throw problems.notFound();
        await tx.query('update content.items set title = $2 where id = $1', [lessonId, input.title]);
        if (input.position !== undefined) {
          order.splice(order.indexOf(lessonId), 1);
          order.splice(input.position, 0, lessonId);
          await tx.query(
            `update content.items i set position = o.place - 1 from unnest($1::text[]) with ordinality as o(id, place)
              where i.id = o.id and i.position <> o.place - 1`,
            [order],
          );
        }
        return toItem(await findItem(tx, lessonId));
      });
    },

    async createTopic(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system((tx) => addTopic(tx, admin, courseId, input));
    },

    async renameTopic(admin, courseId, topicId, input) {
      assertEditor(admin);
      assertId(courseId);
      assertId(topicId);
      assertSafeContent({ title: input.title });
      const buildsOn = input.buildsOn && [...new Set(input.buildsOn)];
      const { rows } = await system(async (tx) => {
        if (buildsOn) {
          // Two saves at the same time could close a cycle together.
          await lockCourse(tx, courseId);
          const { topics } = await findCourse(tx, courseId);
          if (!topics.some((t) => t.topicId === topicId)) throw problems.notFound();
          await assertCourseTopics(tx, courseId, buildsOn, 'buildsOn');
          assertNoCycle(topics.map((t) => (t.topicId === topicId ? { topicId, title: input.title, buildsOn } : t)), topicId, 'buildsOn');
        }
        const saved = await tx.query<{ builds_on: string[]; book_sections: BookSections }>(
          `update content.topics set title = $3, builds_on = coalesce($4, builds_on), book_sections = coalesce($5::jsonb, book_sections)
            where id = $2 and course_id = $1 returning builds_on, book_sections`,
          [courseId, topicId, input.title, buildsOn ?? null, input.bookSections ? JSON.stringify(eachOnce(input.bookSections)) : null],
        );
        if (input.bookSections && saved.rows[0]) await tx.query(`select pgmq.send('content_publish', $1::jsonb)`, [JSON.stringify({ catalog: true })]);
        return saved;
      });
      if (!rows[0]) throw problems.notFound();
      return { topicId, title: input.title, buildsOn: rows[0].builds_on, bookSections: rows[0].book_sections };
    },

    async getItem(admin, itemId) {
      assertEditor(admin);
      assertId(itemId);
      return system(async (tx) => {
        const found = toItem(await findItem(tx, itemId));
        const { rows } = await tx.query<PublishJobRow>(
          `select version, status, error_code from content.publish_jobs where item_id = $1 and action = 'publish' order by created_at desc, id desc limit 1`,
          [itemId],
        );
        return { ...found, ...(rows[0] ? { publishJob: toPublishJob(rows[0]) } : {}) };
      });
    },

    async listVersions(admin, itemId, page) {
      assertEditor(admin);
      assertId(itemId);
      const before = typeof page.cursor?.['version'] === 'number' ? page.cursor['version'] : null;
      // An exam question has an en and an sv row per version, so the cursor names the row, not only the number.
      const beforeLocale = typeof page.cursor?.['locale'] === 'string' ? page.cursor['locale'] : 'zz';
      const rows = await system(async (tx) => {
        await findItem(tx, itemId);
        const result = await tx.query<VersionRow>(
          `select ${VERSION_COLUMNS} from content.item_versions where item_id = $1 and ($2::int is null or (version, locale) < ($2, $4))
           order by version desc, locale desc limit $3`,
          [itemId, before, page.limit + 1, beforeLocale],
        );
        return result.rows;
      });
      return buildPage(rows.map(toVersion), page.limit, (v) => ({ version: v.version, locale: v.locale }));
    },

    async createVersion(admin, itemId, input) {
      assertEditor(admin);
      assertId(itemId);
      return system((tx) => addVersion(tx, admin, itemId, input));
    },

    async getVersion(admin, itemId, version) {
      return toVersion(await readVersion(admin, itemId, version));
    },

    async previewVersion(admin, itemId, version) {
      const row = await readVersion(admin, itemId, version);
      return {
        itemId: row.item_id,
        version: row.version,
        // As students see it: only a lesson has questions with an answer to open.
        html: renderMarkdown(row.body.markdown ?? '', row.item_type === 'lesson' ? row.locale : undefined),
        ...(row.body.widgets ? { widgets: row.body.widgets } : {}),
      };
    },

    async createAssetUploadUrl(admin, input) {
      assertEditor(admin);
      const ext = Object.hasOwn(ASSET_TYPES, input.contentType) ? ASSET_TYPES[input.contentType] : undefined;
      const issues = [
        ...(ext ? [] : [{ path: 'contentType', message: 'Not accepted by content-assets' }]),
        ...(Number.isInteger(input.sizeBytes) && input.sizeBytes >= 1 && input.sizeBytes <= ASSET_MAX_BYTES
          ? []
          : [{ path: 'sizeBytes', message: `Must be 1 to ${ASSET_MAX_BYTES} bytes` }]),
      ];
      if (issues.length > 0 || !ext) throw problems.validationFailed(issues);
      // The key never contains the client's file name, so it cannot traverse or overwrite another asset.
      const assetKey = `cms/${ulid()}.${ext}`;
      const expiresAt = new Date(now().getTime() + UPLOAD_TTL_SEC * 1000);
      const uploadUrl = await signUpload(assetKey, input.contentType, input.sizeBytes, UPLOAD_TTL_SEC);
      return { uploadUrl, assetKey, expiresAt: iso(expiresAt) };
    },

    async listReview(admin, courseId, { step, versions }, page) {
      assertEditor(admin);
      assertId(courseId);
      const c = page.cursor;
      const after = c && [c['type'], c['lesson'], c['position'], c['id'], c['version']];
      if (after && !after.every((v, i) => (i === 3 ? typeof v === 'string' : Number.isInteger(v)))) {
        throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
      }
      const rows = await system(async (tx) => {
        await findCourse(tx, courseId);
        const result = await tx.query<ReviewRow>(
          `with newest as (
             select distinct on (v.item_id, v.locale, k.version) v.item_id, v.locale, v.version, v.status, v.author_id, v.body
               from content.item_versions v join content.items i on i.id = v.item_id
               -- The versions asked for are each their own; otherwise only the newest of a locale counts.
               cross join lateral (select case when $2::text[] is not null then v.version end as version) k
              where i.course_id = $1 and ($2::text[] is null or v.item_id || '.' || v.version = any($2))
              order by v.item_id, v.locale, k.version, v.version desc
           ), entries as (
             select i.id, i.item_type, i.question_id, i.title, i.position, n.version, n.status, min(n.author_id) as author_id,
                    array_agg(n.locale order by n.locale) as locales,
                    jsonb_object_agg(n.locale, left(n.body ->> 'markdown', 200)) as text,
                    case i.item_type when 'examTemplate' then 3 when 'examQuestion' then 2 when 'lesson' then 0 else 1 end as type_rank,
                    coalesce(min(l.position), 0) as lesson_position
               from newest n join content.items i on i.id = n.item_id left join content.items l on l.id = n.body ->> 'lessonId'
              where n.status = any($3)
              group by i.id, n.version, n.status
           ), page as (
             select * from entries
              where $4::int is null or (type_rank, lesson_position, position, id, version) > ($4, $5::int, $6::int, $7::text, $8::int)
              order by type_rank, lesson_position, position, id, version limit $9
           )
           select p.*, j.status as job_status, j.error_code
             from page p
             left join lateral (
               select status, error_code from content.publish_jobs
                where item_id = p.id and version = p.version and action = 'publish' order by created_at desc, id desc limit 1
             ) j on true
            order by p.type_rank, p.lesson_position, p.position, p.id, p.version`,
          [
            courseId,
            versions ?? null,
            step ? [REVIEW_STEPS[step]] : versions ? [...Object.values(REVIEW_STEPS), 'published', 'superseded'] : Object.values(REVIEW_STEPS),
            ...(after ?? [null, null, null, null, null]),
            page.limit + 1,
          ],
        );
        return result.rows;
      });
      const { items, nextCursor } = buildPage(rows, page.limit, (r) => ({
        type: r.type_rank, lesson: r.lesson_position, position: r.position, id: r.id, version: r.version,
      }));
      return { items: items.map(toReviewEntry), nextCursor };
    },

    async submitVersion(admin, itemId, version) {
      assertEditor(admin);
      assertId(itemId);
      return system(async (tx) => {
        await lockVersion(tx, itemId, version, 'draft');
        return setStatus(tx, itemId, version, 'review', null);
      });
    },

    async approveVersion(admin, itemId, version) {
      assertGroup(admin, REVIEWER);
      assertId(itemId);
      return system(async (tx) => {
        const rows = await lockVersion(tx, itemId, version, 'review');
        const own = rows.some((r) => r.author_id === admin.adminId);
        if (own) {
          const sole = await isOnlyActiveAdmin(admin.adminId).catch((cause: unknown) => {
            throw problems.dependencyUnavailable({ cause });
          });
          if (!sole) throw problems.forbidden({ detail: 'A reviewer cannot approve their own version while another admin is active.' });
        }
        return setStatus(tx, itemId, version, 'approved', admin.adminId, own);
      });
    },

    async rejectVersion(admin, itemId, version) {
      assertGroup(admin, REVIEWER);
      assertId(itemId);
      return system(async (tx) => {
        await lockVersion(tx, itemId, version, 'review');
        return setStatus(tx, itemId, version, 'draft', null);
      });
    },

    async publishVersion(admin, itemId, version, ctx) {
      assertGroup(admin, REVIEWER);
      assertId(itemId);
      return system(async (tx) => {
        const item = await findItem(tx, itemId, true);
        await lockVersion(tx, itemId, version, 'approved');
        if (GRADED_ITEM_TYPES.includes(item.item_type)) await assertQuestionComplete(tx, item.question_id ?? itemId, version);
        if (item.item_type === 'examTemplate') await assertTemplateComplete(tx, itemId, version);
        return { publishJobId: await queueJob(tx, itemId, version, 'publish', admin.adminId, ctx.correlationId) };
      });
    },

    async unpublishItem(admin, itemId, ctx) {
      assertGroup(admin, REVIEWER);
      assertId(itemId);
      return system(async (tx) => {
        const item = await findItem(tx, itemId, true);
        if (item.published_version === null || item.unpublished_at !== null) throw problems.conflict({ detail: 'The item is not published.' });
        const version = item.published_version;
        await queueJob(tx, itemId, version, 'unpublish', admin.adminId, ctx.correlationId);
        await tx.query('update content.items set unpublished_at = now() where id = $1', [itemId]);
        await writeOutbox(
          tx,
          'content',
          buildEnvelope('content', 'content.unpublished', { itemType: item.item_type, itemId, version }, { correlationId: ctx.correlationId }),
        );
        return toItem(await findItem(tx, itemId));
      });
    },

    async listExamTemplates(admin, courseId, page) {
      assertEditor(admin);
      const { rows } = await system((tx) =>
        tx.query<TemplateRow>(
          `select distinct on (t.template_id) ${TEMPLATE_COLUMNS} from ${TEMPLATES}
           where ($1::text is null or t.course_id = $1) and ($2::text is null or t.template_id < $2)
           order by t.template_id desc, t.version desc limit $3`,
          [courseId ?? null, typeof page.cursor?.['id'] === 'string' ? page.cursor['id'] : null, page.limit + 1],
        ),
      );
      return buildPage(rows.map(toTemplate), page.limit, (t) => ({ id: t.templateId }));
    },

    async createExamTemplate(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      return system((tx) => addExamTemplate(tx, admin, courseId, input));
    },

    async updateExamTemplate(admin, templateId, input) {
      assertEditor(admin);
      assertId(templateId);
      assertSafeContent({ title: input.title });
      return system(async (tx) => {
        const item = await findItem(tx, templateId, true);
        if (item.item_type !== 'examTemplate' || item.course_id === null) throw problems.notFound();
        await assertCourseTopics(tx, item.course_id, input.selection?.topicIds, 'selection.topicIds');
        await tx.query('update content.items set title = $2, premium = coalesce($3, premium), updated_at = now() where id = $1', [
          templateId,
          input.title,
          input.premium ?? null,
        ]);
        // Read after the lock in its own statement: the lateral in findItem saw the snapshot from before a concurrent save.
        const { rows } = await tx.query<{ next: number }>('select coalesce(max(version), 0) + 1 as next from content.item_versions where item_id = $1', [templateId]);
        return insertTemplate(tx, templateId, rows[0]?.next ?? 1, item.course_id, input, admin.adminId);
      });
    },

    async getQuestion(admin, questionId) {
      assertEditor(admin);
      assertId(questionId);
      const { rows } = await system((tx) =>
        tx.query<QuestionRow>(`select ${QUESTION_COLUMNS}, ${QUESTION_ITEMS} from content.questions q where question_id = $1 order by version desc limit 1`, [questionId]),
      );
      if (!rows[0]) throw problems.notFound();
      return toQuestion(rows[0]);
    },

    async listQuestions(admin, page) {
      assertEditor(admin);
      const { rows } = await system((tx) =>
        tx.query<QuestionRow>(
          `select distinct on (question_id) ${QUESTION_COLUMNS}, ${QUESTION_ITEMS}
           from content.questions q
           where ($1::text is null or question_id < $1) order by question_id desc, version desc limit $2`,
          [typeof page.cursor?.['id'] === 'string' ? page.cursor['id'] : null, page.limit + 1],
        ),
      );
      return buildPage(rows.map(toQuestion), page.limit, (q) => ({ id: q.questionId }));
    },

    async createQuestion(admin, input) {
      assertEditor(admin);
      assertQuestion(input);
      assertNoItemFields(input, ITEM_FIELDS);
      // A question without an item is not an exercise yet.
      if (input.difficulty !== undefined) throw problems.validationFailed([{ path: 'difficulty', message: 'Only for an exercise' }]);
      return system((tx) => insertQuestion(tx, ulid(), 1, input, admin.adminId));
    },

    async updateQuestion(admin, questionId, input) {
      assertEditor(admin);
      assertId(questionId);
      assertQuestion(input);
      return system(async (tx) => {
        const latest = await lockQuestion(tx, questionId);
        if (latest.type !== input.type) throw problems.conflict({ detail: 'A question keeps its type; create a new question instead.' });
        const items = await questionItems(tx, questionId);
        const exercise = items.find((i) => i.item_type === 'exercise');
        if (input.difficulty !== undefined && !exercise) throw problems.validationFailed([{ path: 'difficulty', message: 'Only for an exercise' }]);
        if (!exercise) assertNoItemFields(input, items.length === 0 ? ITEM_FIELDS : ['lessonId', 'position']);
        else if (input.lessonId !== undefined) await lessonTopics(tx, exercise.course_id, input.lessonId);
        if (items[0]) await assertCourseTopics(tx, items[0].course_id, input.topicIds);
        const version = Math.max(latest.version, ...items.map((i) => i.latest ?? 0)) + 1;
        if (items.length > 0) {
          await tx.query(`update content.items i set premium = coalesce($2, premium), updated_at = now() where ${ITEM_OF_QUESTION} = $1`, [
            questionId,
            input.premium ?? null,
          ]);
        }
        // Sent alone, a position applies now; with a lesson it rides in version N and applies when that is published.
        // shortcut: a later save before that publish keeps the lesson but drops the position; carry it over if editors hit this.
        const moving = input.lessonId !== undefined;
        if (exercise && input.position !== undefined && !moving) {
          await tx.query('update content.items set position = $2 where id = $1', [exercise.id, input.position]);
        }
        for (const item of items) {
          const lessonId = input.lessonId ?? item.lesson_id;
          const topicIds = input.topicIds ?? item.topic_ids;
          const body = item.item_type === 'exercise' && lessonId !== null
            ? { topicIds, type: input.type, lessonId, ...mcOptions(input.options), ...randomMark(input.variables), ...withHints(input.hints), ...withGrid(input.answerRule, input.answerKey), ...(moving && input.position !== undefined ? { position: input.position } : {}) }
            : { topicIds };
          await insertItemVersions(tx, item.id, version, input.stem, admin.adminId, body);
        }
        return insertQuestion(tx, questionId, version, input, admin.adminId);
      });
    },

    async createExamQuestion(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      assertQuestion(input);
      return system((tx) => addExamQuestion(tx, admin, courseId, input));
    },

    async createExercise(admin, courseId, input) {
      assertEditor(admin);
      assertId(courseId);
      assertQuestion(input);
      return system((tx) => addExercise(tx, admin, courseId, input));
    },

    async attachItem(admin, questionId, target) {
      assertEditor(admin);
      assertId(questionId);
      return system(async (tx) => {
        const latest = await lockQuestion(tx, questionId);
        const items = await questionItems(tx, questionId);
        const source = items[0];
        if (!source) throw problems.conflict({ detail: 'The question has no item, so it has no course; create it under a course instead.' });
        if (items.some((i) => i.item_type === target.itemType)) throw problems.conflict({ detail: `The question already has an ${target.itemType} item.` });
        if (target.itemType === 'exercise') await lessonTopics(tx, source.course_id, target.lessonId);
        else if (latest.difficulty) throw problems.conflict({ detail: 'The question has a difficulty, which only an exercise has. Save it without one first.' });
        const id = ulid();
        const topicIds = source.topic_ids;
        await insertItem(tx, { ...target, id, courseId: source.course_id, questionId, premium: source.premium, topicIds }, admin.adminId);
        const body = target.itemType === 'exercise' ? { topicIds, type: latest.type, lessonId: target.lessonId, ...mcOptions(latest.options ?? undefined), ...randomMark(latest.variables), ...withHints(latest.hints), ...withGrid(latest.answer_rule, latest.answer_key) } : { topicIds };
        await insertItemVersions(tx, id, latest.version, latest.stem, admin.adminId, body);
        return toItem(await findItem(tx, id));
      });
    },
  };
}

export { s3AssetUploadSigner, type SignAssetUpload } from './assets.js';
export { createCmsHandlers, parseQuestion } from './http.js';
export type { CmsRouteArgs } from './http.js';
