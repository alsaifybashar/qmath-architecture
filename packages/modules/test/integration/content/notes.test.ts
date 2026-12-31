import { problems, ulid, type HttpResult } from '@qmath/server';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contractErrors } from '../../../src/content/api/contract.test-helper.js';
import { createContentApi, type ContentHandler } from '../../../src/content/api/handlers.js';
import { contentPrivacy } from '../../../src/content/events/privacy.js';
import { contentMaintenance } from '../../../src/content/ops/index.js';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { eraseEventTraces } from '@qmath/events';
import { rolledBackContentDb } from './rolled-back-db.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];

const api = (db: ModuleDb) =>
  createContentApi({
    db,
    maintenance: contentMaintenance(db),
    idempotency: () => Promise.reject(new Error('notes keep no idempotent response')),
    // The token is the student's ID.
    verifyToken: async (token) => {
      if (!token) throw problems.unauthenticated();
      return { role: 'authenticated', 'qm:uid': token, 'qm:tenant': 'b2c' };
    },
    accessToken: async (request) => request.headers.get('authorization') ?? undefined,
    entitlementKeys: () => [],
    configured: () => true,
    version: 'it',
  });

async function call<P>(handler: ContentHandler<P>, student: string, params: P, body?: object, query = '', locale = 'en', pageOwner = student, method = body ? 'PUT' : 'GET'): Promise<HttpResult & { code?: string }> {
  const request = new Request(`https://qmath.invalid/api/content/v1/notes${query}`, {
    method,
    headers: { authorization: student },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    return await handler(request, { correlationId: 'corr-notes-it-0001', headers: { 'accept-language': locale, 'x-qmath-page-owner': pageOwner } }, params);
  } catch (error) {
    const { code, status } = error as { code?: string; status?: number };
    if (code === undefined || status === undefined) throw error;
    return { status, code };
  }
}

/** A course with published English lessons. */
async function course(owner: pg.Client, lessons: { id: string; premium?: boolean }[]): Promise<string> {
  const courseId = ulid();
  await owner.query(`insert into content.courses (id, slug, title, created_by) values ($1, $2, '{"en": "Algebra", "sv": "Algebra (sv)"}', $3)`, [courseId, `notes-${courseId.toLowerCase()}`, ulid()]);
  for (const { id, premium = false } of lessons) {
    await owner.query(
      `insert into content.items (id, course_id, item_type, created_by, premium, published_version, published_version_en) values ($1, $2, 'lesson', $3, $4, 1, 1)`,
      [id, courseId, ulid(), premium],
    );
    await owner.query(
      `insert into content.item_versions (item_id, version, locale, status, body, content_hash, author_id, reviewer_id, published_at)
       values ($1, 1, 'en', 'published', $2, repeat('a', 64), $3, $4, now())`,
      [id, JSON.stringify({ title: `Lesson ${id}`, markdown: 'The text of the lesson' }), ulid(), ulid()],
    );
  }
  return courseId;
}

const highlight = {
  kind: 'highlight', bookId: 'ula', edition: '2026.1', sectionId: 'sec-1', startBlock: 'p-9', startOffset: 7, endBlock: 'p-1', endOffset: 0, quote: 'the vectors \uFFFC <b>and</b>', colour: 'important',
};
const bookmark = { kind: 'bookmark', bookId: 'ula', edition: '2026.1', sectionId: 'sec-1' };

type Mark = { annotationId: string; colour: string | null; comment: string; version: string | null };
type Note = { text: string; version: string | null; bookmarked: boolean };
type Page = { items: (Note & { lessonId: string; lessonTitle: string | null; courseTitle: string })[]; nextCursor: string | null };

describe.skipIf(url === undefined)('notes, and marks in books, against Postgres', () => {
  let ctx: Awaited<ReturnType<typeof rolledBackContentDb>>;
  const [A, B] = [ulid(), ulid()];
  beforeEach(async () => void (ctx = await rolledBackContentDb(url as string)));
  afterEach(async () => ctx.rollback());

  it('keeps the note and the bookmark of a lesson, for its own student only', async () => {
    const lessonId = ulid();
    await course(ctx.owner, [{ id: lessonId }]);
    const { putLessonNote, putLessonBookmark, getLessonNote, listNotes } = api(ctx.db);
    const text = '# Not a heading\n<script>alert(1)</script> $x$ å';
    const saved = (await call(putLessonNote, A, { lessonId }, { text, version: null })).body as Note;
    await call(putLessonBookmark, A, { lessonId }, { bookmarked: true });
    const read = await call(getLessonNote, A, { lessonId });
    expect(contractErrors('LessonNote', read.body)).toEqual([]);
    expect(read.body).toEqual({ lessonId, text, version: saved.version, bookmarked: true });

    expect((await call(getLessonNote, B, { lessonId })).body).toEqual({ lessonId, text: '', version: null, bookmarked: false });
    expect(((await call(listNotes, B, undefined)).body as Page).items).toEqual([]);
    // B's own note in the same lesson does not touch A's.
    await call(putLessonNote, B, { lessonId }, { text: 'B', version: null });
    expect((await call(getLessonNote, A, { lessonId })).body).toEqual(read.body);
  });

  it.each([undefined, "B's own"])("a page of A neither reads nor changes anything on B's account (B has %s)", async (own) => {
    const lessonId = ulid();
    await course(ctx.owner, [{ id: lessonId }]);
    const { putLessonNote, putLessonBookmark, getLessonNote, listNotes } = api(ctx.db);
    if (own !== undefined) await call(putLessonNote, B, { lessonId }, { text: own, version: null });
    const before = (await call(getLessonNote, B, { lessonId })).body as Note;
    const answers = [
      await call(putLessonNote, B, { lessonId }, { text: "A's", version: before.version }, '', 'en', A),
      await call(putLessonBookmark, B, { lessonId }, { bookmarked: true }, '', 'en', A),
      await call(getLessonNote, B, { lessonId }, undefined, '', 'en', A),
      await call(listNotes, B, undefined, undefined, '', 'en', A),
    ];
    expect(answers).toEqual(Array(4).fill({ status: 401, code: 'UNAUTHENTICATED' }));
    expect((await call(getLessonNote, B, { lessonId })).body).toEqual(before);
  });

  it('never overwrites a text that the student has not seen, also when the note was removed and written again', async () => {
    const lessonId = ulid();
    await course(ctx.owner, [{ id: lessonId }]);
    const { putLessonNote, getLessonNote } = api(ctx.db);
    const save = (text: string, version: string | null) => call(putLessonNote, A, { lessonId }, { text, version });
    const first = ((await save('One', null)).body as Note).version;
    expect(await save('Other tab, opened before', null)).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect((await save('', first)).body).toMatchObject({ text: '', version: null });
    expect((await ctx.owner.query('select 1 from content.lesson_notes where user_id = $1', [A])).rows).toEqual([]);
    const second = ((await save('Two', null)).body as Note).version;
    expect(await save('Written on One', first)).toMatchObject({ status: 409 });
    expect((await save('Two', first)).body).toMatchObject({ version: second });
    expect((await call(getLessonNote, A, { lessonId })).body).toMatchObject({ text: 'Two', version: second });
  });

  it('lists everything in pages, last changed first, and keeps the notes of lessons that are gone or premium', async () => {
    const lessons = [ulid(), ulid(), ulid()] as [string, string, string];
    await course(ctx.owner, [{ id: lessons[0] }, { id: lessons[1], premium: true }, { id: lessons[2] }]);
    const { putLessonNote, getLessonNote, listNotes } = api(ctx.db);
    for (const lessonId of lessons) await call(putLessonNote, A, { lessonId }, { text: `Note ${lessonId}`, version: null });
    // One transaction has one now(); microseconds apart, which a JavaScript date does not hold.
    await ctx.owner.query('alter table content.lesson_notes disable trigger lesson_notes_updated_at');
    for (const [i, id] of lessons.entries()) await ctx.owner.query(`update content.lesson_notes set updated_at = '2027-01-01T00:00:00.123450Z'::timestamptz + $2 * interval '1 microsecond' where lesson_id = $1`, [id, i]);
    await ctx.owner.query('alter table content.lesson_notes enable trigger lesson_notes_updated_at');
    await ctx.owner.query('update content.items set unpublished_at = now(), published_version = null, published_version_en = null where id = $1', [lessons[0]]);

    const seen: Page['items'] = [];
    let cursor: string | null = null;
    do {
      const page: HttpResult = await call(listNotes, A, undefined, undefined, `?limit=1${cursor === null ? '' : `&cursor=${cursor}`}`);
      expect(contractErrors('LessonNotePage', page.body)).toEqual([]);
      seen.push(...(page.body as Page).items);
      cursor = (page.body as Page).nextCursor;
    } while (cursor !== null);
    expect(seen.map((n) => [n.lessonId, n.lessonTitle])).toEqual([[lessons[2], `Lesson ${lessons[2]}`], [lessons[1], `Lesson ${lessons[1]}`], [lessons[0], null]]);
    expect(seen.every((n) => n.text === `Note ${n.lessonId}`)).toBe(true);
    expect(JSON.stringify(seen)).not.toContain('The text of the lesson');
    const swedish = (await call(listNotes, A, undefined, undefined, '', 'sv')).body as Page;
    expect(swedish.items.map((n) => [n.courseTitle, n.lessonTitle])).toEqual(Array(3).fill(['Algebra (sv)', null]));

    // The student can still change the note of a lesson that is gone, and it is in the export.
    const old = seen[2] as Page['items'][number];
    expect((await call(putLessonNote, A, { lessonId: old.lessonId }, { text: 'Changed', version: old.version })).status).toBe(200);
    const part = (await ctx.db.run({ kind: 'system' }, (tx) => contentPrivacy.export(tx, A))) as unknown as { notes: { lesson_id: string; note: string }[] };
    expect(part.notes).toHaveLength(3);
    expect(part.notes.find((n) => n.lesson_id === old.lessonId)?.note).toBe('Changed');
    expect(await call(putLessonNote, B, { lessonId: old.lessonId }, { text: 'New', version: null })).toMatchObject({ code: 'NOT_FOUND' });
    // A removal can be repeated, though there is no row and no published lesson any more.
    const { version } = (await call(getLessonNote, A, { lessonId: old.lessonId })).body as Note;
    for (let i = 0; i < 2; i++) expect(await call(putLessonNote, A, { lessonId: old.lessonId }, { text: '', version })).toMatchObject({ status: 200, body: { text: '', version: null } });
  });

  it("keeps marks and positions for their own student only, and says nothing about another's", async () => {
    const { putAnnotation, deleteAnnotation, listAnnotations, putReadingPosition, getReadingPosition } = api(ctx.db);
    const annotationId = ulid();
    const list = async (student: string, query = '') => ((await call(listAnnotations, student, undefined, undefined, query)).body as { items: Mark[] }).items;
    const made = (await call(putAnnotation, A, { annotationId }, highlight)).body as Mark;
    expect(contractErrors('Annotation', made)).toEqual([]);
    const commented = (await call(putAnnotation, A, { annotationId }, { comment: "A's", version: null })).body as Mark;
    await call(putReadingPosition, A, { bookId: 'ula' }, { sectionId: 'sec-1' });

    const unknown = ulid();
    for (const body of [{ colour: 'learned' }, { comment: 'B', version: commented.version }]) {
      expect(await call(putAnnotation, B, { annotationId }, body)).toEqual(await call(putAnnotation, B, { annotationId: unknown }, body));
    }
    expect(await call(deleteAnnotation, B, { annotationId }, undefined, '', 'en', B, 'DELETE')).toMatchObject({ status: 204 });
    expect((await call(getReadingPosition, B, { bookId: 'ula' })).body).toEqual({ bookId: 'ula', sectionId: null });
    expect(await list(B)).toEqual([]);
    // B can even use the same ID: it makes a mark of B's own.
    expect((await call(putAnnotation, B, { annotationId }, { ...highlight, quote: "B's" })).body).toMatchObject({ annotationId, quote: "B's", comment: '' });
    expect(await call(deleteAnnotation, B, { annotationId }, undefined, '', 'en', B, 'DELETE')).toMatchObject({ status: 204 });
    expect(await list(A)).toEqual([commented]);
    expect((await call(getReadingPosition, A, { bookId: 'ula' })).body).toEqual({ bookId: 'ula', sectionId: 'sec-1' });
  });

  it('keeps a colour from one device and a comment from another, and an old version gets 409', async () => {
    const { putAnnotation, deleteAnnotation, listAnnotations } = api(ctx.db);
    const annotationId = ulid();
    const put = (body: object) => call(putAnnotation, A, { annotationId }, body);
    const remove = (query: string) => call(deleteAnnotation, A, { annotationId }, undefined, query, 'en', A, 'DELETE');
    await put(highlight);
    const first = ((await put({ comment: 'One', version: null })).body as Mark).version;
    expect((await put({ colour: 'learned' })).body).toMatchObject({ colour: 'learned', comment: 'One', version: first });
    const second = ((await put({ comment: 'Two', version: first })).body as Mark).version;
    for (const answer of [await put({ comment: 'Late', version: first }), await remove(`?version=${first}`), await remove('')]) expect(answer).toMatchObject({ status: 409, code: 'CONFLICT' });

    // Repeats, the first request included, change nothing, not even the time.
    const row = async () => (await ctx.owner.query('select *, xmin::text from content.book_annotations where user_id = $1', [A])).rows;
    const before = await row();
    for (const body of [highlight, { colour: 'learned' }, { comment: 'Two', version: first }]) {
      expect((await put(body)).body).toMatchObject({ colour: 'learned', comment: 'Two', version: second });
    }
    expect(await row()).toEqual(before);
    expect(((await call(listAnnotations, A, undefined)).body as { items: Mark[] }).items).toHaveLength(1);
    for (let i = 0; i < 2; i++) expect(await remove(`?version=${second}`)).toMatchObject({ status: 204 });
    expect(await row()).toEqual([]);
  });

  it('takes a repeat of a text that was cut within a character as the same text', async () => {
    const { putAnnotation, putLessonNote } = api(ctx.db);
    const [annotationId, lessonId] = [ulid(), ulid()];
    await course(ctx.owner, [{ id: lessonId }]);
    const half = 'cut \ud835';
    for (let i = 0; i < 2; i++) {
      expect(await call(putAnnotation, A, { annotationId }, { ...highlight, quote: half })).toMatchObject({ status: 200, body: { quote: 'cut \ufffd' } });
    }
    for (let i = 0; i < 2; i++) expect(await call(putAnnotation, A, { annotationId }, { comment: half, version: null })).toMatchObject({ status: 200, body: { comment: 'cut \ufffd' } });
    for (let i = 0; i < 2; i++) expect(await call(putLessonNote, A, { lessonId }, { text: half, version: null })).toMatchObject({ status: 200, body: { text: 'cut \ufffd' } });
  });

  it('stops at 20,000 marks over all books and at 200 positions, and still moves a position that is kept', async () => {
    const { putAnnotation, putReadingPosition } = api(ctx.db);
    await ctx.owner.query(
      `insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind)
       select $1, '01JMARK' || lpad(n::text, 19, '0'), 'b' || n % 20, '1', 'sec-' || n, 'bookmark' from generate_series(1, 20000) n`,
      [A],
    );
    expect(await call(putAnnotation, A, { annotationId: ulid() }, highlight)).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await call(putAnnotation, B, { annotationId: ulid() }, highlight)).toMatchObject({ status: 200 });
    await ctx.owner.query(`insert into content.book_positions (user_id, book_id, section_id) select $1, 'b' || n, 'sec-1' from generate_series(1, 200) n`, [A]);
    expect(await call(putReadingPosition, A, { bookId: 'ula' }, { sectionId: 'sec-1' })).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await call(putReadingPosition, A, { bookId: 'b1' }, { sectionId: 'sec-2' })).toMatchObject({ status: 200, body: { sectionId: 'sec-2' } });
  });

  it('has one bookmark per section, at most 2,000 marks per book, and the last section read', async () => {
    const { putAnnotation, putReadingPosition } = api(ctx.db);
    const first = ulid();
    await call(putAnnotation, A, { annotationId: first }, bookmark);
    expect((await call(putAnnotation, A, { annotationId: ulid() }, { ...bookmark, edition: '2027' })).body).toMatchObject({ annotationId: first });
    await ctx.owner.query(
      `insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind)
       select $1, '01JMARK' || lpad(n::text, 19, '0'), 'ula', '2026.1', 'sec-x' || n, 'bookmark' from generate_series(1, 1999) n`,
      [A],
    );
    expect(await call(putAnnotation, A, { annotationId: ulid() }, highlight)).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await call(putAnnotation, A, { annotationId: first }, bookmark)).toMatchObject({ status: 200 });
    expect(await call(putAnnotation, A, { annotationId: ulid() }, { ...highlight, bookId: 'other' })).toMatchObject({ status: 200 });

    const position = async () => (await ctx.owner.query('select section_id, xmin::text from content.book_positions where user_id = $1', [A])).rows;
    await call(putReadingPosition, A, { bookId: 'ula' }, { sectionId: 'sec-1' });
    const before = await position();
    await call(putReadingPosition, A, { bookId: 'ula' }, { sectionId: 'sec-1' });
    expect(await position()).toEqual(before);
    await call(putReadingPosition, A, { bookId: 'ula' }, { sectionId: 'sec-2' });
    expect(await position()).toMatchObject([{ section_id: 'sec-2' }]);
  });

  it('lists marks in pages with the filters, and exports every mark and position', async () => {
    const { putAnnotation, listAnnotations, putReadingPosition } = api(ctx.db);
    const ids = Array.from({ length: 3 }, () => ulid());
    for (const [i, annotationId] of ids.entries()) await call(putAnnotation, A, { annotationId }, { ...highlight, sectionId: `sec-${i}` });
    await call(putAnnotation, A, { annotationId: ids[0] as string }, { comment: 'Ask <b>this</b>', version: null });
    await call(putAnnotation, A, { annotationId: ulid() }, { ...bookmark, sectionId: 'sec-0' });
    await call(putAnnotation, A, { annotationId: ulid() }, { ...highlight, bookId: 'other' });
    for (const bookId of ['ula', 'other']) await call(putReadingPosition, A, { bookId }, { sectionId: 'sec-1' });
    // Microseconds apart, like the notes above.
    await ctx.owner.query('alter table content.book_annotations disable trigger book_annotations_updated_at');
    for (const [i, id] of ids.entries()) await ctx.owner.query(`update content.book_annotations set updated_at = '2027-01-01T00:00:00.123450Z'::timestamptz + $2 * interval '1 microsecond' where id = $1`, [id, i]);
    await ctx.owner.query('alter table content.book_annotations enable trigger book_annotations_updated_at');

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: HttpResult = await call(listAnnotations, A, undefined, undefined, `?bookId=ula&kind=highlight&limit=1${cursor === null ? '' : `&cursor=${cursor}`}`);
      expect(contractErrors('AnnotationPage', page.body)).toEqual([]);
      const body = page.body as { items: Mark[]; nextCursor: string | null };
      seen.push(...body.items.map((m) => m.annotationId));
      cursor = body.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual([...ids].reverse());
    const count = async (query: string) => ((await call(listAnnotations, A, undefined, undefined, query)).body as { items: Mark[] }).items.length;
    expect([await count(''), await count('?bookId=ula&sectionId=sec-0'), await count('?kind=bookmark'), await count('?bookId=unknown')]).toEqual([5, 2, 1, 0]);

    await call(putAnnotation, B, { annotationId: ulid() }, highlight);
    const part = (await ctx.db.run({ kind: 'system' }, (tx) => contentPrivacy.export(tx, A))) as unknown as { bookAnnotations: Record<string, unknown>[]; bookPositions: object[] };
    expect(part.bookAnnotations).toHaveLength(5);
    expect(part.bookAnnotations.find((m) => m['id'] === ids[0])).toMatchObject({ book_id: 'ula', section_id: 'sec-0', quote: highlight.quote, colour: 'important', comment: 'Ask <b>this</b>' });
    expect(part.bookPositions).toMatchObject([{ book_id: 'other', section_id: 'sec-1' }, { book_id: 'ula', section_id: 'sec-1' }]);
  });

  // Two connections, so these rows are committed. The IDs are new each time, and everything is deleted again.
  it.each(['save first', 'erasure first'].flatMap((order) => (['note', 'mark', 'position'] as const).map((what) => [order, what] as const)))('leaves nothing behind when a save and the erasure run at once (%s, %s)', async (order, what) => {
    const [student, lessonId] = [ulid(), ulid()];
    const owner = new pg.Client({ connectionString: url });
    await owner.connect();
    const pool = new pg.Pool({ connectionString: url as string, max: 3 });
    const db = createModuleDb('content', { pool });
    const courseId = await course(owner, [{ id: lessonId }]);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    /** The first of the two stops before its commit, until the other one waits for it. */
    const slow: ModuleDb = {
      ...db,
      run: (actor, fn) =>
        db.run(actor, async (tx) => {
          const result = await fn(tx);
          // Not the maintenance check, which is a transaction too.
          if (await locked()) await held;
          return result;
        }),
    };
    const erase = (on: ModuleDb) =>
      on.run({ kind: 'system' }, async (tx) => {
        await contentPrivacy.erase(tx, student);
        await eraseEventTraces(tx, 'content', student);
      });
    const save = (on: ModuleDb) =>
      what === 'note' ? call(api(on).putLessonNote, student, { lessonId }, { text: 'Under way', version: null })
      : what === 'mark' ? call(api(on).putAnnotation, student, { annotationId: ulid() }, highlight)
      : call(api(on).putReadingPosition, student, { bookId: 'ula' }, { sectionId: 'sec-1' });
    const tables = ['lesson_notes', 'book_annotations', 'book_positions'];
    const waiting = async () => (await owner.query("select 1 from pg_locks where locktype = 'advisory' and not granted")).rows.length > 0;
    const locked = async () =>
      (await owner.query(`select 1 from pg_locks where locktype = 'advisory' and granted and ((classid::bigint << 32) | objid::bigint) = hashtextextended('content-notes:' || $1, 0)`, [student])).rows.length > 0;
    try {
      const saveFirst = order === 'save first';
      const first = saveFirst ? save(slow) : erase(slow);
      await expect.poll(locked, { timeout: 10_000 }).toBe(true);
      const second = saveFirst ? erase(db) : save(db);
      await expect.poll(waiting, { timeout: 10_000 }).toBe(true);
      release();
      const results = await Promise.all([first, second]);
      expect(results[saveFirst ? 0 : 1]).toMatchObject({ status: saveFirst ? 200 : 401 });
      for (const table of tables) expect((await owner.query(`select 1 from content.${table} where user_id = $1`, [student])).rows, table).toEqual([]);
    } finally {
      release();
      for (const table of tables) await owner.query(`delete from content.${table} where user_id = $1`, [student]);
      await owner.query('delete from content.tombstones where user_id = $1', [student]);
      await owner.query('delete from content.item_versions where item_id = $1', [lessonId]);
      await owner.query('delete from content.items where id = $1', [lessonId]);
      await owner.query('delete from content.courses where id = $1', [courseId]);
      await owner.end();
      await pool.end();
    }
  }, 60_000);
});
