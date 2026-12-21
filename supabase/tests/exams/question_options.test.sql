begin;
select plan(4);

grant usage on schema extensions to qm_exams, qm_content;

select has_column('exams', 'question_bank', 'options', 'the exams question copy has options');

select set_config('qm.actor', 'system', true);
set local role qm_exams;
select lives_ok($$insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, options, published_at)
  values ('01J7EX0Q00000000000000000C', '01J7EX0Q00000000000000000C', 1, 'mc', '{"en": "2+2", "sv": "2+2"}', '["4"]', '["3", "4"]', now())$$,
  'the exams module projects an mc question with its options');
select throws_ok($$insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, options, published_at)
  values ('01J7EX0Q00000000000000000D', '01J7EX0Q00000000000000000D', 1, 'mc', '{"en": "2+2", "sv": "2+2"}', '["4"]', '"4"', now())$$,
  '23514', null, 'options are a list');
reset role;

set local role qm_content;
select throws_ok($$select options from exams.question_bank$$, '42501', null, 'another module cannot read the exams copy');
reset role;

select * from finish();
rollback;
