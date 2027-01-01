begin;
select plan(15);

grant usage on schema extensions to qm_content;

insert into content.courses (id, slug, created_by) values ('01JTESTT0P1CC0VRSE00000000', 'topic-books', '01JTESTADM1N0000000000000A');

-- `n` sections of a book, the last one changed by `change`.
create function pg_temp.sections(n integer, change jsonb default '{}') returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('bookId', 'a-book', 'sectionId', 'sec-' || i, 'title', i || ' Eigenvalues') || case when i = n then change else '{}' end)
    from generate_series(1, n) i
$$;

set local role qm_content;
insert into content.topics (id, course_id, title, created_by)
  values ('01JTESTT0P1C0000000000000A', '01JTESTT0P1CC0VRSE00000000', '{"en": "Topic", "sv": "Område"}', '01JTESTADM1N0000000000000A');
select is((select book_sections from content.topics where id = '01JTESTT0P1C0000000000000A'), '[]'::jsonb, 'a topic points to no section at first');
select lives_ok($$update content.topics set book_sections = pg_temp.sections(5) where id = '01JTESTT0P1C0000000000000A'$$, 'the content module points it to five');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(6) where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'and not to six');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, '{"bookId": "../x"}') where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'a book ID has the form of an ID');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, '{"sectionId": "a/b"}') where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'so has a section ID');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, '{"sectionId": ["a"]}') where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'a list is not an ID');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, '{"title": ""}') where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'a section has a title');
select lives_ok($$update content.topics set book_sections = pg_temp.sections(2, jsonb_build_object('title', repeat('å', 250))) where id = '01JTESTT0P1C0000000000000A'$$, 'of at most 250 characters');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, jsonb_build_object('title', repeat('å', 251))) where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'and not of more');
select throws_ok($$update content.topics set book_sections = pg_temp.sections(2, '{"title": null}') where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'which is a text');
select throws_ok($$update content.topics set book_sections = '[{"bookId": "a-book", "sectionId": "s"}]' where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'and is never missing');
select throws_ok($$update content.topics set book_sections = '["a-book"]' where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'an entry is an object');
select throws_ok($$update content.topics set book_sections = '{}' where id = '01JTESTT0P1C0000000000000A'$$, '23514', null, 'the sections are a list');
select throws_ok($$update content.topics set book_sections = null where id = '01JTESTT0P1C0000000000000A'$$, '23502', null, 'the list is never null');
reset role;

select ok((select relrowsecurity from pg_class where oid = 'content.topics'::regclass), 'topics keep RLS');

select * from finish();
rollback;
