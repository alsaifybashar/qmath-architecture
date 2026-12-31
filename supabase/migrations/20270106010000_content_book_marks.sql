-- LIB-03: a student's highlights, comments and bookmarks in the books of the library, and the last section read in each
-- book (ADR-0067 point 10, README §5.2, §4.3, §11.5).
--
-- Expand-only, and the rules of `content.lesson_notes`: the comment is free text and the quote says what a student marked,
-- so both leave the table only for its student, through the API or the data export. Kept for the account's lifetime and
-- erased on `user.deleted`. The books are static files that no table knows, so their IDs are checked for form and length only
-- (docs/plans/library/format.md).
create table content.book_annotations (
  -- Made by the page. Unique per student only: the ID of another student's mark answers as if it did not exist.
  id text not null check (id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  book_id text not null check (book_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  edition text not null check (edition ~ '^[a-z0-9.-]{1,64}$'),
  section_id text not null check (section_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  kind text not null check (kind in ('highlight', 'bookmark')),
  start_block text check (start_block ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  start_offset integer check (start_offset between 0 and 1000000),
  end_block text check (end_block ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  end_offset integer check (end_offset between 0 and 1000000),
  quote text check (length(quote) between 1 and 500),
  colour text check (colour in ('important', 'unsure', 'learned')),
  comment text not null default '' check (length(comment) <= 4000),
  -- A new ULID for each saved comment, like `lesson_notes.note_version`.
  comment_version text check (comment_version ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check ((comment = '') = (comment_version is null)),
  check (start_block <> end_block or start_offset < end_offset),
  check (case kind
    when 'highlight' then num_nulls(start_block, start_offset, end_block, end_offset, quote, colour) = 0
    else num_nonnulls(start_block, start_offset, end_block, end_offset, quote, colour) = 0 and comment = ''
  end)
);
create unique index book_annotations_one_bookmark on content.book_annotations (user_id, book_id, section_id) where kind = 'bookmark';
create index book_annotations_section on content.book_annotations (user_id, book_id, section_id);

create table content.book_positions (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  book_id text not null check (book_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  tenant_id text not null default 'b2c',
  section_id text not null check (section_id ~ '^[A-Za-z][A-Za-z0-9_.-]{0,127}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

alter table content.book_annotations enable row level security;
create policy book_annotations_own on content.book_annotations for all to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'))
  with check (user_id = (auth.jwt() ->> 'qm:uid'));
create policy book_annotations_system on content.book_annotations for all to qm_content
  using (current_setting('qm.actor', true) = 'system')
  with check (current_setting('qm.actor', true) = 'system');

alter table content.book_positions enable row level security;
create policy book_positions_own on content.book_positions for all to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'))
  with check (user_id = (auth.jwt() ->> 'qm:uid'));
create policy book_positions_system on content.book_positions for all to qm_content
  using (current_setting('qm.actor', true) = 'system')
  with check (current_setting('qm.actor', true) = 'system');

create trigger book_annotations_updated_at before update on content.book_annotations
  for each row execute function content.set_updated_at();
create trigger book_positions_updated_at before update on content.book_positions
  for each row execute function content.set_updated_at();

-- As before (migration `content_lesson_notes`), and the marks and reading positions of erased students.
create or replace function content.purge_expired()
returns integer
language plpgsql
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  delete from content.lesson_notes l using content.tombstones t where l.user_id = t.user_id;
  delete from content.book_annotations a using content.tombstones t where a.user_id = t.user_id;
  delete from content.book_positions p using content.tombstones t where p.user_id = t.user_id;
  delete from content.publish_jobs
  where expires_at < now() and status in ('succeeded', 'failed');
  get diagnostics n = row_count;
  return n;
end
$$;
