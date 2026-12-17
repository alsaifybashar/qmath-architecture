'use server';

import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { POST as uploadUrlRoute } from '../../app/api/admin/v1/cms/assets/upload-url/route';
import { POST as createCourseRoute } from '../../app/api/admin/v1/cms/courses/route';
import { POST as createLessonRoute } from '../../app/api/admin/v1/cms/courses/[courseId]/lessons/route';
import { PUT as updateQuestionRoute } from '../../app/api/admin/v1/cms/question-bank/[questionId]/route';
import { POST as unpublishRoute } from '../../app/api/admin/v1/cms/items/[itemId]/unpublish/route';
import { POST as createVersionRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/route';
import { POST as approveRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/approve/route';
import { POST as publishRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/publish/route';
import { POST as rejectRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/reject/route';
import { POST as submitRoute } from '../../app/api/admin/v1/cms/items/[itemId]/versions/[version]/submit/route';
import { callAdmin, requireSection } from '../ops/admin-call';
import { ASSET_MAX_BYTES, ASSET_TYPES, parseWidgets } from './widgets';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const VERSION = /^[1-9]\d{0,8}$/;
const TOTP_CODE = /^\d{6}$/;
const TUTOR_MODES = ['hint', 'socratic', 'full', 'off'];
/** api.md's publish `extra.missing[]` entries (ADR-0047). */
const MISSING = ['answerKey', 'solution.en', 'solution.sv'];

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
const field = (f: FormData, name: string) => String(f.get(name) ?? '');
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

/**
 * The review workflow and creating courses and lessons. Server Actions can be called directly, so each checks the
 * section first; the route checks the role (editor or reviewer), the state, reviewer ≠ author, and writes the audit rows.
 */
export async function cmsAction(formData: FormData): Promise<void> {
  await requireSection('content');
  const name = field(formData, 'action');
  const title = { en: field(formData, 'titleEn').trim(), sv: field(formData, 'titleSv').trim() };
  if (name === 'course') {
    const r = await callAdmin(createCourseRoute as Handler, '/cms/courses', { method: 'POST', body: { title } }, NO_PARAMS);
    redirect(`/content?${r.ok ? 'done=course' : `error=${encodeURIComponent(r.code)}`}${refOf(r.correlationId)}`);
  }
  if (name === 'lesson') {
    const courseId = field(formData, 'courseId');
    const chapter = field(formData, 'chapterIndex');
    if (!ULID.test(courseId) || !/^(\d{1,4})?$/.test(chapter)) redirect('/content?error=VALIDATION_FAILED');
    const body = { title, ...(chapter === '' ? {} : { chapterIndex: Number(chapter) }) };
    const r = await callAdmin(createLessonRoute as Handler, `/cms/courses/${courseId}/lessons`, { method: 'POST', body }, {
      params: Promise.resolve({ courseId }),
    });
    const itemId = r.ok ? (r.body as { itemId?: unknown }).itemId : undefined;
    if (typeof itemId === 'string' && ULID.test(itemId)) redirect(`/content/items/${itemId}?done=lesson${refOf(r.correlationId)}`);
    redirect(`/content?error=${encodeURIComponent(r.ok ? 'INTERNAL' : r.code)}${refOf(r.correlationId)}`);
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
  const missing = r.ok || !Array.isArray(r.extra?.['missing']) ? [] : MISSING.filter((k) => (r.extra?.['missing'] as unknown[]).includes(k));
  const gaps = missing.length > 0 ? `&missing=${missing.join(',')}` : '';
  redirect(`${back}?${r.ok ? `done=${name}` : `error=${encodeURIComponent(r.code)}${gaps}`}${refOf(r.correlationId)}`);
}

export interface SaveState {
  error?: string;
  ref?: string;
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
  if (!ULID.test(itemId) || (locale !== 'en' && locale !== 'sv') || (tutorMode !== '' && !TUTOR_MODES.includes(tutorMode)) || widgets === undefined) {
    return { error: 'VALIDATION_FAILED' };
  }
  const body = {
    locale,
    body: field(formData, 'body'),
    ...(widgets.length > 0 ? { widgets } : {}),
    ...(tutorMode === '' ? {} : { tutorMode }),
    changeNote: field(formData, 'changeNote').trim(),
  };
  const r = await callAdmin(createVersionRoute as Handler, `/cms/items/${itemId}/versions`, { method: 'POST', body }, { params: Promise.resolve({ itemId }) });
  if (!r.ok) return { error: r.code, ...(r.correlationId === undefined ? {} : { ref: r.correlationId }) };
  const version = (r.body as { version?: unknown }).version;
  redirect(`/content/items/${itemId}?${typeof version === 'number' ? `from=${version}&` : ''}done=saved${refOf(r.correlationId)}`);
}

export type UploadResult = { ok: true; uploadUrl: string; assetKey: string } | { ok: false; code: string };

/**
 * A presigned PUT for one asset, valid 5 minutes and bound to this type and exact size. The key is chosen by the
 * server, never from the file name.
 */
export async function requestUpload(contentType: string, sizeBytes: number): Promise<UploadResult> {
  await requireSection('content');
  if (!(ASSET_TYPES as readonly string[]).includes(contentType) || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > ASSET_MAX_BYTES) {
    return { ok: false, code: 'VALIDATION_FAILED' };
  }
  const r = await callAdmin<{ uploadUrl: string; assetKey: string }, [typeof NO_PARAMS]>(
    uploadUrlRoute as Handler,
    '/cms/assets/upload-url',
    { method: 'POST', body: { contentType, sizeBytes } },
    NO_PARAMS,
  );
  if (!r.ok) return { ok: false, code: r.code };
  return { ok: true, uploadUrl: r.body.uploadUrl, assetKey: r.body.assetKey };
}

/**
 * Saves a question's step-by-step solution as its next version (ADR-0047). The other QuestionWrite fields come back as
 * the page sent them; the route validates the whole body, so a tampered field is refused there.
 */
export async function saveSolution(_previous: SaveState, formData: FormData): Promise<SaveState> {
  await requireSection('content');
  const questionId = field(formData, 'questionId');
  let question: unknown;
  try {
    question = JSON.parse(field(formData, 'question'));
  } catch {
    question = undefined;
  }
  if (!ULID.test(questionId) || typeof question !== 'object' || question === null || Array.isArray(question)) return { error: 'VALIDATION_FAILED' };
  const body = { ...question, solution: { en: field(formData, 'solutionEn'), sv: field(formData, 'solutionSv') } };
  const r = await callAdmin(updateQuestionRoute as Handler, `/cms/question-bank/${questionId}`, { method: 'PUT', body }, { params: Promise.resolve({ questionId }) });
  if (!r.ok) return { error: r.code, ...(r.correlationId === undefined ? {} : { ref: r.correlationId }) };
  redirect(`/content/questions?done=solution${refOf(r.correlationId)}`);
}
