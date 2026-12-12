begin;
select plan(5);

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

select * from finish();
rollback;
