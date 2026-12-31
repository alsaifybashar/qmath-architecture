-- LIB-03: marks and reading positions in books: only their student reads or writes them, one bookmark per section, the
-- form of a mark, and what is left of an erased student goes with the nightly purge. The lock itself: lesson_notes.test.sql.
begin;
select plan(48);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

select columns_are('content', 'book_annotations',
  array['id', 'user_id', 'tenant_id', 'book_id', 'edition', 'section_id', 'kind', 'start_block', 'start_offset', 'end_block', 'end_offset',
    'quote', 'colour', 'comment', 'comment_version', 'created_at', 'updated_at'], 'book_annotations has these columns only');
select columns_are('content', 'book_positions',
  array['user_id', 'book_id', 'tenant_id', 'section_id', 'created_at', 'updated_at'], 'book_positions has these columns only');
select col_is_pk('content', 'book_annotations', array['user_id', 'id'], 'an ID belongs to one student, so it says nothing about the marks of another');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('content.book_annotations'::regclass, 'content.book_positions'::regclass)), 'both have RLS enabled');
select policies_are('content', 'book_annotations', array['book_annotations_own', 'book_annotations_system'], 'marks have the policies of the student and the module');
select policies_are('content', 'book_positions', array['book_positions_own', 'book_positions_system'], 'positions have the policies of the student and the module');

insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind, start_block, start_offset, end_block, end_offset, quote, colour, comment, comment_version)
values ('01J7E57A00000000000000000B', '01J7E57M0000000000000000M1', 'ula', '2026', 'sec-1', 'highlight', 'p-1', 0, 'p-1', 5, 'B read', 'unsure', 'B wrote', '01J7E57V0000000000000000B1');
insert into content.book_positions (user_id, book_id, section_id) values ('01J7E57A00000000000000000B', 'ula', 'sec-1');

grant usage on schema extensions to qm_content, qm_exams, qm_profile;

set local role qm_content;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000A"}', true);
select is((select count(*)::int from content.book_annotations), 0, 'student A sees no mark of student B');
select is((select count(*)::int from content.book_positions), 0, 'student A sees no position of student B');
select lives_ok(
  $$insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind, start_block, start_offset, end_block, end_offset, quote, colour, comment, comment_version)
    values ('01J7E57A00000000000000000A', '01J7E57M0000000000000000M1', 'ula', '2026', 'sec-1', 'highlight', 'p-9', 7, 'p-1', 0, repeat('å', 500), 'important', repeat('å', 4000), '01J7E57V0000000000000000A1')$$,
  'student A saves a longest mark over two blocks, with the same ID as a mark of student B');
select lives_ok(
  $$insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind) values ('01J7E57A00000000000000000A', '01J7E57M0000000000000000M2', 'ula', '2026', 'sec-1', 'bookmark')$$,
  'and a bookmark in the same section');
select throws_ok(
  $$insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind) values ('01J7E57A00000000000000000A', '01J7E57M0000000000000000M3', 'ula', '2027', 'sec-1', 'bookmark')$$,
  '23505', null, 'a section has one bookmark, also after a new edition');
select throws_ok(
  $$insert into content.book_annotations (user_id, id, book_id, edition, section_id, kind) values ('01J7E57A00000000000000000B', '01J7E57M0000000000000000M4', 'ula', '2026', 'sec-2', 'bookmark')$$,
  '42501', null, 'student A cannot mark for student B');
select is(pg_temp.affected($$update content.book_annotations set colour = 'learned' where user_id = '01J7E57A00000000000000000B'$$), 0, 'student A cannot change a mark of student B');
select is(pg_temp.affected($$delete from content.book_annotations where user_id = '01J7E57A00000000000000000B'$$), 0, 'student A cannot delete a mark of student B');
select throws_ok($$update content.book_annotations set user_id = '01J7E57A00000000000000000B', id = '01J7E57M0000000000000000M9' where kind = 'highlight'$$,
  '42501', null, 'student A cannot hand a mark to student B');

-- The form of a highlight and of a bookmark.
create function pg_temp.refused(p_set text, p_kind text, p_why text) returns text language sql as $$
  select throws_ok(format('update content.book_annotations set %s where kind = %L', p_set, p_kind), '23514', null, p_why)
