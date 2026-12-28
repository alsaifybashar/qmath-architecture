-- LRN-08: a student's own note and bookmark, one row per student and lesson (README §5.2, §4.3, §11.5).
--
-- Expand-only. The note is free text, so it is personal data: it leaves this table only for its student, through the API
-- or the data export. Kept for the account's lifetime like `progress`, also when the lesson is unpublished, and erased on
-- `user.deleted`. A row without a note and without a bookmark is deleted, so no trace of a removed note stays.
create table content.lesson_notes (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  lesson_id text not null references content.items (id),
  tenant_id text not null default 'b2c',
  note text not null default '' check (length(note) <= 4000),
  -- A new ULID for each saved text. A save names the version it was written on, so it never overwrites a text it has not seen.
  note_version text check (note_version ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  bookmarked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id),
  check ((note = '') = (note_version is null))
);

alter table content.lesson_notes enable row level security;
create policy lesson_notes_own on content.lesson_notes for all to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'))
  with check (user_id = (auth.jwt() ->> 'qm:uid'));
create policy lesson_notes_system on content.lesson_notes for all to qm_content
  using (current_setting('qm.actor', true) = 'system')
  with check (current_setting('qm.actor', true) = 'system');

create trigger lesson_notes_updated_at before update on content.lesson_notes
  for each row execute function content.set_updated_at();

-- Writes of one student's notes, and their erasure, take turns until the end of the transaction. True once the student is
-- erased: a write that waited for the erasure then stops, so it leaves no row behind. Security definer, because a request
-- with a student's claims cannot read the tombstones.
create or replace function content.lock_notes(p_user_id text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('content-notes:' || p_user_id, 0));
  return exists (select 1 from content.tombstones where user_id = p_user_id);
end
$$;
revoke all on function content.lock_notes(text) from public;
grant execute on function content.lock_notes(text) to qm_content;

-- As before, and it deletes the notes of erased students. The erasure does that itself; this is for an app version from
-- before the notes, which can handle `user.deleted` after a rollback (RB-03). Tombstones stay 35 days.
create or replace function content.purge_expired()
returns integer
language plpgsql
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  delete from content.lesson_notes l using content.tombstones t where l.user_id = t.user_id;
  delete from content.publish_jobs
  where expires_at < now() and status in ('succeeded', 'failed');
  get diagnostics n = row_count;
  return n;
end
$$;
