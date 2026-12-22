begin;
select plan(12);

grant usage on schema extensions to qm_content, qm_adaptive, authenticated;

select has_table('content', 'topics', 'topics have their own table');
select col_is_pk('content', 'topics', 'id', 'one row per topic');
select ok((select relrowsecurity from pg_class where oid = 'content.topics'::regclass), 'topics have RLS');

insert into content.courses (id, slug, created_by) values ('01JTESTT0P1CC0VRSE00000000', 'topics', '01JTESTADM1N0000000000000A');

set local role qm_content;
select lives_ok($$insert into content.topics (id, course_id, title, created_by)
  values ('01JTESTT0P1C0000000000000A', '01JTESTT0P1CC0VRSE00000000', '{"en": "Limits", "sv": "Gränsvärden"}', '01JTESTADM1N0000000000000A')$$,
  'the content module adds a topic');
select lives_ok($$update content.topics set title = '{"en": "Limit", "sv": "Gränsvärde"}' where id = '01JTESTT0P1C0000000000000A'$$, 'and renames it');
select is((select title ->> 'sv' from content.topics where id = '01JTESTT0P1C0000000000000A'), 'Gränsvärde', 'and reads the new name');
select throws_ok($$delete from content.topics where id = '01JTESTT0P1C0000000000000A'$$, '42501', null, 'and never removes one');
select throws_ok($$insert into content.topics (id, course_id, title, created_by)
  values ('limits', '01JTESTT0P1CC0VRSE00000000', '{"en": "Limits", "sv": "Gränsvärden"}', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'a topic ID is a ULID');
select throws_ok($$insert into content.topics (id, course_id, title, created_by)
  values ('01JTESTT0P1C0000000000000B', '01JTESTT0P1CC0VRSE00000000', '{"en": "Limits"}', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'the name needs both locales');
select throws_ok($$insert into content.topics (id, course_id, title, created_by)
  values ('01JTESTT0P1C0000000000000B', '01JTESTT0P1CC0VRSE00000099', '{"en": "Limits", "sv": "Gränsvärden"}', '01JTESTADM1N0000000000000A')$$,
  '23503', null, 'a topic belongs to a course');
reset role;

set local role qm_adaptive;
select throws_ok($$select * from content.topics$$, '42501', null, 'adaptive cannot read topics');
reset role;

set local role authenticated;
select throws_ok($$select * from content.topics$$, '42501', null, 'a student cannot read topics');
reset role;

select * from finish();
rollback;
