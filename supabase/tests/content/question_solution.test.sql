begin;
select plan(6);

grant usage on schema extensions to qm_content, qm_profile;

select has_column('content', 'questions', 'solution', 'questions have a solution');

set local role qm_content;
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, author_id)
  values ('01JTESTS0QVT10N00000000000', 1, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '01JTESTADM1N0000000000000A')$$,
  'a question saves without a solution');
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, solution, author_id)
  values ('01JTESTS0QVT10N00000000000', 2, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4',
          '{"en": "$2+2=4$", "sv": "$2+2=4$"}', '01JTESTADM1N0000000000000A')$$,
  'and with a bilingual solution');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, solution, author_id)
  values ('01JTESTS0QVT10N00000000000', 3, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '{"en": "4"}', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'a solution needs both locales');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, solution, author_id)
  values ('01JTESTS0QVT10N00000000000', 4, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4',
          jsonb_build_object('en', repeat('x', 20001), 'sv', '4'), '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'a solution is at most 20 000 characters per locale');
reset role;

set local role qm_profile;
select throws_ok($$select solution from content.questions$$, '42501', null, 'another module cannot read solutions');
reset role;

select * from finish();
rollback;
