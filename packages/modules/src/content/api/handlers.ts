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
import type { CursorKey, HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { toCatalog, toExercise, toLesson, toOutline } from '../domain/catalog.js';
import type { Locale } from '../domain/catalog.js';
import { entitlementSetCookie, signEntitlement, tierOf, usableEntitlementKey } from '../domain/entitlement.js';
import { isBookId, isMarkId, MARK_KINDS, MAX_MARKS, MAX_MARKS_PER_BOOK, MAX_POSITIONS, parseMarkUpdate, parsePositionUpdate } from '../domain/mark.js';
import type { NewMark } from '../domain/mark.js';
import { parseBookmarkUpdate, parseNoteUpdate } from '../domain/note.js';
import { isId, parseProgressUpdate } from '../domain/progress.js';
import * as repo from '../repo/content-repo.js';
import * as marks from '../repo/marks-repo.js';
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

/** The cursor of a list in the order of its last change. */
function requireTimeCursor(cursor: CursorKey | undefined): void {
  if (cursor && !(typeof cursor['at'] === 'string' && /^\d{1,16}$/.test(cursor['at']) && typeof cursor['id'] === 'string' && isId(cursor['id']))) {
    throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
  }
}

/** `reason` tells the page what to do. Neither text says a word of a comment or a quote. */
const markConflict = (reason: 'COMMENT_CHANGED' | 'ID_USED', detail: string) => problems.conflict({ detail, extra: { reason } });
const limitReached = (reason: 'MARK_LIMIT' | 'POSITION_LIMIT', limit: number, message: { en: string; sv: string }) =>
  problems.conflict({ detail: 'The student has reached a limit', message, extra: { reason, limit } });
const commentChanged = () => markConflict('COMMENT_CHANGED', 'The comment has changed since it was read');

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
    requireTimeCursor(cursor);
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

  const toMark = (row: marks.MarkRow) => ({
    annotationId: row.id,
    kind: row.kind,
    bookId: row.book_id,
    edition: row.edition,
    sectionId: row.section_id,
    startBlock: row.start_block,
    startOffset: row.start_offset,
    endBlock: row.end_block,
    endOffset: row.end_offset,
    quote: row.quote,
    colour: row.colour,
    comment: row.comment,
    version: row.comment_version,
  });

  const listAnnotations: ContentHandler = async (request, ctx) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    const query = new URL(request.url).searchParams;
    const { cursor, limit } = parsePageParams(query);
    requireTimeCursor(cursor);
    const filter = { bookId: query.get('bookId'), sectionId: query.get('sectionId'), kind: query.get('kind') };
    const errors: { path: string; message: string }[] = [];
    if (filter.bookId !== null && !isBookId(filter.bookId)) errors.push({ path: 'bookId', message: 'Must be the ID of a book' });
    if (filter.sectionId !== null && !(isBookId(filter.sectionId) && filter.bookId !== null)) {
      errors.push({ path: 'sectionId', message: 'Must be the ID of a section, together with bookId' });
    }
    if (filter.kind !== null && !(MARK_KINDS as readonly string[]).includes(filter.kind)) errors.push({ path: 'kind', message: `Must be one of ${MARK_KINDS.join(', ')}` });
    if (errors.length > 0) throw problems.validationFailed(errors);
    const rows = await deps.db.run(actor, (tx) => marks.listMarks(tx, identity.qmathUserId, filter, cursor, limit));
    const page = buildPage(rows, limit, (r) => ({ at: r.at, id: r.id }));
    return ok({ items: page.items.map(toMark), nextCursor: page.nextCursor }, PRIVATE_HEADERS);
  };

  /** A repeat gives the mark as it is now, so a late one never takes back a colour or a comment that came after it. */
  async function createMark(tx: Sql, identity: StudentIdentity, id: string, mark: NewMark): Promise<marks.MarkRow> {
    const userId = identity.qmathUserId;
    const before = await marks.markOf(tx, userId, id);
    if (before) {
      const samePlace = (Object.keys(mark) as (keyof NewMark)[]).every((key) => key === 'colour' || before[key] === mark[key]);
      if (!samePlace) throw markConflict('ID_USED', 'The student has another mark with this ID');
      return before;
    }
    if (mark.kind === 'bookmark') {
      const bookmark = await marks.bookmarkOf(tx, userId, mark.book_id, mark.section_id);
      if (bookmark) return bookmark;
    }
    const count = await marks.countMarks(tx, userId, mark.book_id);
    if (count.in_book >= MAX_MARKS_PER_BOOK) {
      throw limitReached('MARK_LIMIT', MAX_MARKS_PER_BOOK, {
        en: 'You have 2,000 marks in this book, which is the most it can hold. Remove one to add another.',
        sv: 'Du har 2 000 markeringar i den här boken, och fler ryms inte. Ta bort en för att lägga till en ny.',
      });
    }
    if (count.total >= MAX_MARKS) {
      throw limitReached('MARK_LIMIT', MAX_MARKS, {
        en: 'You have 20,000 marks in all your books, which is the most you can have. Remove one to add another.',
        sv: 'Du har 20 000 markeringar i alla dina böcker, och fler ryms inte. Ta bort en för att lägga till en ny.',
      });
    }
    await marks.insertMark(tx, { userId, tenantId: identity.tenant, id, mark });
    return { ...mark, id, comment: '', comment_version: null };
  }

  /** `Idempotency-Key` is ignored, as for the notes: a repeat changes nothing, and the stored response would be a copy of the text. */
  const putAnnotation: ContentHandler<{ annotationId: string }> = async (request, ctx, { annotationId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    if (!isMarkId(annotationId)) throw problems.notFound();
    const update = parseMarkUpdate(parseJsonBody(await readBody(request, ctx)));
    const saved = await deps.db.run(actor, async (tx) => {
      if (await notes.lockNotes(tx, identity.qmathUserId)) throw problems.unauthenticated();
      if (update.type === 'create') return createMark(tx, identity, annotationId, update.mark);
      const before = await marks.markOf(tx, identity.qmathUserId, annotationId);
      if (!before) throw problems.notFound();
      if (before.kind === 'bookmark') throw problems.validationFailed([{ path: update.type, message: 'A bookmark has none' }]);
      if (update.type === 'colour' ? before.colour === update.colour : before.comment === update.text) return before;
      if (update.type === 'comment' && before.comment_version !== update.version) throw commentChanged();
      const after: marks.MarkRow =
        update.type === 'colour'
          ? { ...before, colour: update.colour }
          : { ...before, comment: update.text, comment_version: update.text === '' ? null : ulid() };
      await marks.updateMark(tx, identity.qmathUserId, after);
      return after;
    });
    return ok(toMark(saved), PRIVATE_HEADERS);
  };

  /** `?version=` is that of the comment that goes with the mark: a comment the student has not seen is not deleted. */
  const deleteAnnotation: ContentHandler<{ annotationId: string }> = async (request, ctx, { annotationId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    if (!isMarkId(annotationId)) throw problems.notFound();
    const version = new URL(request.url).searchParams.get('version');
    await deps.db.run(actor, async (tx) => {
      if (await notes.lockNotes(tx, identity.qmathUserId)) throw problems.unauthenticated();
      const before = await marks.markOf(tx, identity.qmathUserId, annotationId);
      if (!before) return;
      if (before.comment_version !== null && before.comment_version !== version) throw commentChanged();
      await marks.deleteMark(tx, identity.qmathUserId, annotationId);
    });
    return { status: 204, headers: PRIVATE_HEADERS };
  };

  const getReadingPosition: ContentHandler<{ bookId: string }> = async (request, ctx, { bookId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    if (!isBookId(bookId)) throw problems.notFound();
    const sectionId = await deps.db.run(actor, (tx) => marks.positionOf(tx, identity.qmathUserId, bookId));
    return ok({ bookId, sectionId }, PRIVATE_HEADERS);
  };

  const putReadingPosition: ContentHandler<{ bookId: string }> = async (request, ctx, { bookId }) => {
    await guard(request);
    const { identity, actor } = await authenticate(request, ctx.headers[PAGE_OWNER_HEADER]);
    if (!isBookId(bookId)) throw problems.notFound();
    const sectionId = parsePositionUpdate(parseJsonBody(await readBody(request, ctx)));
    await deps.db.run(actor, async (tx) => {
      if (await notes.lockNotes(tx, identity.qmathUserId)) throw problems.unauthenticated();
      if ((await marks.positionOf(tx, identity.qmathUserId, bookId)) === null && (await marks.countPositions(tx, identity.qmathUserId)) >= MAX_POSITIONS) {
        throw limitReached('POSITION_LIMIT', MAX_POSITIONS, {
          en: 'Your place is saved in 200 books, which is the most we can keep. Your place in this book is not saved.',
          sv: 'Din plats är sparad i 200 böcker, och fler kan vi inte spara. Din plats i den här boken sparas inte.',
        });
      }
      await marks.savePosition(tx, { userId: identity.qmathUserId, tenantId: identity.tenant, bookId, sectionId });
    });
    return ok({ bookId, sectionId }, PRIVATE_HEADERS);
  };

  const getHealth: ContentHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run({ kind: 'system' }, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return ok({ status: 'ok', module: MODULE, version: deps.version }, PUBLIC_HEADERS);
  };

  return { listCourses, getCourseOutline, getLesson, listLessonExercises, listExercises, getAccess, putLessonProgress, listProgress, getCourseProgress, listNotes, getLessonNote, putLessonNote, putLessonBookmark, listAnnotations, putAnnotation, deleteAnnotation, getReadingPosition, putReadingPosition, getHealth };
}

export type ContentApi = ReturnType<typeof createContentApi>;