$$;
select pg_temp.refused($$quote = repeat('a', 501)$$, 'highlight', 'a quote over 500 characters is refused');
select pg_temp.refused($$quote = ''$$, 'highlight', 'an empty quote is refused');
select pg_temp.refused($$quote = null$$, 'highlight', 'a highlight has a quote');
select pg_temp.refused($$colour = null$$, 'highlight', 'a highlight has a colour');
select pg_temp.refused($$colour = 'red'$$, 'highlight', 'only the three colours');
select pg_temp.refused($$start_block = null$$, 'highlight', 'a highlight has a place');
select pg_temp.refused($$start_offset = -1$$, 'highlight', 'an offset is not negative');
select pg_temp.refused($$start_block = 'p-1', start_offset = 3, end_offset = 3$$, 'highlight', 'within one block the end comes after the start');
select pg_temp.refused($$comment = repeat('a', 4001)$$, 'highlight', 'a comment over 4,000 characters is refused');
select pg_temp.refused($$comment = ''$$, 'highlight', 'an empty comment has no version');
select pg_temp.refused($$comment_version = null$$, 'highlight', 'a comment has a version');
select pg_temp.refused($$section_id = '1 or 1'$$, 'highlight', 'an ID has the form of the books');
select pg_temp.refused($$book_id = repeat('a', 129)$$, 'highlight', 'an ID has at most 128 characters');
select pg_temp.refused($$edition = 'A'$$, 'highlight', 'an edition has the form of the books');
select pg_temp.refused($$comment = 'x', comment_version = '01J7E57V0000000000000000A2'$$, 'bookmark', 'a bookmark has no comment');
select pg_temp.refused($$colour = 'learned'$$, 'bookmark', 'a bookmark has no colour');
select pg_temp.refused($$start_block = 'p-1', start_offset = 0, end_block = 'p-1', end_offset = 1$$, 'bookmark', 'a bookmark has no place in the text');

select lives_ok($$insert into content.book_positions (user_id, book_id, section_id) values ('01J7E57A00000000000000000A', 'ula', 'sec-2')$$, 'student A saves a position');
select throws_ok($$insert into content.book_positions (user_id, book_id, section_id) values ('01J7E57A00000000000000000B', 'cal', 'sec-2')$$, '42501', null, 'not for student B');
select is(pg_temp.affected($$update content.book_positions set section_id = 'sec-3'$$), 1, 'student A changes their own position, and only that');

select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is((select count(*)::int from content.book_annotations) + (select count(*)::int from content.book_positions), 0, 'a token without qm:uid sees nothing');
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from content.book_annotations) + (select count(*)::int from content.book_positions), 0, 'a session without claims sees nothing');
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from content.book_annotations) + (select count(*)::int from content.book_positions), 5, 'the module sees all, for the export and the erasure');
select set_config('qm.actor', '', true);
reset role;

-- No other role.
set local role qm_exams;
select throws_ok($$select * from content.book_annotations$$, '42501', null, 'qm_exams cannot read the marks');
select throws_ok($$select * from content.book_positions$$, '42501', null, 'nor the positions');
reset role;
set local role qm_profile;
select throws_ok($$delete from content.book_annotations$$, '42501', null, 'qm_profile cannot delete the marks');
reset role;
set local role authenticated;
select throws_ok($$select * from content.book_annotations$$, '42501', null, 'a student session cannot read the marks past the API');
select throws_ok($$select * from content.book_positions$$, '42501', null, 'nor the positions');
reset role;
set local role anon;
select throws_ok($$select * from content.book_annotations$$, '42501', null, 'nor can an anonymous one');
reset role;

-- Kept for the account's lifetime (README §11.5). The nightly purge takes only what an erased student still has.
insert into content.tombstones (user_id) values ('01J7E57A00000000000000000B');
select is(content.purge_expired(), 0, 'the purge still counts publish jobs only');
select is((select array_agg(distinct user_id) from content.book_annotations), array['01J7E57A00000000000000000A'], 'the marks of an erased student go, the others stay');
select is((select array_agg(distinct user_id) from content.book_positions), array['01J7E57A00000000000000000A'], 'and so do the positions');
select is((select count(*)::int from content.book_annotations), 2, 'student A keeps both marks');

select * from finish();
rollback;
