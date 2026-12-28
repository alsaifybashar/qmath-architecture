import { studentFromClaims } from '@qmath/authz';
import type { StudentIdentity, TokenVerifier } from '@qmath/authz';
import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { Sql } from '@qmath/events';
import {
  buildPage,
  checkMaintenance,
  hashBody,
  parseJsonBody,
  parsePageParams,
  problems,
  readIdempotencyKey,
  resolveLocale,
  ulid,
} from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { toCatalog, toExercise, toLesson, toOutline } from '../domain/catalog.js';
import type { Locale } from '../domain/catalog.js';
import { entitlementSetCookie, signEntitlement, tierOf, usableEntitlementKey } from '../domain/entitlement.js';
import { parseBookmarkUpdate, parseNoteUpdate } from '../domain/note.js';
import { isId, parseProgressUpdate } from '../domain/progress.js';
import * as repo from '../repo/content-repo.js';
import * as notes from '../repo/notes-repo.js';

const MODULE = 'content';
const MAX_EXERCISE_IDS = 50;
const MAX_BODY_BYTES = 16 * 1024;
const PAGE_OWNER_HEADER = 'x-qmath-page-owner';
const PUBLIC_HEADERS = { 'cache-control': 'no-store' };
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface ContentApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** Cookie signing keys, newest first. */
  entitlementKeys: () => readonly string[];
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type ContentHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

function requireIds(...ids: string[]): void {
  if (!ids.every(isId)) throw problems.notFound();
}

