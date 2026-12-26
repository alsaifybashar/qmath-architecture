begin;
select plan(8);

grant usage on schema extensions to qm_exams, qm_content, authenticated;

select has_column('exams', 'question_bank', 'variables', 'the exams question copy has variables');

select set_config('qm.actor', 'system', true);
set local role qm_exams;
select lives_ok($$insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, tolerance, solution, variables, published_at)
  values ('01J7EX0Q0000000000000000PA', '01J7EX0Q0000000000000000PA', 1, 'numeric', '{"en": "{{a}}", "sv": "{{a}}"}', '"a"', 0.5, '{"en": "s", "sv": "s"}',
    '[{"name": "a", "min": 1, "max": 9, "step": 1}]', now())$$, 'the exams module projects a question with its variables');
select throws_ok($$insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, variables, published_at)
  values ('01J7EX0Q0000000000000000PB', '01J7EX0Q0000000000000000PB', 1, 'numeric', '{"en": "1", "sv": "1"}', '1', '"a"', now())$$,
  '23514', null, 'variables are a list');

-- How exams-repo.ts reads an attempt's question: the columns in params replace the projection's.
select results_eq($$select q.stem ->> 'en', q.answer_key, q.tolerance, q.solution, q.version
    from exams.question_bank b
    cross join lateral jsonb_populate_record(b, '{"stem": {"en": "7", "sv": "7"}, "answer_key": "(7)*x", "tolerance": "0.01", "solution": null}') q
   where b.item_id = '01J7EX0Q0000000000000000PA'$$,
  $$values ('7', '"(7)*x"'::jsonb, 0.01, null::jsonb, 1)$$, 'drawn values replace the stored question');
select results_eq($$select q.* from exams.question_bank b cross join lateral jsonb_populate_record(b, '{}') q where b.item_id = '01J7EX0Q0000000000000000PA'$$,
  $$select * from exams.question_bank where item_id = '01J7EX0Q0000000000000000PA'$$, 'without drawn values the question is unchanged');
reset role;

select has_index('exams', 'attempt_items', 'attempt_items_no_params', array['question_id'], 'old items are found by question');

set local role qm_content;
select throws_ok($$select variables from exams.question_bank$$, '42501', null, 'another module cannot read the exams copy');
reset role;

set local role authenticated;
select throws_ok($$select params from exams.attempt_items$$, '42501', null, 'a student cannot read the drawn key');
reset role;

select * from finish();
rollback;
