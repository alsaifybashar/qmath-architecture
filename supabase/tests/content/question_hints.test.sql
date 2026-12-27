begin;
select plan(9);

grant usage on schema extensions to qm_content, qm_profile, qm_exams;

select has_column('content', 'questions', 'hints', 'questions have hints');
select hasnt_column('exams', 'question_bank', 'hints', 'exams, which a timed exam reads, has none');

create function pg_temp.save(v integer, h jsonb) returns void language sql as $$
  insert into content.questions (question_id, version, type, stem, answer_key, hints, author_id)
  values ('01JTESTH1NTS00000000000000', v, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', h, '01JTESTADM1N0000000000000A')
$$;

set local role qm_content;
select lives_ok($$select pg_temp.save(1, null)$$, 'a question saves without hints');
select lives_ok($$select pg_temp.save(2, '[{"en": "a", "sv": "a"}, {"en": "b", "sv": "b"}, {"en": "c", "sv": "c"}]')$$, 'and with three');
select throws_ok($$select pg_temp.save(3, '[{"en": "a", "sv": "a"}, {"en": "b", "sv": "b"}, {"en": "c", "sv": "c"}, {"en": "d", "sv": "d"}]')$$,
  '23514', null, 'but not with four');
select throws_ok($$select pg_temp.save(4, '[]')$$, '23514', null, 'an empty list is null instead');
select throws_ok($$select pg_temp.save(5, '[{"en": "a", "sv": "a"}, {"en": "b"}]')$$, '23514', null, 'every hint needs both locales');
select throws_ok($$select pg_temp.save(6, '{"en": "a", "sv": "a"}')$$, '23514', null, 'hints are a list');
reset role;

set local role qm_exams;
select throws_ok($$select hints from content.questions$$, '42501', null, 'the exams module cannot read hints');
reset role;

select * from finish();
rollback;