export function createContentApi(deps: ContentApiDeps) {
  const now = deps.now ?? Date.now;

  async function guard(request: Request): Promise<void> {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
  }

  /** `pageOwner` is the student that the page was made for. It only refuses a tab left open from another account; the identity is the token's. */
  async function authenticate(request: Request, pageOwner?: string) {
    const claims = await deps.verifyToken(await deps.accessToken(request));
    const identity: StudentIdentity = studentFromClaims(claims);
    if (pageOwner !== undefined && pageOwner !== identity.qmathUserId) throw problems.unauthenticated();
    return { identity, actor: { kind: 'student', claims } as const };
  }

  const localeOf = (ctx: ApiContext): Locale => resolveLocale(ctx.headers['accept-language']);

  async function requirePremium(tx: Sql, userId: string): Promise<void> {
    if (tierOf(await repo.entitlementOf(tx, userId)) !== 'premium') throw problems.tierRequired();
  }

  async function readBody(request: Request, ctx: ApiContext): Promise<string> {
    const tooLarge = () => problems.validationFailed([{ path: '', message: 'Request body exceeds 16 KB' }]);
    if (Number(ctx.headers['content-length'] ?? 0) > MAX_BODY_BYTES) throw tooLarge();
    const raw = await request.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) throw tooLarge();
    return raw;
  }

  const ok = (body: unknown, headers: Record<string, string>): HttpResult => ({ status: 200, body, headers });

  const listCourses: ContentHandler = async (request, ctx) => {
    await guard(request);
    const locale = localeOf(ctx);
    const rows = await deps.db.run({ kind: 'system' }, (tx) => repo.catalogRows(tx, locale));
    return ok(toCatalog(locale, rows), { ...PUBLIC_HEADERS, 'content-language': locale });
  };

  const getCourseOutline: ContentHandler<{ courseId: string }> = async (request, ctx, { courseId }) => {
    await guard(request);
    requireIds(courseId);
    const locale = localeOf(ctx);
    const { course, lessons } = await deps.db.run({ kind: 'system' }, (tx) => repo.outlineLessons(tx, courseId, locale));
    if (!course) throw problems.notFound();
    return ok(toOutline(locale, course, lessons), { ...PUBLIC_HEADERS, 'content-language': locale });
  };

  const getLesson: ContentHandler<{ courseId: string; lessonId: string }> = async (request, ctx, { courseId, lessonId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    requireIds(courseId, lessonId);
    const locale = localeOf(ctx);
    const lesson = await deps.db.run(actor, async (tx) => {
      const row = await repo.publishedLesson(tx, courseId, lessonId, locale);
      if (!row) throw problems.notFound();
      if (row.premium) await requirePremium(tx, identity.qmathUserId);
      return row;
    });
    return ok(toLesson(lesson), { ...PRIVATE_HEADERS, 'content-language': locale });
  };

  const listLessonExercises: ContentHandler<{ lessonId: string }> = async (request, ctx, { lessonId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    requireIds(lessonId);
    const locale = localeOf(ctx);
    const rows = await deps.db.run(actor, async (tx) => {
      const lesson = await repo.publishedLesson(tx, undefined, lessonId, locale);
      if (!lesson) throw problems.notFound();
      if (lesson.premium) await requirePremium(tx, identity.qmathUserId);
      const premium = lesson.premium || tierOf(await repo.entitlementOf(tx, identity.qmathUserId)) === 'premium';
      return repo.publishedExercises(tx, lesson.course_id, lessonId, locale, premium);
    });
    return ok({ items: rows.map(toExercise) }, { ...PRIVATE_HEADERS, 'content-language': locale });
  };

  const listExercises: ContentHandler = async (request, ctx) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',');
    if (ids.length > MAX_EXERCISE_IDS || !ids.every(isId)) {
      throw problems.validationFailed([{ path: 'ids', message: `must be 1 to ${MAX_EXERCISE_IDS} exercise IDs, separated by commas` }]);
    }
    const locale = localeOf(ctx);
    const rows = await deps.db.run(actor, async (tx) =>
      repo.publishedExercisesById(tx, ids, locale, tierOf(await repo.entitlementOf(tx, identity.qmathUserId)) === 'premium'),
    );
    return ok({ items: rows.map(toExercise) }, { ...PRIVATE_HEADERS, 'content-language': locale });
  };

  const getAccess: ContentHandler = async (request) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    const [key] = deps.entitlementKeys();
    if (!usableEntitlementKey(key)) throw problems.dependencyUnavailable();
    const tier = await deps.db.run(actor, async (tx) => tierOf(await repo.entitlementOf(tx, identity.qmathUserId)));
    return { status: 204, headers: PRIVATE_HEADERS, cookies: [entitlementSetCookie(signEntitlement(tier, key, now()))] };
  };

  const putLessonProgress: ContentHandler<{ lessonId: string }> = async (request, ctx, { lessonId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    requireIds(lessonId);
    const raw = await readBody(request, ctx);
    const update = parseProgressUpdate(parseJsonBody(raw));
    const idempotencyKey = readIdempotencyKey(ctx.headers, false);
    const locale = localeOf(ctx);

    const record = (): Promise<HttpResult> =>
      deps.db.run(actor, async (tx) => {
        const lesson = await repo.lessonForProgress(tx, lessonId);
        if (!lesson) throw problems.notFound();
        const row = await repo.upsertProgress(tx, { userId: identity.qmathUserId, tenantId: identity.tenant, lessonId, ...update });
        if (row.first_completion) {
          const completedAt = new Date(row.first_completed_at ?? now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
          const envelope = buildEnvelope(
            MODULE,
            'lesson.completed',
            {
              userId: identity.qmathUserId,
              courseId: row.course_id,
              lessonId,
              topicIds: lesson.topic_ids,
              timeSpentSec: row.time_spent_sec,
              completedAt,
              locale,
            },
            { correlationId: ctx.correlationId },
          );
          await writeOutbox(tx, MODULE, envelope);
        }
        return ok(
          {
            lessonId,
            status: row.status,
            timeSpentSec: row.time_spent_sec,
            ...(row.last_section === null ? {} : { lastSection: row.last_section }),
            updatedAt: new Date(row.updated_at).toISOString(),
          },
          PRIVATE_HEADERS,
        );
      });

    return idempotencyKey === undefined
      ? record()
      : deps.idempotency({ scope: identity.qmathUserId, key: idempotencyKey, bodyHash: hashBody(raw) }, record);
  };

  const listProgress: ContentHandler = async (request) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    const rows = await deps.db.run(actor, (tx) => repo.courseProgress(tx, identity.qmathUserId));
    const items = rows.map((r) => ({
      courseId: r.course_id,
      lessonsCompleted: r.lessons_completed,
      lessonsTotal: r.lessons_total,
      lastActivityAt: new Date(r.last_activity_at).toISOString(),
    }));
    return ok({ items }, PRIVATE_HEADERS);
  };

  const getCourseProgress: ContentHandler<{ courseId: string }> = async (request, _ctx, { courseId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request);
    requireIds(courseId);
    const rows = await deps.db.run(actor, async (tx) => {
      if (!(await repo.courseExists(tx, courseId))) throw problems.notFound();
      return repo.lessonProgress(tx, identity.qmathUserId, courseId);
    });
    const lessons = rows.map((r) => ({
      lessonId: r.lesson_id,
      status: r.status,
      timeSpentSec: r.time_spent_sec,
      ...(r.last_section === null ? {} : { lastSection: r.last_section }),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
    return ok({ courseId, lessons }, PRIVATE_HEADERS);
  };

  const toNote = (lessonId: string, row: notes.NoteRow | undefined) => ({
    lessonId,
    text: row?.note ?? '',
    version: row?.note_version ?? null,
    bookmarked: row?.bookmarked ?? false,
  });

  const listNotes: ContentHandler = async (request, ctx) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    const { cursor, limit } = parsePageParams(new URL(request.url).searchParams);
    if (cursor && !(typeof cursor['at'] === 'string' && /^\d{1,16}$/.test(cursor['at']) && typeof cursor['id'] === 'string' && isId(cursor['id']))) {
      throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
    }
    const locale = localeOf(ctx);
    const rows = await deps.db.run(actor, (tx) => notes.listNotes(tx, identity.qmathUserId, locale, cursor, limit));
    const page = buildPage(rows, limit, (r) => ({ at: r.at, id: r.lesson_id }));
    const items = page.items.map((r) => ({ ...toNote(r.lesson_id, r), courseId: r.course_id, courseTitle: r.course_title, lessonTitle: r.lesson_title }));
    return ok({ items, nextCursor: page.nextCursor }, { ...PRIVATE_HEADERS, 'content-language': locale });
  };

  const getLessonNote: ContentHandler<{ lessonId: string }> = async (request, ctx, { lessonId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    requireIds(lessonId);
    const row = await deps.db.run(actor, async (tx) => {
      const own = await notes.noteOf(tx, identity.qmathUserId, lessonId);
      // A note the student has stays readable; without one the lesson must exist.
      if (!own && !(await repo.lessonForProgress(tx, lessonId))) throw problems.notFound();
      return own;
    });
    return ok(toNote(lessonId, row), PRIVATE_HEADERS);
  };

  /**
   * One change of the student's row. A new row needs a published lesson; what the student already has stays theirs to
   * change. `Idempotency-Key` is ignored: a repeat changes nothing, and the stored response would be a second copy of the note.
   */
  async function changeNote(request: Request, ctx: ApiContext, lessonId: string, change: (body: unknown) => (row: notes.NoteRow) => notes.NoteRow): Promise<HttpResult> {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    requireIds(lessonId);
    const next = change(parseJsonBody(await readBody(request, ctx)));
    const userId = identity.qmathUserId;
    const saved = await deps.db.run(actor, async (tx) => {
      if (await notes.lockNotes(tx, userId)) throw problems.unauthenticated();
      const before = await notes.noteOf(tx, userId, lessonId);
      const row = before ?? { note: '', note_version: null, bookmarked: false };
      const after = next(row);
      if (after === row) return row;
      if (!before && !(await repo.lessonForProgress(tx, lessonId))) throw problems.notFound();
      await notes.saveNote(tx, { userId, tenantId: identity.tenant, lessonId, ...after });
      return after;
    });
    return ok(toNote(lessonId, saved), PRIVATE_HEADERS);
  }

  const putLessonNote: ContentHandler<{ lessonId: string }> = (request, ctx, { lessonId }) =>
    changeNote(request, ctx, lessonId, (body) => {
      const { text, version } = parseNoteUpdate(body);
      return (row) => {
        // The same text again, for example after a lost response, is saved already.
        if (row.note === text) return row;
        if (row.note_version !== version) throw problems.conflict({ detail: 'The note has changed since it was read' });
        return { ...row, note: text, note_version: text === '' ? null : ulid() };
      };
    });

  const putLessonBookmark: ContentHandler<{ lessonId: string }> = (request, ctx, { lessonId }) =>
    changeNote(request, ctx, lessonId, (body) => {
      const bookmarked = parseBookmarkUpdate(body);
      return (row) => (row.bookmarked === bookmarked ? row : { ...row, bookmarked });
    });

  const getHealth: ContentHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run({ kind: 'system' }, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return ok({ status: 'ok', module: MODULE, version: deps.version }, PUBLIC_HEADERS);
  };

  return { listCourses, getCourseOutline, getLesson, listLessonExercises, listExercises, getAccess, putLessonProgress, listProgress, getCourseProgress, listNotes, getLessonNote, putLessonNote, putLessonBookmark, getHealth };
}

export type ContentApi = ReturnType<typeof createContentApi>;
