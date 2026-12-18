begin;
select plan(19);

create function pg_temp.env(p_request text, p_user text) returns jsonb language sql as $$
  select jsonb_build_object(
    'source', 'qmath.exams', 'detail-type', 'ai.grading.requested',
    'meta', jsonb_build_object('eventId', p_request, 'schemaVersion', 1, 'occurredAt', '2026-12-21T05:00:00Z',
                               'correlationId', p_request, 'producer', 'exams', 'tenantId', 'b2c'),
    'data', jsonb_build_object('requestId', p_request, 'kind', 'exam', 'attemptId', '01J7TV0T00000000000000000A',
                               'userId', p_user, 'tier', 'free', 'items', jsonb_build_array()));
$$;
create function pg_temp.queued() returns integer language sql as $$ select count(*)::int from pgmq.q_tutor_ai_grading $$;
grant usage on schema extensions to qm_tutor;

select col_default_is('tutor', 'pending_ai_grading', 'reason', 'budget'::text, 'existing parked rows were parked for budget');
select col_default_is('tutor', 'pending_ai_grading', 'daily_redrives', 0, 'and have had no daily re-drive');
select has_column('tutor', 'reservations', 'units', 'a reservation records the answers it counted');
select ok((select command from cron.job where jobname = 'ai-pending-redrive') like '%tutor.redrive_pending_ai_daily()%',
  'the 05:00 job runs the counting re-drive');
select ok(not has_function_privilege('anon', 'tutor.redrive_pending_ai_daily()', 'execute')
  and not has_function_privilege('authenticated', 'tutor.redrive_pending_ai_daily()', 'execute')
  and not has_function_privilege('service_role', 'tutor.redrive_pending_ai_daily()', 'execute'), 'only the module may re-drive');
select ok(not has_function_privilege('qm_exams', 'tutor.redrive_pending_ai_daily()', 'execute'), 'another module role may not re-drive');
select ok(not has_function_privilege('qm_tutor', 'tutor.sweep_reservations()', 'execute')
  and not has_function_privilege('service_role', 'tutor.sweep_reservations()', 'execute'), 'only pg_cron runs the sweep');

-- The free pool is full: the daily re-drive still sends, the cap-change re-drive does not.
set local role qm_tutor;
select set_config('qm.actor', 'system', true);
insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
values (9002, 100, 40, 60, 'test', 'ai-cap-recompute');
insert into tutor.spend_pools (month, tier, cap_micros, spent_micros, limits_version) values
  (date_trunc('month', now()), 'free', 40, 40, 9002), (date_trunc('month', now()), 'paid', 60, 0, 9002);
insert into tutor.pending_ai_grading (pending_id, envelope, reason) values
  ('01J7TV0P00000000000000000A', pg_temp.env('01J7TV0G00000000000000000A', '01J7TV0S00000000000000000A'), 'error'),
  ('01J7TV0P00000000000000000B', pg_temp.env('01J7TV0G00000000000000000B', '01J7TV0S00000000000000000B'), 'budget');
select throws_ok($$insert into tutor.pending_ai_grading (pending_id, envelope, reason)
  values ('01J7TV0P00000000000000000C', pg_temp.env('01J7TV0G00000000000000000C', '01J7TV0S00000000000000000A'), 'other')$$,
  '23514', null, 'a request is parked for budget or for errors');
insert into tutor.tombstones (user_id) values ('01J7TV0S00000000000000000B');
insert into tutor.processed_events (event_id) values ('01J7TV0G00000000000000000A');

select is(tutor.redrive_pending_ai(), 0, 'the cap-change re-drive needs pool headroom');
create temp table before as select pg_temp.queued() as n;
select is(tutor.redrive_pending_ai_daily(), 1, 'the daily re-drive sends without headroom, never a tombstoned user');
select is(pg_temp.queued() - (select n from before), 1, 'it is back on tutor_ai_grading');
select is((select daily_redrives from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000A'), 1,
  'the daily re-drive is counted');
select ok(not exists (select 1 from tutor.processed_events where event_id = '01J7TV0G00000000000000000A'),
  'the re-sent event is no longer marked processed');
select is(tutor.redrive_pending_ai_daily(), 0, 'a second run within the hour sends nothing');

update tutor.spend_pools set cap_micros = 1000 where tier = 'free';
update tutor.pending_ai_grading set last_redriven_at = now() - interval '2 hours';
select is(tutor.redrive_pending_ai(), 1, 'the cap-change re-drive sends once there is headroom');
select is((select daily_redrives from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000A'), 1,
  'and is not counted toward the 7');

select set_config('qm.actor', '', true);
select throws_ok('select tutor.redrive_pending_ai_daily()', '42501', null, 'not without the system actor');
reset role;

-- The sweep settles a grading reservation the grader abandoned at its worst case and gives its answers back.
insert into tutor.usage_counters (user_id, period, period_start, graded) values
  ('01J7TV0S00000000000000000A', 'month', date_trunc('month', now()), 3);
insert into tutor.reservations (reservation_id, user_id, month, tier, amount_micros, kind, units, created_at)
values ('01J7TV0R00000000000000000G', '01J7TV0S00000000000000000A', date_trunc('month', now()), 'paid', 25, 'grading', 2, now() - interval '1 hour');
update tutor.spend_pools set reserved_micros = 25 where tier = 'paid';
select tutor.sweep_reservations();
select is((select status || ' ' || actual_micros from tutor.reservations where reservation_id = '01J7TV0R00000000000000000G'),
  'settled 25', 'the abandoned grading reservation is settled at its worst case');
select is((select reserved_micros || ' ' || spent_micros || ' ' || (select graded || ' ' || spend_micros from tutor.usage_counters
            where user_id = '01J7TV0S00000000000000000A' and period = 'month')
          from tutor.spend_pools where tier = 'paid' and month = date_trunc('month', now())),
  '0 25 1 25', 'the pool counts it as spent and the student gets the answers back');

select * from finish();
rollback;
