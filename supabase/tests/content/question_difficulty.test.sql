begin;
select plan(7);

grant usage on schema extensions to qm_content, qm_exams;

select has_column('content', 'questions', 'difficulty', 'questions have a difficulty');
select hasnt_column('exams', 'question_bank', 'difficulty', 'exams has none');

create function pg_temp.save(v integer, d text) returns void language sql as $$
  insert into content.questions (question_id, version, type, stem, answer_key, difficulty, author_id)
  values ('01JTESTD1FF00000000000000A', v, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', d, '01JTESTADM1N0000000000000A')
$$;

set local role qm_content;
select lives_ok($$select pg_temp.save(1, null)$$, 'a question saves without a level');
select lives_ok($$select pg_temp.save(2, 'easy')$$, 'and with easy');
select lives_ok($$select pg_temp.save(3, 'hard')$$, 'and with hard');
select throws_ok($$select pg_temp.save(4, 'extreme')$$, '23514', null, 'but not with another word');
reset role;

set local role qm_exams;
select throws_ok($$select difficulty from content.questions$$, '42501', null, 'the exams module cannot read it');
reset role;

select * from finish();
rollback;
