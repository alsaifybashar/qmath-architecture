begin;
select plan(7);

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'courses', 'title', 'courses have a bilingual title');
select has_column('content', 'items', 'title', 'items have a bilingual title');

insert into content.courses (id, slug, created_by, title, chapters)
values ('01JTESTC0VRSECMS0000000000', '01jtestc0vrsecms0000000000', '01JTESTADM1N0000000000000A', '{"en": "Limits", "sv": "Gränsvärden"}', '[]');
select is((select premium from content.courses where id = '01JTESTC0VRSECMS0000000000'), false, 'a new course is not premium');

select throws_ok($$insert into content.courses (id, slug, created_by, title)
  values ('01JTESTC0VRSECMS0000000001', 'x1', '01JTESTADM1N0000000000000A', '{"en": "Only English"}')$$,
  '23514', null, 'a title needs both locales');
select throws_ok($$update content.courses set chapters = '{}' where id = '01JTESTC0VRSECMS0000000000'$$,
  '23514', null, 'chapters is an array');

set local role qm_content;
select set_config('qm.actor', 'system', true);
select lives_ok($$update content.courses set title = '{"en": "Limits 2", "sv": "Gränsvärden 2"}' where id = '01JTESTC0VRSECMS0000000000'$$,
  'the content module role can write a bilingual title');
reset role;
set local role qm_profile;
select throws_ok($$update content.courses set title = '{"en": "x", "sv": "y"}'$$, '42501', null,
  'another module role cannot write content.courses');
reset role;

select * from finish();
rollback;
