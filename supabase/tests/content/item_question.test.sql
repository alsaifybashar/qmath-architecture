begin;
select plan(6);
grant usage on schema extensions to qm_content, qm_profile;

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'items', 'question_id', 'items name the question that backs them');

insert into content.courses (id, slug, created_by) values ('01JTEST1TEMQC0VRSE00000000', 'item-question', '01JTESTADM1N0000000000000A');

set local role qm_content;
select lives_ok($$insert into content.items (id, course_id, item_type, question_id, created_by) values
  ('01JTEST1TEMQ0000000000000A', '01JTEST1TEMQC0VRSE00000000', 'examQuestion', '01JTEST1TEMQ0000000000000A', '01JTESTADM1N0000000000000A'),
  ('01JTEST1TEMQ0000000000000B', '01JTEST1TEMQC0VRSE00000000', 'exercise', '01JTEST1TEMQ0000000000000A', '01JTESTADM1N0000000000000A')$$,
  'one question backs an exam question and an exercise');
select throws_ok($$insert into content.items (id, course_id, item_type, question_id, created_by) values
  ('01JTEST1TEMQ0000000000000C', '01JTEST1TEMQC0VRSE00000000', 'exercise', '01JTEST1TEMQ0000000000000A', '01JTESTADM1N0000000000000A')$$,
  '23505', null, 'but has at most one item of each type');
select throws_ok($$insert into content.items (id, course_id, item_type, question_id, created_by) values
  ('01JTEST1TEMQ0000000000000D', '01JTEST1TEMQC0VRSE00000000', 'lesson', '01JTEST1TEMQ0000000000000A', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'only graded items carry a question');
select lives_ok($$insert into content.items (id, course_id, item_type, created_by) values
  ('01JTEST1TEMQ0000000000000E', '01JTEST1TEMQC0VRSE00000000', 'lesson', '01JTESTADM1N0000000000000A')$$,
  'a lesson has none');
reset role;

set local role qm_profile;
select throws_ok($$select question_id from content.items$$, '42501', null, 'another module cannot read content items');
reset role;

select * from finish();
rollback;
