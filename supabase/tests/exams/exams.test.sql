begin;
select plan(62);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, columns and RLS.
select has_table('exams', t, format('exams.%s exists', t))
from unnest(array['question_bank', 'templates', 'attempts', 'attempt_items', 'exercise_attempts', 'review_requests',
                  'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'exams' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the exams schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['question_bank', 'templates', 'attempts', 'attempt_items', 'exercise_attempts',
     'review_requests']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'exams' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'exams' and table_name = t and column_name = 'created_at')),
  0, 'every exams table carries tenant_id and created_at'
);

-- Queues, helpers and the purge job.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['exams_events', 'exams_events_dlq', 'exams_symbolic', 'exams_symbolic_dlq']) as q;
select has_function('exams', 'read_events', 'exams.read_events exists');
select has_function('exams', 'erase_outbox', array['text'], 'exams.erase_outbox exists');
select is((select schedule from cron.job where jobname = 'exams-retention'), '0 4 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_exams', 'exams.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures (synthetic IDs), written as the module's system actor would.
select set_config('qm.actor', 'system', true);
insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count)
values ('01J7EX0T00000000000000000A', '01J7EX0C00000000000000000A', 1, '{"en": "Exam", "sv": "Prov"}', 3600, 2);
insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, published_at)
values ('01J7EX0Q00000000000000000A', '01J7EX0Q00000000000000000A', 1, 'numeric', '{"en": "2+2", "sv": "2+2"}', '4', now());
insert into exams.attempts (attempt_id, user_id, template_id, mode, seed, deadline)
values ('01J7EX0A00000000000000000B', '01J7EX0S00000000000000000B', '01J7EX0T00000000000000000A', 'timed', 7, now() + interval '1 hour');
insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position)
values ('01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000A', '01J7EX0S00000000000000000B', 1, 0),
       ('01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000B', '01J7EX0S00000000000000000B', 1, 1);
insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
values ('01J7EX0E00000000000000000B', '01J7EX0S00000000000000000B', '01J7EX0Q00000000000000000A', 1, '4');
insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason)
values ('01J7EX0R00000000000000000B', '01J7EX0S00000000000000000B', '01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000A', 'B''s own words');
-- Student A's open attempt, created by the module as the exam route does.
insert into exams.attempts (attempt_id, user_id, template_id, mode, seed, deadline)
values ('01J7EX0A00000000000000000A', '01J7EX0S00000000000000000A', '01J7EX0T00000000000000000A', 'timed', 42, now() + interval '1 hour');
insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position)
values ('01J7EX0A00000000000000000A', '01J7EX0Q00000000000000000A', '01J7EX0S00000000000000000A', 1, 0);

