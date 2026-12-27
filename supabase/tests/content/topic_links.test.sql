begin;
select plan(8);

grant usage on schema extensions to qm_content;

insert into content.courses (id, slug, created_by) values ('01JTESTT0P1CC0VRSE00000000', 'topic-links', '01JTESTADM1N0000000000000A');

set local role qm_content;
insert into content.topics (id, course_id, title, created_by)
  select id, '01JTESTT0P1CC0VRSE00000000', '{"en": "Topic", "sv": "Område"}', '01JTESTADM1N0000000000000A'
    from unnest(array['01JTESTT0P1C0000000000000A', '01JTESTT0P1C0000000000000B']) id;
select is((select builds_on from content.topics where id = '01JTESTT0P1C0000000000000A'), '{}'::text[], 'a topic builds on nothing at first');
select lives_ok($$update content.topics set builds_on = '{01JTESTT0P1C0000000000000B}' where id = '01JTESTT0P1C0000000000000A'$$, 'the content module links a topic to an earlier one');
select throws_ok($$update content.topics set builds_on = '{01JTESTT0P1C0000000000000B,01JTESTT0P1C0000000000000A}' where id = '01JTESTT0P1C0000000000000A'$$,
  '23514', null, 'a topic never builds on itself');
select lives_ok($$update content.topics set builds_on = (select array_agg('01JTESTT0P1C00000000000' || n) from generate_series(100, 109) n) where id = '01JTESTT0P1C0000000000000A'$$, 'it builds on ten topics');
select throws_ok($$update content.topics set builds_on = (select array_agg('01JTESTT0P1C00000000000' || n) from generate_series(100, 110) n) where id = '01JTESTT0P1C0000000000000A'$$,
  '23514', null, 'and not on eleven');
select throws_ok($$update content.topics set builds_on = array[null]::text[] where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'a link names a topic');
select throws_ok($$update content.topics set builds_on = null where id = '01JTESTT0P1C0000000000000A'$$, '23502', null, 'the links are never null');
reset role;

select ok((select relrowsecurity from pg_class where oid = 'content.topics'::regclass), 'topics keep RLS');

select * from finish();
rollback;
