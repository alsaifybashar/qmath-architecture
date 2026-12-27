begin;
select plan(4);
grant usage on schema extensions to qm_exams;

-- Student B has many attempts among those of others (synthetic IDs), written as the module's system actor would.
select set_config('qm.actor', 'system', true);
insert into exams.question_bank (item_id, item_type, question_id, version, type, stem, answer_key, published_at)
select '01J7EXM0000000000000000X' || lpad(n::text, 2, '0'), 'exercise', '01J7EXM0000000000000000Q' || lpad(n::text, 2, '0'), 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now()
from generate_series(1, 50) n;
insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, correct)
select '01J7EXM0000000' || lpad(n::text, 12, '0'), '01J7EXM00000000000000000' || case when n % 20 = 0 then '0B' else lpad((n % 20)::text, 2, '0') end,
       '01J7EXM0000000000000000X' || lpad((n % 50 + 1)::text, 2, '0'), 1, 'false', 'GRADED', n % 3 = 0
from generate_series(1, 20000) n;
select set_config('qm.actor', '', true);
analyze exams.exercise_attempts;
analyze exams.question_bank;

-- The query of exams-repo mistakes, for the student ID in `uid`.
create function pg_temp.query(uid text) returns text language sql as $$
  select format('select x.attempt_id from exams.exercise_attempts x join exams.question_bank b on b.item_id = x.exercise_id
    where x.user_id = %L and x.correct = false and b.item_type = ''exercise'' and b.unpublished_at is null
      and not exists (select 1 from exams.exercise_attempts n where n.user_id = %1$L and n.exercise_id = x.exercise_id
                         and n.attempt_id > x.attempt_id and n.correct is not null)
    order by x.attempt_id desc limit 21', uid)
$$;
create function pg_temp.plan_of(q text) returns text language plpgsql as $$
declare line text; plan text := '';
begin
  for line in execute 'explain ' || q loop plan := plan || line || E'\n'; end loop;
  return plan;
end
$$;

set local role qm_exams;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EXM000000000000000000B"}', true);
select isnt_empty(pg_temp.query('01J7EXM000000000000000000B'), 'student B gets their own mistakes');
select unalike(pg_temp.plan_of(pg_temp.query('01J7EXM000000000000000000B')), '%Seq Scan on exercise_attempts%', 'without a scan of all attempts');
select alike(pg_temp.plan_of(pg_temp.query('01J7EXM000000000000000000B')), '%exercise_attempts_user%', 'but from the index by student');
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EXM000000000000000000A"}', true);
select is_empty(pg_temp.query('01J7EXM000000000000000000B'), 'student A gets none of B''s, even asking for B''s ID');
reset role;

select * from finish();
rollback;