select set_config('qm.actor', '', true);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the exams schema.
create function pg_temp.denied(p_role text, p_sql text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(
  bool_and(pg_temp.denied(r, 'select 1 from exams.attempts limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from exams.question_bank limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason)
      values ('01J7EX0R00000000000000000Z', '01J7EX0S00000000000000000B', '01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000A', 'x')$$)),
  'no other module role can read or write exams tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner', 'qm_notifications',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A, through the exams module role with A's claims.
set local role qm_exams;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EX0S00000000000000000A"}', true);
select is((select count(*)::int from exams.attempts where user_id <> '01J7EX0S00000000000000000A'), 0, 'student A sees no attempt of student B');
select is((select count(*)::int from exams.attempt_items where user_id <> '01J7EX0S00000000000000000A'), 0, 'student A sees no answer of student B');
select is((select count(*)::int from exams.exercise_attempts), 0, 'student A sees no exercise attempt of student B');
select is((select count(*)::int from exams.templates), 1, 'student A can browse templates');
select is((select count(*)::int from exams.review_requests), 0, 'student A cannot read student B''s review request');

-- What a student may do: autosave answers while the attempt is open, submit it, ask for a review.
select is(
  pg_temp.affected($$update exams.attempt_items set answer = '"4"', answered_at = now() where attempt_id = '01J7EX0A00000000000000000A'$$),
  1, 'student A autosaves their own answer'
);
select lives_ok(
  $$insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason)
    values ('01J7EX0R00000000000000000A', '01J7EX0S00000000000000000A', '01J7EX0A00000000000000000A', '01J7EX0Q00000000000000000A', 'Please check step 2')$$,
  'student A asks for a review of their own item'
);

-- Everything else is the server's: seeds, deadlines, questions and grades.
select throws_ok(
  $$insert into exams.attempts (attempt_id, user_id, template_id, mode, seed, deadline)
    values ('01J7EX0A00000000000000000C', '01J7EX0S00000000000000000A', '01J7EX0T00000000000000000A', 'timed', 1, now() + interval '100 years')$$,
  '42501', null, 'student A cannot start an attempt with their own seed and deadline'
);
select throws_ok(
  $$insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position)
    values ('01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000Z', '01J7EX0S00000000000000000A', 1, 1)$$,
  '42501', null, 'student A cannot add an item, least of all to student B''s attempt'
);
select throws_ok(
  $$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
    values ('01J7EX0E00000000000000000A', '01J7EX0S00000000000000000A', '01J7EX0Q00000000000000000A', 1, '4')$$,
  '42501', null, 'student A cannot record an exercise attempt directly'
);
select throws_ok(
  $$update exams.attempts set deadline = now() + interval '1 year' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot extend their deadline'
);
select throws_ok(
  $$update exams.attempt_items set question_id = '01J7EX0Q00000000000000000Z' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot swap the question'
);
select throws_ok(
  $$update exams.attempt_items set attempt_id = '01J7EX0A00000000000000000B' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot move an item into student B''s attempt'
);
select throws_ok(
  $$update exams.attempt_items set score = 10, status = 'GRADED' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot grade their own answer'
);
select throws_ok(
  $$update exams.attempts set passed = true where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot mark their attempt passed'
);
select throws_ok(
  $$insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason)
    values ('01J7EX0R00000000000000000C', '01J7EX0S00000000000000000A', '01J7EX0A00000000000000000B', '01J7EX0Q00000000000000000B', 'x')$$,
  '23503', null, 'student A cannot file a review request against student B''s item'
);
select throws_ok(
  $$insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason, final_score)
    values ('01J7EX0R00000000000000000D', '01J7EX0S00000000000000000A', '01J7EX0A00000000000000000A', '01J7EX0Q00000000000000000A', 'x', 10)$$,
  '42501', null, 'student A cannot decide their own review request'
);
select is(
  pg_temp.affected($$update exams.review_requests set reason = 'edited' where request_id = '01J7EX0R00000000000000000A'$$),
  0, 'a review request cannot be edited by the student'
);
select is(
  pg_temp.affected($$update exams.attempt_items set answer = '"5"' where attempt_id = '01J7EX0A00000000000000000B'$$),
  0, 'student A cannot change student B answers'
);
select is(pg_temp.affected($$delete from exams.attempts where attempt_id = '01J7EX0A00000000000000000B'$$), 0,
  'student A cannot delete student B attempts');
select is(pg_temp.affected($$delete from exams.attempts where attempt_id = '01J7EX0A00000000000000000A'$$), 0,
  'student A cannot delete their own attempt either');
select is(pg_temp.affected($$update exams.question_bank set answer_key = '5'$$), 0,
  'a student transaction cannot change the question bank');

