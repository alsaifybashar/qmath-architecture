begin;
select plan(20);

create function pg_temp.env(p_request text, p_user text, p_tier text) returns jsonb language sql as $$
  select jsonb_build_object(
    'source', 'qmath.exams', 'detail-type', 'ai.grading.requested',
    'meta', jsonb_build_object('eventId', p_request, 'schemaVersion', 1, 'occurredAt', '2026-12-14T05:00:00Z',
                               'correlationId', p_request, 'producer', 'exams', 'tenantId', 'b2c'),
    'data', jsonb_build_object('requestId', p_request, 'kind', 'exam', 'attemptId', '01J7TV0T00000000000000000A',
                               'userId', p_user, 'tier', p_tier,
                               'items', jsonb_build_array(jsonb_build_object(
                                 'questionId', '01J7TV0Q00000000000000000A',
                                 'answerS3Key', p_user || '/01J7TV0T00000000000000000A/01J7TV0Q00000000000000000A.json',
                                 'gradingPackKey', 'grading-packs/01J7TV0Q00000000000000000A/1.json', 'maxScore', 4))));
$$;
create function pg_temp.queued() returns integer language sql as $$ select count(*)::int from pgmq.q_tutor_ai_grading $$;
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
grant usage on schema extensions to qm_tutor, qm_exams;

select has_table('tutor', 'pending_ai_grading', 'the parking table exists');
select columns_are('tutor', 'pending_ai_grading', array['pending_id', 'envelope', 'request_id', 'user_id', 'tier',
  'tenant_id', 'attempts', 'parked_at', 'last_redriven_at', 'created_at', 'updated_at', 'reason', 'daily_redrives'],
  'it holds IDs and keys only');
select ok((select relrowsecurity from pg_class where oid = 'tutor.pending_ai_grading'::regclass), 'RLS is on');
select is((select schedule from cron.job where jobname = 'ai-pending-redrive'), '0 5 * * *', 'the re-drive runs at 05:00');

-- Fixtures: the free pool is full, the paid pool has headroom.
set local role qm_tutor;
select set_config('qm.actor', 'system', true);
insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
values (9001, 100, 40, 60, 'test', 'ai-cap-recompute');
insert into tutor.spend_pools (month, tier, cap_micros, spent_micros, limits_version) values
  (date_trunc('month', now()), 'free', 40, 40, 9001), (date_trunc('month', now()), 'paid', 60, 10, 9001);
select lives_ok($$insert into tutor.pending_ai_grading (pending_id, envelope) values
  ('01J7TV0P00000000000000000A', pg_temp.env('01J7TV0G00000000000000000A', '01J7TV0S00000000000000000A', 'paid')),
  ('01J7TV0P00000000000000000B', pg_temp.env('01J7TV0G00000000000000000B', '01J7TV0S00000000000000000B', 'free')),
  ('01J7TV0P00000000000000000C', pg_temp.env('01J7TV0G00000000000000000C', '01J7TV0S00000000000000000C', 'paid'))$$,
  'the grader parks requests as the system actor');
select is((select user_id || ' ' || tier from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000A'),
  '01J7TV0S00000000000000000A paid', 'request, user and tier come from the envelope');
select throws_ok($$insert into tutor.pending_ai_grading (pending_id, envelope)
  values ('01J7TV0P00000000000000000D', pg_temp.env('01J7TV0G00000000000000000A', '01J7TV0S00000000000000000A', 'paid'))$$,
  '23505', null, 'one parked row per request');
select throws_ok($$insert into tutor.pending_ai_grading (pending_id, envelope)
  values ('01J7TV0P00000000000000000E', pg_temp.env('01J7TV0G00000000000000000E', 'jane@example.com', 'paid'))$$,
  '23514', null, 'the user is a qmathUserId, never an email');
select throws_ok($$insert into tutor.pending_ai_grading (pending_id, envelope)
  values ('01J7TV0P00000000000000000F', jsonb_set(pg_temp.env('01J7TV0G00000000000000000F', '01J7TV0S00000000000000000A', 'paid'), '{detail-type}', '"exam.graded"'))$$,
  '23514', null, 'only ai.grading.requested is parked');
insert into tutor.tombstones (user_id) values ('01J7TV0S00000000000000000C');
-- The drain recorded the event when the grader parked it.
insert into tutor.processed_events (event_id) values ('01J7TV0G00000000000000000A');

-- A student sees nothing, even their own parked request; the system actor flag is required.
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7TV0S00000000000000000A"}', true);
select is((select count(*)::int from tutor.pending_ai_grading), 0, 'a student cannot read parked requests');
select throws_ok('select tutor.redrive_pending_ai()', '42501', null, 'a student transaction cannot re-drive');
select set_config('request.jwt.claims', '', true);
reset role;

select ok(pg_temp.denied('qm_exams', 'select 1 from tutor.pending_ai_grading'), 'another module role is denied');
select ok(not has_function_privilege('anon', 'tutor.redrive_pending_ai()', 'execute')
  and not has_function_privilege('authenticated', 'tutor.redrive_pending_ai()', 'execute'), 'only the module may re-drive');

-- Re-drive: only the paid row goes (free pool full, user C tombstoned).
select set_config('qm.actor', 'system', true);
create temp table before as select pg_temp.queued() as n;
select is(tutor.redrive_pending_ai(), 1, 'one request has headroom');
select is(pg_temp.queued() - (select n from before),  1, 'it is back on tutor_ai_grading');
select is(
  (select message -> 'data' ->> 'requestId' from pgmq.q_tutor_ai_grading order by msg_id desc limit 1),
  '01J7TV0G00000000000000000A', 'the original envelope is re-sent'
);
select is((select attempts from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000A'), 1,
  'the attempt is counted and the row stays until the grader finishes');
select ok(not exists (select 1 from tutor.processed_events where event_id = '01J7TV0G00000000000000000A'),
  'the re-sent event is no longer marked processed, so the drain hands it to the grader');
select is(tutor.redrive_pending_ai(), 0, 'a second run within the hour sends nothing');
select set_config('qm.actor', '', true);

-- Retention: rows past 60 days and rows of tombstoned users are purged.
update tutor.pending_ai_grading set created_at = now() - interval '61 days' where request_id = '01J7TV0G00000000000000000B';
select tutor.purge_retention();
select is((select array_agg(request_id order by request_id) from tutor.pending_ai_grading), array['01J7TV0G00000000000000000A'],
  'the purge removes stale and tombstoned parked requests');

select * from finish();
rollback;
