import type { Sql } from '@qmath/events';
import type { CursorKey } from '@qmath/server';
import type { Locale } from '../domain/catalog.js';
import { PUBLISHED_LESSON } from './content-repo.js';

export interface NoteRow {
  note: string;
  note_version: string | null;
  bookmarked: boolean;
}

export interface NoteListRow extends NoteRow {
  lesson_id: string;
  course_id: string;
  course_title: string | null;
  lesson_title: string | null;
  /** `updated_at` in microseconds: a `Date` would lose the last three digits, and the next page its place. */
  at: string;
}

/** Takes the student's turn until the transaction ends. True when the student is erased (migration `content_lesson_notes`). */
export async function lockNotes(tx: Sql, userId: string): Promise<boolean> {
  const { rows } = await tx.query<{ erased: boolean }>('select content.lock_notes($1) as erased', [userId]);
  return rows[0]?.erased === true;
}

export async function noteOf(tx: Sql, userId: string, lessonId: string): Promise<NoteRow | undefined> {
  const { rows } = await tx.query<NoteRow>(
    'select note, note_version, bookmarked from content.lesson_notes where user_id = $1 and lesson_id = $2',
    [userId, lessonId],
  );
  return rows[0];
}

/** Call under `lockNotes`. A row without a note and a bookmark is deleted. */
export async function saveNote(tx: Sql, input: { userId: string; tenantId: string; lessonId: string } & NoteRow): Promise<void> {
  const key = [input.userId, input.lessonId];
  if (input.note === '' && !input.bookmarked) {
    await tx.query('delete from content.lesson_notes where user_id = $1 and lesson_id = $2', key);
    return;
  }
  await tx.query(
    `insert into content.lesson_notes (user_id, lesson_id, tenant_id, note, note_version, bookmarked) values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id, lesson_id) do update set note = excluded.note, note_version = excluded.note_version, bookmarked = excluded.bookmarked`,
    [...key, input.tenantId, input.note, input.note_version, input.bookmarked],
  );
}

/**
 * The student's notes and bookmarks, last changed first. Of the lesson it gives only the title, which the public outline
 * holds too, and only while the lesson is live in this language.
 */
export async function listNotes(tx: Sql, userId: string, locale: Locale, after: CursorKey | undefined, limit: number): Promise<NoteListRow[]> {
  const { rows } = await tx.query<NoteListRow>(
    `select n.lesson_id, n.note, n.note_version, n.bookmarked, item.course_id, case when course.archived_at is null then course.title ->> $1::text end as course_title,
            (select v.body ->> 'title' ${PUBLISHED_LESSON} and i.id = n.lesson_id) as lesson_title,
            (extract(epoch from n.updated_at) * 1000000)::bigint::text as at
       from content.lesson_notes n join content.items item on item.id = n.lesson_id join content.courses course on course.id = item.course_id
      where n.user_id = $2
        and ($3::bigint is null or (n.updated_at, n.lesson_id) < (timestamptz 'epoch' + $3::bigint * interval '1 microsecond', $4::text))
      order by n.updated_at desc, n.lesson_id desc limit $5`,
    [locale, userId, after?.['at'] ?? null, after?.['id'] ?? null, limit + 1],
  );
  return rows;
}