select throws_ok($$insert into exams.tombstones (user_id) values ('01J7EX0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');
select throws_ok($$insert into exams.processed_events (event_id) values ('01J7EX0E0000000000000000ZZ')$$, '42501', null,
  'student A cannot mark an event processed');

-- Submit closes the attempt for the student: no reopening, no late edits.
select lives_ok(
  $$update exams.attempts set status = 'SUBMITTED', submitted_at = now() where attempt_id = '01J7EX0A00000000000000000A'$$,
  'student A submits their own attempt'
);
select throws_ok(
  $$update exams.attempt_items set answer = '"cheat"' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot change an answer after submitting'
);
select throws_ok(
  $$update exams.attempts set status = 'ACTIVE' where attempt_id = '01J7EX0A00000000000000000A'$$,
  '42501', null, 'student A cannot reopen a submitted attempt'
);

-- The system actor grades, as the graders and jobs do.
select set_config('qm.actor', 'system', true);
select set_config('request.jwt.claims', '', true);
select is(
  pg_temp.affected($$update exams.attempt_items set status = 'GRADED', score = 1, max_score = 1, graded_at = now()
    where attempt_id = '01J7EX0A00000000000000000A'$$),
  1, 'the system actor grades an item'
);
select lives_ok(
  $$update exams.attempts set grading_status = 'COMPLETE', score = 1, max_score = 1, passed = true, graded_at = now()
    where attempt_id = '01J7EX0A00000000000000000A'$$,
  'and completes the attempt'
);
select lives_ok($$update exams.question_bank set answer_key = '4'$$, 'and maintains the question bank projection');
select is((select count(*)::int from exams.attempts), 2, 'the system actor sees every attempt');
select lives_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01J7EX0V00000000000000000A', 'qmath.exams', 'exam.started',
      jsonb_build_object('source', 'qmath.exams', 'detail-type', 'exam.started',
        'meta', jsonb_build_object('eventId', '01J7EX0V00000000000000000A'), 'data', '{}'::jsonb))$$,
  'qm_exams publishes exam.started through its outbox'
);
select throws_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01J7EX0V00000000000000000B', 'qmath.exams', 'content.published',
      jsonb_build_object('source', 'qmath.exams', 'detail-type', 'content.published',
        'meta', jsonb_build_object('eventId', '01J7EX0V00000000000000000B'), 'data', '{}'::jsonb))$$,
  '42501', null, 'qm_exams cannot publish an event it does not own'
);
select lives_ok($$select pgmq.send('exams_symbolic', '{"attemptId": "01J7EX0A00000000000000000A"}'::jsonb)$$,
  'qm_exams queues a symbolic grading job');
select is((select count(*)::int from pgmq.read('exams_symbolic', 30, 10)), 1, 'and reads it back');
reset role;

-- Constraints.
select throws_ok(
  $$insert into exams.attempts (attempt_id, user_id, mode, seed, deadline, status)
    values ('01J7EX0A00000000000000000D', '01J7EX0S00000000000000000A', 'timed', 1, now(), 'SUBMITTED')$$,
  '23514', null, 'a submitted attempt needs submitted_at'
);
select throws_ok(
  $$insert into exams.attempts (attempt_id, user_id, mode, seed, deadline) values ('not-a-ulid', '01J7EX0S00000000000000000A', 'timed', 1, now())$$,
  '23514', null, 'attempt IDs must be ULIDs'
);
select throws_ok(
  $$insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason)
    values ('01J7EX0R00000000000000000E', '01J7EX0S00000000000000000A', '01J7EX0A00000000000000000A', '01J7EX0Q0000000000000000ZZ', 'x')$$,
  '23503', null, 'a review request needs an item of the attempt'
);
select throws_ok(
  $$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status)
    values ('01J7EX0E00000000000000000C', '01J7EX0S00000000000000000A', '01J7EX0Q00000000000000000A', 1, '4', 'PENDING')$$,
  '23514', null, 'only known exercise statuses are accepted'
);

-- The purge removes what is left of a tombstoned user, and nobody else's rows.
insert into exams.tombstones (user_id) values ('01J7EX0S00000000000000000B');
select is(exams.purge_retention(), 2, 'the purge removes the tombstoned user''s attempt and exercise attempt');
select is((select count(*)::int from exams.attempt_items where user_id = '01J7EX0S00000000000000000B'), 0,
  'their attempt items cascade');
select is((select count(*)::int from exams.attempts where user_id = '01J7EX0S00000000000000000A'), 1,
  'other students keep their attempts');

select * from finish();
rollback;
