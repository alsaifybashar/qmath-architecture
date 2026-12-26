begin;
select plan(5);

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'questions', 'variables', 'questions have variables');

set local role qm_content;
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, author_id)
  values ('01JTESTS0QVAR0000000000001', 1, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '01JTESTADM1N0000000000000A')$$,
  'a question saves without variables');
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, variables, author_id)
  values ('01JTESTS0QVAR0000000000001', 2, 'numeric', '{"en": "{{a}}+2", "sv": "{{a}}+2"}', '"a+2"', '[{"name": "a", "min": 1, "max": 9, "step": 1}]',
    '01JTESTADM1N0000000000000A')$$, 'and with a list of variables');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, variables, author_id)
  values ('01JTESTS0QVAR0000000000001', 3, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '{"a": 1}', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'variables are a list');
reset role;

set local role qm_profile;
select throws_ok($$select variables from content.questions$$, '42501', null, 'another module cannot read variables');
reset role;

select * from finish();
rollback;
