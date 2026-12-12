begin;
select plan(5);

grant usage on schema extensions to qm_content, qm_profile;

select ok((select relrowsecurity from pg_class where oid = 'content.questions'::regclass), 'questions have RLS');

set local role qm_content;
select lives_ok($$insert into content.questions (question_id, version, type, stem, answer_key, author_id)
  values ('01JTESTQVEST10N00000000000', 1, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', '01JTESTADM1N0000000000000A')$$,
  'the content module adds a version');
select throws_ok($$update content.questions set answer_key = '5' where question_id = '01JTESTQVEST10N00000000000'$$,
  '42501', null, 'and cannot rewrite one');
select throws_ok($$insert into content.questions (question_id, version, type, stem, answer_key, author_id)
  values ('01JTESTQVEST10N00000000001', 1, 'tf', '{"en": "x"}', 'true', '01JTESTADM1N0000000000000A')$$,
  '23514', null, 'the stem needs both locales');
reset role;

set local role qm_profile;
select throws_ok($$select answer_key from content.questions$$, '42501', null, 'another module cannot read answer keys');
reset role;

select * from finish();
rollback;
