'use server';

import type { AdminComponents } from '@qmath/contracts/api';
import { createSessionClient } from '@qmath/authz';
import { parseQuestion, questionExamples, unfilledPlaceholders, type QuestionExample } from '@qmath/modules/content/admin';
import { ProblemError } from '@qmath/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { POST as createCourseRoute } from '../../app/api/admin/v1/cms/courses/route';
import { GET as getCourseRoute, PUT as updateCourseRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/route';
import { POST as createExamQuestionRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/exam-questions/route';
import { POST as createExerciseRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/exercises/route';
import { POST as importRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/import/route';
import { POST as attachExamQuestionRoute } from '../../app/api/admin/v1/cms/question-bank/[questionId]/exam-question/route';
import { POST as attachExerciseRoute } from '../../app/api/admin/v1/cms/question-bank/[questionId]/exercise/route';
import { POST as createLessonRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/lessons/route';
import { PUT as updateLessonRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/lessons/[lessonId]/route';
import { POST as createTopicRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/topics/route';
import { PUT as updateTopicRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/topics/[topicId]/route';
import { POST as createTemplateRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/exam-templates/route';
import { PUT as updateTemplateRoute } from '../../app/api/admin/v1/cms/exam-templates/[templateId]/route';
import { PUT as updateQuestionRoute } from '../../app/api/admin/v1/cms/question-bank/[questionId]/route';
import { POST as unpublishRoute } from '../../app/api/admin/v1/cms/items/[itemId]/unpublish/route';
import { POST as createVersionRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/route';
import { POST as approveRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/approve/route';
import { POST as publishRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/publish/route';
import { POST as rejectRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/reject/route';
import { POST as submitRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/submit/route';
import { DIFFICULTY_LEVELS } from '@qmath/contracts/events/difficulty';
import { callAdmin, requireSection } from '../ops/admin-call';
import { QUESTION_TYPES, TEMPLATE_MAX_MINUTES } from './template';
import { BATCH_BUDGET_MS, BATCH_MAX } from './batch-limits';
import { findSection, searchSections, type BookSection, type FoundSection } from './books';
import { ruleErrors, type RuledQuestion } from './answer-rules';
import { ambiguousKeyError, importErrorText, isGrid, readRule, readTypical, symbolicKeyError, type ImportFile } from './import-file';
import { errorText, fieldName, formField, HINT_FIELDS, TYPICAL_FIELDS } from './error-text';
import { cmsMessages, type CmsMessages } from './messages';
import { readVariables, type Variables } from './variables-text';
import { parseWidgets } from './widgets';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const VERSION = /^[1-9]\d{0,8}$/;
const POSITION = /^\d{1,9}$/;
/** A place in a list as people count it, from 1. */
const PLACE = /^[1-9]\d{0,3}$/;
const TOTP_CODE = /^\d{6}$/;
const TUTOR_MODES = ['hint', 'socratic', 'full', 'off'];
/** api.md's publish `extra.missing[]` entries (ADR-0047). */
const MISSING = ['answerKey', 'options', 'solution.en', 'solution.sv', 'title.en', 'title.sv', 'emptyToleranceAndUnits', 'variables', 'answerRule', 'typicalErrors'];
const MINUTES = /^[1-9]\d{0,3}$/;
const COUNT = /^[1-9]\d{0,2}$/;

type Handler = (request: Request, args: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Per workflow action: its route, whether it names a version, and whether it needs a fresh TOTP. */
const TRANSITIONS: Record<string, { handler: Handler; path: string; versioned: boolean; stepUp: boolean }> = {
  submit: { handler: submitRoute as Handler, path: 'submit', versioned: true, stepUp: false },
  approve: { handler: approveRoute as Handler, path: 'approve', versioned: true, stepUp: true },
  reject: { handler: rejectRoute as Handler, path: 'reject', versioned: true, stepUp: true },
  publish: { handler: publishRoute as Handler, path: 'publish', versioned: true, stepUp: true },
  unpublish: { handler: unpublishRoute as Handler, path: 'unpublish', versioned: false, stepUp: true },
};

const NO_PARAMS = { params: Promise.resolve({}) };
/** A form sends a line break as \r\n, which `maxLength` counts as one character and the routes as two. */
const field = (f: FormData, name: string) => String(f.get(name) ?? '').replaceAll('\r\n', '\n');
const refOf = (id: string | undefined) => (id === undefined ? '' : `&ref=${encodeURIComponent(id)}`);

/**
 * Step-up, as in the GDPR console: verifies a current code for the session's own verified TOTP factor and stores the
 * re-stamped token in the cookies. The CMS routes do not demand it; the console does for decisions that change what
 * students see.
 */
async function stepUp(code: string): Promise<boolean> {
  if (!TOTP_CODE.test(code)) return false;
  const { auth } = createSessionClient(await cookies());
  const { data, error } = await auth.mfa.listFactors();
  const factorId = error === null ? data.totp[0]?.id : undefined;
  if (factorId === undefined) return false;
  return (await auth.mfa.challengeAndVerify({ factorId, code })).error === null;
}

type CmsCourse = AdminComponents['schemas']['CmsCourse'];

/** A course save made from an older course: the content module refuses it, and the page shows the course as it is now. */
const courseError = (code: string) => `error=${encodeURIComponent(code === 'CONFLICT' ? 'COURSE_CHANGED' : code)}`;

/**
 * The course PUT replaces the whole course, so everything `change` leaves out goes back as it is saved now. The PUT is
 * refused unless the course is still the one the form showed.
 */
async function updateCourse(formData: FormData, done: string, change: (course: CmsCourse) => Record<string, unknown>): Promise<never> {
  const courseId = field(formData, 'courseId');
  const path = `/cms/courses/${courseId}`;
  const params = { params: Promise.resolve({ courseId }) };
  const current = await callAdmin<CmsCourse, [typeof params]>(getCourseRoute as Handler, path, {}, params);
  if (!current.ok) redirect(`/content?error=${encodeURIComponent(current.code)}${refOf(current.correlationId)}`);
  const { title, description, chapters, premium } = current.body;
  const body = { title, description, chapters, premium, ...change(current.body), expectedUpdatedAt: field(formData, 'updatedAt') };
  const r = await callAdmin(updateCourseRoute as Handler, path, { method: 'PUT', body }, params);
  redirect(`/content?${r.ok ? `done=${done}` : courseError(r.code)}${refOf(r.correlationId)}`);
}

const missingOf = (extra: Record<string, unknown> | undefined): string[] => {
  const missing = extra?.['missing'];
  return Array.isArray(missing) ? MISSING.filter((k) => missing.includes(k)) : [];
};

const changed = (shown: string[], now: string[]) => ({ added: now.filter((id) => !shown.includes(id)), removed: shown.filter((id) => !now.includes(id)) });

/** The sections of the books for the topic form. */
export async function searchBooks(query: string): Promise<FoundSection[]> {
  await requireSection('content');
  return searchSections(String(query).slice(0, 100));
}

/**
 * The review workflow, creating courses and lessons, and editing a course, its chapters and topics and a lesson's title and place. Server Actions can be
 * called directly, so each checks the section first; the route checks the role (editor or reviewer), the state,
 * reviewer ≠ author (except the only active admin, ADR-0054), and writes the audit rows.
 */
export async function cmsAction(formData: FormData): Promise<void> {
  await requireSection('content');
  const name = field(formData, 'action');
  const title = { en: field(formData, 'titleEn').trim(), sv: field(formData, 'titleSv').trim() };
  if (name === 'course') {
    const r = await callAdmin(createCourseRoute as Handler, '/cms/courses', { method: 'POST', body: { title } }, NO_PARAMS);
    redirect(`/content?${r.ok ? 'done=course' : `error=${encodeURIComponent(r.code)}`}${refOf(r.correlationId)}`);
  }
  if (name === 'editCourse') {
    const courseId = field(formData, 'courseId');
    if (!ULID.test(courseId) || title.en === '' || title.sv === '') redirect('/content?error=VALIDATION_FAILED');
    const description = { en: field(formData, 'descriptionEn').trim(), sv: field(formData, 'descriptionSv').trim() };
    await updateCourse(formData, 'courseSaved', () => ({ title, description: description.en === '' && description.sv === '' ? undefined : description }));
  }
  if (name === 'chapter') {
    const courseId = field(formData, 'courseId');
    const index = field(formData, 'chapterIndex');
    const place = field(formData, 'place');
    const lessonIds = formData.getAll('lessonIds').map(String);
    if (!ULID.test(courseId) || !/^(\d{1,4})?$/.test(index) || !PLACE.test(place) || title.en === '' || title.sv === '' || !lessonIds.every((id) => ULID.test(id))) {
      redirect('/content?error=VALIDATION_FAILED');
    }
    await updateCourse(formData, 'chapterSaved', (course) => {
      // A lesson sits in one chapter, so ticking it here takes it out of the others.
      const chapters = course.chapters
        .filter((_, i) => index === '' || i !== Number(index))
        .map((c) => ({ title: c.title, lessonIds: c.lessonIds.filter((id) => !lessonIds.includes(id)) }));
      chapters.splice(Number(place) - 1, 0, { title, lessonIds });
      return { chapters };
    });
  }
  if (name === 'editLesson') {
    const courseId = field(formData, 'courseId');
    const lessonId = field(formData, 'lessonId');
    const place = field(formData, 'place');
    if (!ULID.test(courseId) || !ULID.test(lessonId)) redirect('/content?error=VALIDATION_FAILED');
    if (!PLACE.test(place) || title.en === '' || title.sv === '') redirect(`/content/items/${lessonId}?error=VALIDATION_FAILED`);
    // Only a changed place is sent, so a new title never undoes a move saved meanwhile.
    const body = { title, ...(place === field(formData, 'shownPlace') ? {} : { position: Number(place) - 1 }) };
    const r = await callAdmin(updateLessonRoute as Handler, `/cms/courses/${courseId}/lessons/${lessonId}`, { method: 'PUT', body }, {
      params: Promise.resolve({ courseId, lessonId }),
    });
    redirect(`/content/items/${lessonId}?${r.ok ? 'done=lessonSaved' : `error=${encodeURIComponent(r.code)}`}${refOf(r.correlationId)}`);
  }
  if (name === 'topic') {
    const courseId = field(formData, 'courseId');
    const topicId = field(formData, 'topicId');
    const buildsOn = formData.getAll('buildsOn').map(String);
    if (!ULID.test(courseId) || (topicId !== '' && !ULID.test(topicId)) || !buildsOn.every((id) => ULID.test(id))) redirect('/content?error=VALIDATION_FAILED');
    const cursor = field(formData, 'cursor');
    const back = `${cursor === '' ? '' : `&cursor=${encodeURIComponent(cursor)}`}${topicId === '' ? '' : `&topic=${topicId}`}`;
    let links: { buildsOn?: string[]; bookSections?: BookSection[] } = {};
    if (topicId !== '') {
      // Another author can have saved the topic since the form was opened, so only what this one changed is applied.
      // shortcut: a save between this read and the PUT is lost; send a version of the topic when that happens to authors.
      const params = { params: Promise.resolve({ courseId }) };
      const current = await callAdmin<CmsCourse, [typeof params]>(getCourseRoute as Handler, `/cms/courses/${courseId}`, {}, params);
      if (!current.ok) redirect(`/content?error=${encodeURIComponent(current.code)}${back}${refOf(current.correlationId)}`);
      const saved = current.body.topics.find((t) => t.topicId === topicId);
      if (saved && title.en === field(formData, 'shownTitleEn')) title.en = saved.title.en;
      if (saved && title.sv === field(formData, 'shownTitleSv')) title.sv = saved.title.sv;
      const shown = field(formData, 'shownBuildsOn').split(' ').filter(Boolean);
      const { added, removed } = changed(shown, buildsOn);
      if (formData.has('shownBuildsOn') && added.length + removed.length > 0) {
        links = { buildsOn: [...new Set([...(saved?.buildsOn ?? []).filter((id) => !removed.includes(id)), ...added])] };
      }
      const keyOf = (s: BookSection) => `${s.bookId}/${s.sectionId}`;
      const books = new Map((saved?.bookSections ?? []).map((s) => [keyOf(s), s]));
      const shownBooks = field(formData, 'shownBookSections');
      const nowBooks = formData.getAll('bookSection').map(String);
      if (formData.has('shownBookSections') && shownBooks !== nowBooks.join(' ')) {
        const own = changed(shownBooks.split(' ').filter(Boolean), nowBooks);
        // The form's list in its order, unless another author saved one since.
        const keys = [...books.keys()].join(' ') === shownBooks ? nowBooks : [...new Set([...[...books.keys()].filter((key) => !own.removed.includes(key)), ...own.added])];
        const sections = keys.map((key) => findSection(...(key.split('/', 2) as [string, string])) ?? books.get(key));
        // A new version of the admin app can have another edition of the book than the open form.
        if (sections.includes(undefined)) redirect(`/content?error=VALIDATION_FAILED${back}`);
        links.bookSections = sections.flatMap((s) => (s ? [{ bookId: s.bookId, sectionId: s.sectionId, title: s.title }] : []));
      }
    }
    const path = `/cms/courses/${courseId}/topics`;
    const r =
      topicId === ''
        ? await callAdmin(createTopicRoute as Handler, path, { method: 'POST', body: { title } }, { params: Promise.resolve({ courseId }) })
        : await callAdmin(updateTopicRoute as Handler, `${path}/${topicId}`, { method: 'PUT', body: { title, ...links } }, { params: Promise.resolve({ courseId, topicId }) });
    const errors = !r.ok && Array.isArray(r.extra?.['errors']) ? (r.extra['errors'] as { path?: unknown }[]) : [];
    const refused = (path: string) => errors.some((e) => String(e.path).startsWith(path));
    redirect(`/content?${r.ok ? 'done=topicSaved' : `error=${refused('buildsOn') ? 'TOPIC_LINKS' : refused('bookSections') ? 'TOPIC_BOOKS' : encodeURIComponent(r.code)}`}${back}${refOf(r.correlationId)}`);
  }
  if (name === 'lesson') {
    const courseId = field(formData, 'courseId');
    const chapter = field(formData, 'chapterIndex');
    if (!ULID.test(courseId) || !/^(\d{1,4})?$/.test(chapter)) redirect('/content?error=VALIDATION_FAILED');
    const body = { title, ...(chapter === '' ? {} : { chapterIndex: Number(chapter), expectedUpdatedAt: field(formData, 'updatedAt') }) };
    const r = await callAdmin(createLessonRoute as Handler, `/cms/courses/${courseId}/lessons`, { method: 'POST', body }, {
      params: Promise.resolve({ courseId }),
    });
    const itemId = r.ok ? (r.body as { itemId?: unknown }).itemId : undefined;
    if (typeof itemId === 'string' && ULID.test(itemId)) redirect(`/content/items/${itemId}?done=lesson${refOf(r.correlationId)}`);
    redirect(`/content?${courseError(r.ok ? 'INTERNAL' : r.code)}${refOf(r.correlationId)}`);
  }

  const t = Object.hasOwn(TRANSITIONS, name) ? TRANSITIONS[name] : undefined;
  const itemId = field(formData, 'itemId');
  const version = field(formData, 'version');
  if (t === undefined || !ULID.test(itemId)) redirect('/content');
  const back = `/content/items/${itemId}`;
  if (t.versioned && !VERSION.test(version)) redirect(`${back}?error=VALIDATION_FAILED`);
  if (t.stepUp && !(await stepUp(field(formData, 'code').replace(/\s/g, '')))) redirect(`${back}?error=CODE_REJECTED`);
  const path = t.versioned ? `/cms/items/${itemId}/versions/${version}/${t.path}` : `/cms/items/${itemId}/${t.path}`;
  const r = await callAdmin(
    t.handler,
    path,
    { method: 'POST', ...(name === 'reject' ? { body: { comments: field(formData, 'comments').trim() } } : {}) },
    { params: Promise.resolve(t.versioned ? { itemId, version } : { itemId }) },
  );
  const missing = r.ok ? [] : missingOf(r.extra);
  const gaps = missing.length > 0 ? `&missing=${missing.join(',')}` : '';
  const jobId = r.ok && name === 'publish' ? (r.body as { jobId?: unknown }).jobId : undefined;
  const job = typeof jobId === 'string' && ULID.test(jobId) ? `&job=${jobId}&v=${version}` : '';
  redirect(`${back}?${r.ok ? `done=${name}${job}` : `error=${encodeURIComponent(r.code)}${gaps}`}${refOf(r.correlationId)}`);
}

export interface BatchResult {
  /** `itemId.version`, as ticked. */
  entry: string;
  ok: boolean;
  /** Why it failed; `WAITING` for a publish that follows an earlier version of the same item. */
  code?: string;
  missing?: string[];
  ref?: string;
}

export interface BatchState {
  error?: string;
  results?: BatchResult[];
}

/**
 * One workflow step over many ticked versions, with one code. Each goes through its own route handler, so roles, states,
 * reviewer ≠ author and the audit rows apply to each; a refusal does not stop the rest. Versions run in the order sent
 * (the review list's order); those past the limits are not in `results` and stay ticked for the next press.
 */
export async function runBatch(_previous: BatchState, formData: FormData): Promise<BatchState> {
  await requireSection('content');
  const started = Date.now();
  const step = field(formData, 'step');
  const entries = [...new Set(formData.getAll('entry').map(String))];
  const t = ['submit', 'approve', 'publish'].includes(step) ? TRANSITIONS[step] : undefined;
  const parsed = entries.map((entry) => ({ entry, itemId: entry.slice(0, 26), version: entry.slice(27) }));
  if (t === undefined || entries.length === 0 || parsed.some((e) => e.entry[26] !== '.' || !ULID.test(e.itemId) || !VERSION.test(e.version))) {
    return { error: 'VALIDATION_FAILED' };
  }
  if (t.stepUp && !(await stepUp(field(formData, 'code').replace(/\s/g, '')))) return { error: 'CODE_REJECTED' };
  const results: BatchResult[] = [];
  const tried = new Set<string>();
  let calls = 0;
  for (const { entry, itemId, version } of parsed) {
    // An item publishes one version at a time, so its next version waits for a later press.
    if (step === 'publish' && tried.has(itemId)) {
      results.push({ entry, ok: false, code: 'WAITING' });
      continue;
    }
    if (calls === BATCH_MAX || Date.now() - started > BATCH_BUDGET_MS) break;
    calls += 1;
    tried.add(itemId);
    const r = await callAdmin(t.handler, `/cms/items/${itemId}/versions/${version}/${t.path}`, { method: 'POST' }, { params: Promise.resolve({ itemId, version }) }).catch(
      () => ({ ok: false as const, code: 'INTERNAL', extra: undefined, correlationId: undefined }),
    );
    const missing = r.ok ? [] : missingOf(r.extra);
    results.push({
      entry,
      ok: r.ok,
      ...(r.ok ? {} : { code: r.code }),
      ...(missing.length > 0 ? { missing } : {}),
      ...(r.correlationId === undefined ? {} : { ref: r.correlationId }),
    });
  }
  return { results };
}

export interface SaveState {
  error?: string;
  ref?: string;
  /**
   * The refused fields, by contract path; the route's own refusals say why, in English. A `path` can also be a whole sentence in the
   * console's language, because `fieldName` shows a path that it does not know as it is; `field` then names the form field.
   */
  errors?: { path: string; message?: string; field?: string; placeholder?: string }[];
  /** Characters a lesson is over the publishable length. */
  tooLongBy?: number;
}

export interface QuestionState extends SaveState {
  examples?: QuestionExample[];
}

/** Refused here, before the route: each `[refused, path]` whose check failed. */
const refusedFields = (checks: [boolean, string][]): { path: string }[] => checks.flatMap(([refused, path]) => (refused ? [{ path }] : []));

function routeError(r: { code: string; extra?: Record<string, unknown>; correlationId: string | undefined }): SaveState {
  const { errors, tooLongBy } = r.extra ?? {};
  return {
    error: r.code,
    ...(r.correlationId === undefined ? {} : { ref: r.correlationId }),
    ...(Array.isArray(errors) ? { errors: errors as { path: string; message: string }[] } : {}),
    ...(typeof tooLongBy === 'number' ? { tooLongBy } : {}),
  };
}

/**
 * Saves the editor as a new draft. Returns the error instead of redirecting, so the editor keeps the unsaved text; the
 * route sanitises the body and widgets, refuses unsafe markup and limits the request to 2 MB.
 */
export async function saveDraft(_previous: SaveState, formData: FormData): Promise<SaveState> {
  await requireSection('content');
  const itemId = field(formData, 'itemId');
  const locale = field(formData, 'locale');
  const tutorMode = field(formData, 'tutorMode');
  const widgets = parseWidgets(field(formData, 'widgets'));
  const errors = refusedFields([
    [!ULID.test(itemId), 'itemId'],
    [locale !== 'en' && locale !== 'sv', 'locale'],
    [tutorMode !== '' && !TUTOR_MODES.includes(tutorMode), 'tutorMode'],
    [widgets === undefined, 'widgets'],
  ]);
  if (errors.length > 0 || widgets === undefined) return { error: 'VALIDATION_FAILED', errors };
  const body = {
    locale,
    body: field(formData, 'body'),
    ...(widgets.length > 0 ? { widgets } : {}),
    ...(tutorMode === '' ? {} : { tutorMode }),
    changeNote: field(formData, 'changeNote').trim(),
  };
  const r = await callAdmin(createVersionRoute as Handler, `/cms/items/${itemId}/versions`, { method: 'POST', body }, { params: Promise.resolve({ itemId }) });
  if (!r.ok) return routeError(r);
  const version = (r.body as { version?: unknown }).version;
  redirect(`/content/items/${itemId}?${typeof version === 'number' ? `from=${version}&` : ''}done=saved${refOf(r.correlationId)}`);
}

export interface ImportState extends SaveState {
  created?: AdminComponents['schemas']['CmsImportResult'];
  /** What the course already has, by path in the file. */
  existing?: { path: string; name: string }[];
}

/** One parsed course file, as drafts: the route validates all of it and creates all of it or nothing. */
export async function importFile(courseId: string, file: ImportFile): Promise<ImportState> {
  await requireSection('content');
  if (typeof courseId !== 'string' || !ULID.test(courseId)) return { error: 'VALIDATION_FAILED' };
  const params = { params: Promise.resolve({ courseId }) };
  const r = await callAdmin<AdminComponents['schemas']['CmsImportResult'], [typeof params]>(importRoute as Handler, `/cms/courses/${courseId}/import`, { method: 'POST', body: file }, params);
  const ref = r.correlationId === undefined ? {} : { ref: r.correlationId };
  if (r.ok) return { created: r.body, ...ref };
  const existing = r.extra?.['existing'];
  const refused = routeError(r);
  return { ...refused, ...(refused.errors ? { errors: refused.errors.slice(0, MAX_REFUSALS) } : {}), ...(Array.isArray(existing) ? { existing: existing as { path: string; name: string }[] } : {}) };
}

/** Why the grader could not grade a symbolic question, as the course import says it; it reads the symbolic form when there is one. */
function symbolicErrors(formData: FormData, m: CmsMessages, random: Variables | undefined): { path: string; field: string }[] {
  const filled = (name: string) => field(formData, name).trim() !== '';
  const numericOnly = ['tolerance', 'units'].filter(filled).map((name) => ({
    path: importErrorText(m.imports.lang, { key: 'notForType', values: { name: m.fieldNames[name] ?? name, type: 'symbolic' } }),
    field: name,
  }));
  const keyField = filled('symbolicForm') ? 'symbolicForm' : 'answerKey';
  const key = field(formData, keyField).trim();
  const error = random ? ambiguousKeyError(key, random) : isGrid(readRule(field(formData, 'rule'))) ? undefined : symbolicKeyError(key);
  return error === undefined ? numericOnly : [{ path: `${m.fieldNames[keyField]}: ${importErrorText(m.imports.lang, error)}`, field: keyField }, ...numericOnly];
}

/** As many as an author can work through; a hostile definition can have thousands. */
const MAX_REFUSALS = 20;

/** The refusals of a question with random numbers, with the name of the number instead of its place in the list. */
function variableRefusals(state: SaveState, extra: Record<string, unknown> | undefined, variables: Variables, m: CmsMessages): SaveState {
  const errors = state.errors?.slice(0, MAX_REFUSALS).map((e) => {
    const name = variables[Number(/^variables\.(\d+)/.exec(e.path)?.[1])]?.name;
    return name === undefined ? e : { ...e, path: `${m.fieldNames['variables']} (${name})`, field: 'variables' };
  });
  return errors === undefined ? state : { ...state, errors };
}

/** Three draws of the question as it stands in the form; nothing is saved. */
function examplesOf(question: Record<string, unknown>, variables: Variables, m: CmsMessages): QuestionState {
  try {
    return { examples: questionExamples(parseQuestion(question)) };
  } catch (error) {
    if (!(error instanceof ProblemError) || error.code !== 'VALIDATION_FAILED') throw error;
    return variableRefusals(routeError({ code: 'EXAMPLES_REFUSED', extra: error.extra ?? {}, correlationId: undefined }), error.extra, variables, m);
  }
}

const json = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};

/**
 * Creates an exam question under `courseId` (ADR-0045), or an exercise when a `lessonId` comes with it (ADR-0049), or saves
 * the next version of `questionId`, with its answer key and step-by-step solution (ADR-0047). The route validates the
 * whole body against admin.yaml. A symbolic key, or one that is not JSON, is sent as text, so it can be typed as written.
 * The button "Show examples" sends the same form with `intent=examples`.
 */
export async function saveQuestion(_previous: QuestionState, formData: FormData): Promise<QuestionState> {
  await requireSection('content');
  const m = await cmsMessages();
  const type = field(formData, 'type');
  const { variables, errors: unreadable } = readVariables(type === 'numeric' || type === 'symbolic' ? field(formData, 'variables') : '');
  const random = variables.length > 0;
  const showing = field(formData, 'intent') === 'examples';
  const courseId = field(formData, 'courseId');
  const questionId = field(formData, 'questionId');
  const keyText = field(formData, 'answerKey').trim();
  const key = json(keyText);
  const rubricText = field(formData, 'rubric').trim();
  const rubric = rubricText === '' ? { ok: true as const, value: undefined } : json(rubricText);
  const tolerance = field(formData, 'tolerance').trim();
  const optional = (name: string) => (field(formData, name).trim() === '' ? {} : { [name]: field(formData, name).trim() });
  const creating = courseId !== '';
  const lessonId = field(formData, 'lessonId').trim();
  const position = field(formData, 'position').trim();
  const topicIds = formData.getAll('topicIds').map(String);
  const options = field(formData, 'options').split('\n').map((o) => o.trim()).filter(Boolean);
  const errors: NonNullable<SaveState['errors']> = refusedFields([
    [!showing && (creating ? !ULID.test(courseId) || questionId !== '' : !ULID.test(questionId)), 'questionId'],
    [keyText === '', 'answerKey'],
    [!rubric.ok, 'rubric'],
    [tolerance !== '' && !Number.isFinite(Number(tolerance)), 'tolerance'],
    [lessonId !== '' && !ULID.test(lessonId), 'lessonId'],
    [position !== '' && !POSITION.test(position), 'position'],
    [!topicIds.every((id) => ULID.test(id)), 'topicIds'],
  ]);
  if (type === 'symbolic') errors.push(...symbolicErrors(formData, m, random ? variables : undefined));
  const ambiguous = type === 'numeric' && random ? ambiguousKeyError(keyText, variables) : undefined;
  if (ambiguous) errors.push({ path: `${m.fieldNames['answerKey']}: ${importErrorText(m.imports.lang, ambiguous)}`, field: 'answerKey' });
  for (const e of unreadable.slice(0, MAX_REFUSALS)) {
    errors.push({ path: `${m.fieldNames['variables']}: ${m.variablesLine} ${e.line}, "${e.text.slice(0, 60)}", ${m.variablesUnreadable}`, field: 'variables' });
  }
  const texts = {
    stem: { en: field(formData, 'stemEn').trim(), sv: field(formData, 'stemSv').trim() },
    solution: { en: field(formData, 'solutionEn'), sv: field(formData, 'solutionSv') },
  };
  // The page was opened before it had the fields. A save would remove the hints, the level, the rule or the typical errors that a colleague has written since.
  if (!showing && !creating && (!formData.has('hintEn1') || !formData.has('levelShown') || !formData.has('ruleShown'))) {
    // That page does not know the code either, but it shows a path that it does not know as it is.
    return { error: 'PAGE_OUTDATED', errors: [{ path: errorText(m, 'PAGE_OUTDATED') }] };
  }
  // Without the empty ones at the end only, so that the route's refusal of one in between names its field.
  const hints = HINT_FIELDS.map((h) => ({ en: field(formData, h.en).trim(), sv: field(formData, h.sv).trim() }));
  while (hints.at(-1)?.en === '' && hints.at(-1)?.sv === '') hints.pop();
  const typicalErrors = TYPICAL_FIELDS.map((f) => ({ answer: readTypical(type, field(formData, f.answer).trim()), feedback: { en: field(formData, f.en).trim(), sv: field(formData, f.sv).trim() } }));
  while ([typicalErrors.at(-1)?.answer, typicalErrors.at(-1)?.feedback.en, typicalErrors.at(-1)?.feedback.sv].every((x) => x === '')) typicalErrors.pop();
  const answerRule = readRule(`${field(formData, 'rule')} ${field(formData, 'ruleVariable')}`);
  const answerKey = key.ok && type !== 'symbolic' && !random ? key.value : keyText;
  const ruled = {
    ...(type === 'mc' ? { options } : {}),
    ...optional('symbolicForm'),
    ...(random ? { variables } : {}),
    ...(answerRule === undefined ? {} : { answerRule }),
    ...(typicalErrors.length > 0 ? { typicalErrors } : {}),
  };
  if (keyText !== '') {
    for (const e of ruleErrors(m.imports.lang, { type: type as RuledQuestion['type'], answerKey, ...ruled })) errors.push({ path: `${fieldName(m, e.path)}: ${e.text}`, field: formField(e) });
  }
  if (showing && !random && unreadable.length === 0) {
    errors.push({ path: `${m.fieldNames['variables']}: ${m.variablesEmpty}`, field: 'variables' }, ...unfilledPlaceholders({ type: type as 'numeric', ...texts }));
  }
  if (errors.length > 0 || !rubric.ok) return { error: showing ? 'EXAMPLES_REFUSED' : 'VALIDATION_FAILED', errors };
  const question = {
    type,
    ...texts,
    answerKey,
    ...(tolerance === '' ? {} : { tolerance: Number(tolerance) }),
    ...optional('units'),
    ...ruled,
    ...(rubric.value === undefined ? {} : { rubric: rubric.value }),
    ...(hints.length > 0 ? { hints } : {}),
    ...((DIFFICULTY_LEVELS as readonly string[]).includes(field(formData, 'difficulty')) ? { difficulty: field(formData, 'difficulty') } : {}),
  };
  if (showing) return examplesOf(question, variables, m);
  const body = {
    ...question,
    // Unticking every topic is refused by the route; only a new exercise may leave them to its lesson.
    ...(topicIds.length > 0 || (creating ? lessonId === '' : formData.has('topicPicker')) ? { topicIds } : {}),
    ...(creating && formData.get('premium') === 'true' ? { premium: true } : {}),
    ...(lessonId === '' ? {} : { lessonId }),
    ...(position === '' ? {} : { position: Number(position) }),
  };
  const params = { params: Promise.resolve(creating ? { courseId } : { questionId }) };
  const r = !creating
    ? await callAdmin(updateQuestionRoute as Handler, `/cms/question-bank/${questionId}`, { method: 'PUT', body }, params)
    : lessonId === ''
      ? await callAdmin(createExamQuestionRoute as Handler, `/cms/courses/${courseId}/exam-questions`, { method: 'POST', body }, params)
      : await callAdmin(createExerciseRoute as Handler, `/cms/courses/${courseId}/exercises`, { method: 'POST', body }, params);
  if (!r.ok) return random ? variableRefusals(routeError(r), r.extra, variables, m) : routeError(r);
  const id = (r.body as { questionId?: unknown }).questionId;
  redirect(`/content/questions?${typeof id === 'string' && ULID.test(id) ? `edit=${id}&` : ''}done=question${refOf(r.correlationId)}`);
}

/**
 * Backs an exercise in a lesson, or an exam question, with an existing question (ADR-0049). The new item opens as a draft
 * at the question's latest version; the route refuses a second item of a type and a question without a course.
 */
export async function attachItem(formData: FormData): Promise<void> {
  await requireSection('content');
  const questionId = field(formData, 'questionId');
  const lessonId = field(formData, 'lessonId').trim();
  const exercise = field(formData, 'itemType') === 'exercise';
  if (!ULID.test(questionId) || (exercise && !ULID.test(lessonId))) redirect('/content/questions?error=VALIDATION_FAILED');
  const params = { params: Promise.resolve({ questionId }) };
  const r = exercise
    ? await callAdmin(attachExerciseRoute as Handler, `/cms/question-bank/${questionId}/exercise`, { method: 'POST', body: { lessonId } }, params)
    : await callAdmin(attachExamQuestionRoute as Handler, `/cms/question-bank/${questionId}/exam-question`, { method: 'POST' }, params);
  const itemId = r.ok ? (r.body as { itemId?: unknown }).itemId : undefined;
  if (typeof itemId === 'string' && ULID.test(itemId)) redirect(`/content/items/${itemId}?done=attached${refOf(r.correlationId)}`);
  redirect(`/content/questions?error=${encodeURIComponent(r.ok ? 'INTERNAL' : r.code)}${refOf(r.correlationId)}`);
}

/**
 * Creates an exam template under `courseId`, or saves the next version of `templateId` (a PUT of the whole template,
 * ADR-0045). Minutes become `durationSec` and a percentage `passRatio`; empty topics and types leave the selection open.
 */
export async function saveTemplate(_previous: SaveState, formData: FormData): Promise<SaveState> {
  await requireSection('content');
  const courseId = field(formData, 'courseId');
  const templateId = field(formData, 'templateId');
  const minutes = field(formData, 'minutes').trim();
  const count = field(formData, 'questionCount').trim();
  const percent = Number(field(formData, 'passPercent').trim());
  const topicIds = formData.getAll('topicIds').map(String);
  const types = formData.getAll('types').map(String);
  const errors = refusedFields([
    [!ULID.test(courseId), 'courseId'],
    [templateId !== '' && !ULID.test(templateId), 'templateId'],
    [!MINUTES.test(minutes) || Number(minutes) > TEMPLATE_MAX_MINUTES, 'durationSec'],
    [!COUNT.test(count) || Number(count) > 100, 'questionCount'],
    [!(percent > 0 && percent <= 100), 'passRatio'],
    [types.some((t) => !(QUESTION_TYPES as readonly string[]).includes(t)), 'selection.types'],
    [!topicIds.every((id) => ULID.test(id)), 'selection.topicIds'],
  ]);
  if (errors.length > 0) return { error: 'VALIDATION_FAILED', errors };
  const selection = { ...(topicIds.length > 0 ? { topicIds } : {}), ...(types.length > 0 ? { types } : {}) };
  const body = {
    title: { en: field(formData, 'titleEn').trim(), sv: field(formData, 'titleSv').trim() },
    durationSec: Number(minutes) * 60,
    questionCount: Number(count),
    passRatio: percent / 100,
    ...(Object.keys(selection).length > 0 ? { selection } : {}),
    premium: formData.get('premium') === 'true',
  };
  const r =
    templateId === ''
      ? await callAdmin(createTemplateRoute as Handler, `/cms/courses/${courseId}/exam-templates`, { method: 'POST', body }, { params: Promise.resolve({ courseId }) })
      : await callAdmin(updateTemplateRoute as Handler, `/cms/exam-templates/${templateId}`, { method: 'PUT', body }, { params: Promise.resolve({ templateId }) });
  if (!r.ok) return routeError(r);
  redirect(`/content/exam-templates?course=${courseId}&done=${templateId === '' ? 'template' : 'templateVersion'}${refOf(r.correlationId)}`);
}
