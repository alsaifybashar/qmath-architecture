begin;
select plan(6);

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'items', 'published_version_en', 'items have an English live version');
select has_column('content', 'items', 'published_version_sv', 'items have a Swedish live version');

insert into content.courses (id, slug, created_by)
values ('01JTESTC0VRSE00000000000A0', 'locale-live-test', '01JTESTADM1N0000000000000A');
insert into content.items (id, course_id, item_type, created_by, published_version_en, published_version_sv)
values ('01JTESTN0000000000000000A1', '01JTESTC0VRSE00000000000A0', 'lesson', '01JTESTADM1N0000000000000A', 1, 2);
select is((select (published_version_en, published_version_sv)::text from content.items where id = '01JTESTN0000000000000000A1'),
  '(1,2)', 'each locale keeps its own live version');

select throws_ok($$update content.items set published_version_sv = 0 where id = '01JTESTN0000000000000000A1'$$,
  '23514', null, 'a live version is positive');

set local role qm_content;
select set_config('qm.actor', 'system', true);
select lives_ok($$update content.items set published_version_en = 3 where id = '01JTESTN0000000000000000A1'$$,
  'the content module role can set a locale live version');
reset role;
set local role qm_profile;
select throws_ok($$update content.items set published_version_en = 4$$, '42501', null,
  'another module role cannot write content.items');
reset role;

select * from finish();
rollback;
