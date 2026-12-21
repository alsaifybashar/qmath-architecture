begin;
select plan(6);

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'questions', 'options', 'questions have options');

set local role qm_content;
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, author_id)
  values ('01JTESTS0QVT10N00000000001', 1, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '01JTESTADM1N0000000000000A')$$,
  'a question saves without options');
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, options, author_id)
  values ('01JTESTS0QVT10N00000000001', 2, 'mc', '{"en": "2+2", "sv": "2+2"}', '["4"]', '["3", "4", "5"]', '01JTESTADM1N0000000000000A')$$,
  'and with a list of options');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, options, author_id)
  values ('01JTESTS0QVT10N00000000001', 3, 'mc', '{"en": "2+2", "sv": "2+2"}', '["4"]', '["4"]', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'options need at least two entries');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, options, author_id)
  values ('01JTESTS0QVT10N00000000001', 4, 'mc', '{"en": "2+2", "sv": "2+2"}', '["4"]', '["4", 5]', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'options are strings');
reset role;

set local role qm_profile;
select throws_ok($$select options from content.questions$$, '42501', null, 'another module cannot read options');
reset role;

select * from finish();
rollback;
