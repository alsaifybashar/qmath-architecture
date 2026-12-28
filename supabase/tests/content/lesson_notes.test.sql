-- LRN-08: notes and bookmarks in lessons: only their student reads or writes them, a limit on the text, and the lock
-- that keeps a late write from surviving the erasure.
begin;
select plan(30);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

select has_table('content', 'lesson_notes', 'content.lesson_notes exists');
select columns_are('content', 'lesson_notes',
  array['user_id', 'lesson_id', 'tenant_id', 'note', 'note_version', 'bookmarked', 'created_at', 'updated_at'], 'it has these columns only');
select ok((select relrowsecurity from pg_class where oid = 'content.lesson_notes'::regclass), 'it has RLS enabled');
select policies_are('content', 'lesson_notes', array['lesson_notes_own', 'lesson_notes_system'], 'it has the policies of the student and the module');

insert into content.courses (id, slug, created_by) values ('01J7E57C0000000000000000N0', 'notes-1', '01J7E57E0000000000000000A0');
insert into content.items (id, course_id, item_type, created_by)
values ('01J7E57D0000000000000000N1', '01J7E57C0000000000000000N0', 'lesson', '01J7E57E0000000000000000A0'),
       ('01J7E57D0000000000000000N2', '01J7E57C0000000000000000N0', 'lesson', '01J7E57E0000000000000000A0');
insert into content.lesson_notes (user_id, lesson_id, note, note_version)
values ('01J7E57A00000000000000000B', '01J7E57D0000000000000000N1', 'B wrote this', '01J7E57V0000000000000000B1');

grant usage on schema extensions to qm_content, qm_exams, qm_profile;

set local role qm_content;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000A"}', true);
select lives_ok(
  $$insert into content.lesson_notes (user_id, lesson_id, note, note_version)
    values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000N1', repeat('å', 4000), '01J7E57V0000000000000000A1')$$,
  'student A saves a note of 4,000 characters');
select is((select array_agg(user_id) from content.lesson_notes), array['01J7E57A00000000000000000A'], 'student A reads only their own note');
select throws_ok(
  $$insert into content.lesson_notes (user_id, lesson_id, bookmarked)
    values ('01J7E57A00000000000000000B', '01J7E57D0000000000000000N2', true)$$,
  '42501', null, 'student A cannot write for student B');
select is(pg_temp.affected($$update content.lesson_notes set note = 'x' where user_id = '01J7E57A00000000000000000B'$$), 0, 'student A cannot change the note of student B');
select is(pg_temp.affected($$delete from content.lesson_notes where user_id = '01J7E57A00000000000000000B'$$), 0, 'student A cannot delete the note of student B');
select throws_ok($$update content.lesson_notes set user_id = '01J7E57A00000000000000000B', lesson_id = '01J7E57D0000000000000000N2'$$,
  '42501', null, 'student A cannot hand their note to student B');
select throws_ok($$update content.lesson_notes set note = repeat('a', 4001)$$, '23514', null, 'a note over 4,000 characters is refused');
select throws_ok($$update content.lesson_notes set note = ''$$, '23514', null, 'an empty note has no version');
select throws_ok($$update content.lesson_notes set note_version = null$$, '23514', null, 'a note has a version');
select throws_ok(
  $$insert into content.lesson_notes (user_id, lesson_id, bookmarked) values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000N9', true)$$,
  '23503', null, 'a bookmark needs a lesson');
select is(content.lock_notes('01J7E57A00000000000000000A'), false, 'a student who is not erased may write');
select is(pg_temp.affected($$delete from content.lesson_notes$$), 1, 'student A deletes their own note, and only that');

select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is((select count(*)::int from content.lesson_notes), 0, 'a token without qm:uid sees no notes');
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from content.lesson_notes), 0, 'a session without claims sees no notes');

select set_config('qm.actor', 'system', true);
insert into content.tombstones (user_id) values ('01J7E57A00000000000000000B');
select is(pg_temp.affected($$delete from content.lesson_notes where user_id = '01J7E57A00000000000000000B'$$), 1, 'the erasure deletes the notes of a student');
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000B"}', true);
select is(content.lock_notes('01J7E57A00000000000000000B'), true, 'an erased student may not write any more');
select is((select count(*)::int from content.tombstones), 0, 'a student request does not read the tombstones itself, although one exists');
select ok(exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ExclusiveLock'),
  'the turn is held until the transaction ends');
reset role;

-- No other role.
set local role qm_exams;
select throws_ok($$select * from content.lesson_notes$$, '42501', null, 'qm_exams cannot read the notes');
select throws_ok($$select content.lock_notes('01J7E57A00000000000000000A')$$, '42501', null, 'qm_exams cannot take the lock');
reset role;
set local role qm_profile;
select throws_ok($$delete from content.lesson_notes$$, '42501', null, 'qm_profile cannot delete the notes');
reset role;
set local role authenticated;
select throws_ok($$select * from content.lesson_notes$$, '42501', null, 'a student session cannot read the notes past the API');
reset role;
set local role anon;
select throws_ok($$select * from content.lesson_notes$$, '42501', null, 'nor can an anonymous one');
reset role;
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'content.lock_notes(text)', 'execute')),
  0, 'only the module role may call lock_notes');

-- Kept for the account's lifetime, also when the lesson is unpublished (README §11.5). The nightly purge takes only the
-- notes of an erased student, which an app version from before the notes leaves behind.
insert into content.lesson_notes (user_id, lesson_id, bookmarked, created_at, updated_at)
values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000N1', true, now() - interval '5 years', now() - interval '5 years');
update content.items set unpublished_at = now() where id = '01J7E57D0000000000000000N1';
insert into content.lesson_notes (user_id, lesson_id, bookmarked) values ('01J7E57A00000000000000000B', '01J7E57D0000000000000000N1', true);
select is(content.purge_expired(), 0, 'the purge still counts publish jobs only');
select is((select array_agg(user_id) from content.lesson_notes), array['01J7E57A00000000000000000A'],
  'an old bookmark in an unpublished lesson stays, what an erased student had goes');

select * from finish();
rollback;
