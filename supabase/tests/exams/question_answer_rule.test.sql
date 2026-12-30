begin;
select plan(10);

grant usage on schema extensions to qm_content, qm_exams;

select has_column('exams', 'question_bank', 'answer_rule', 'a question can have an answer rule');
select has_column('exams', 'question_bank', 'typical_errors', 'and typical errors');

create function pg_temp.save(v integer, r jsonb, e jsonb) returns void language sql as $$
  insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, answer_rule, typical_errors, published_at)
  values ('01JTESTRV1E00000000000000' || v, '01JTESTRV1E00000000000000' || v, 1, 'symbolic', '{"en": "?", "sv": "?"}', '"1|2"', r, e, now())
$$;

select set_config('qm.actor', 'system', true);
set local role qm_exams;
select lives_ok($$select pg_temp.save(1, null, null)$$, 'a question saves without either');
select lives_ok($$select pg_temp.save(2, '{"kind": "antiderivative", "variable": "x"}', '[{"answer": "x", "feedback": {"en": "a", "sv": "a"}}]')$$, 'and with both');
select throws_ok($$select pg_temp.save(3, '{"kind": "set"}', null)$$, '23514', null, 'but not with an unknown rule');
select throws_ok($$select pg_temp.save(4, '{}', null)$$, '23514', null, 'nor with a rule that has no kind');
select throws_ok($$select pg_temp.save(5, null, '[]')$$, '23514', null, 'an empty list is null instead');
select throws_ok($$select pg_temp.save(6, null, '[1, 2, 3, 4, 5, 6]')$$, '23514', null, 'five typical errors at most');
select throws_ok($$select pg_temp.save(7, null, '{"answer": "x"}')$$, '23514', null, 'they are a list');
reset role;

set local role qm_content;
select throws_ok($$select answer_rule, typical_errors from exams.question_bank$$, '42501', null, 'another module cannot read them');
reset role;

select * from finish();
rollback;
