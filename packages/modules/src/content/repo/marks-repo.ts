import type { Sql } from '@qmath/events';
import type { CursorKey } from '@qmath/server';
import type { Colour, NewMark } from '../domain/mark.js';

export interface MarkRow extends NewMark {
  id: string;
  comment: string;
  comment_version: string | null;
}

export interface MarkListRow extends MarkRow {
  /** `updated_at` in microseconds, as in `NoteListRow`. */
  at: string;
}

export interface MarkFilter {
  bookId: string | null;
  sectionId: string | null;
  kind: string | null;
}

const COLUMNS =
  'id, kind, book_id, edition, section_id, start_block, start_offset, end_block, end_offset, quote, colour, comment, comment_version';

export async function markOf(tx: Sql, userId: string, id: string): Promise<MarkRow | undefined> {
  const { rows } = await tx.query<MarkRow>(`select ${COLUMNS} from content.book_annotations where user_id = $1 and id = $2`, [userId, id]);
  return rows[0];
}

export async function bookmarkOf(tx: Sql, userId: string, bookId: string, sectionId: string): Promise<MarkRow | undefined> {
  const { rows } = await tx.query<MarkRow>(
    `select ${COLUMNS} from content.book_annotations where user_id = $1 and book_id = $2 and section_id = $3 and kind = 'bookmark'`,
    [userId, bookId, sectionId],
  );
  return rows[0];
}

export async function countMarks(tx: Sql, userId: string, bookId: string): Promise<{ total: number; in_book: number }> {
  const { rows } = await tx.query<{ total: number; in_book: number }>(
    'select count(*)::int as total, (count(*) filter (where book_id = $2))::int as in_book from content.book_annotations where user_id = $1',
    [userId, bookId],
  );
  return rows[0] ?? { total: 0, in_book: 0 };
}

/** Call this and the writes below under `lockNotes`. */
export async function insertMark(tx: Sql, input: { userId: string; tenantId: string; id: string; mark: NewMark }): Promise<void> {
  const { mark } = input;
  await tx.query(
    `insert into content.book_annotations
       (user_id, id, tenant_id, kind, book_id, edition, section_id, start_block, start_offset, end_block, end_offset, quote, colour)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      input.userId, input.id, input.tenantId, mark.kind, mark.book_id, mark.edition, mark.section_id,
      mark.start_block, mark.start_offset, mark.end_block, mark.end_offset, mark.quote, mark.colour,
    ],
  );
}

export async function updateMark(tx: Sql, userId: string, row: { id: string; colour: Colour | null; comment: string; comment_version: string | null }): Promise<void> {
  await tx.query('update content.book_annotations set colour = $3, comment = $4, comment_version = $5 where user_id = $1 and id = $2', [
    userId, row.id, row.colour, row.comment, row.comment_version,
  ]);
}

export async function deleteMark(tx: Sql, userId: string, id: string): Promise<void> {
  await tx.query('delete from content.book_annotations where user_id = $1 and id = $2', [userId, id]);
}

/** The student's marks, last changed first. */
export async function listMarks(tx: Sql, userId: string, filter: MarkFilter, after: CursorKey | undefined, limit: number): Promise<MarkListRow[]> {
  const { rows } = await tx.query<MarkListRow>(
    `select ${COLUMNS}, (extract(epoch from updated_at) * 1000000)::bigint::text as at
       from content.book_annotations
      where user_id = $1
        and ($2::text is null or book_id = $2) and ($3::text is null or section_id = $3) and ($4::text is null or kind = $4)
        and ($5::bigint is null or (updated_at, id) < (timestamptz 'epoch' + $5::bigint * interval '1 microsecond', $6::text))
      order by updated_at desc, id desc limit $7`,
    [userId, filter.bookId, filter.sectionId, filter.kind, after?.['at'] ?? null, after?.['id'] ?? null, limit + 1],
  );
  return rows;
}

export async function positionOf(tx: Sql, userId: string, bookId: string): Promise<string | null> {
  const { rows } = await tx.query<{ section_id: string }>('select section_id from content.book_positions where user_id = $1 and book_id = $2', [userId, bookId]);
  return rows[0]?.section_id ?? null;
}

export async function countPositions(tx: Sql, userId: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from content.book_positions where user_id = $1', [userId]);
  return rows[0]?.n ?? 0;
}

/** The same section again changes nothing, its time neither. */
export async function savePosition(tx: Sql, input: { userId: string; tenantId: string; bookId: string; sectionId: string }): Promise<void> {
  await tx.query(
    `insert into content.book_positions as p (user_id, book_id, tenant_id, section_id) values ($1, $2, $3, $4)
     on conflict (user_id, book_id) do update set section_id = excluded.section_id where p.section_id <> excluded.section_id`,
    [input.userId, input.bookId, input.tenantId, input.sectionId],
  );
}
