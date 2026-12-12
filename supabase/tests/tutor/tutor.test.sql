begin;
select plan(61);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_table('tutor', t, format('tutor.%s exists', t))
from unnest(array['conversations', 'messages', 'usage_counters', 'ai_limits', 'spend_pools', 'reservations', 'exam_locks',
                  'tier_projection', 'breakers', 'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'tutor' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the tutor schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['conversations', 'messages', 'usage_counters', 'ai_limits', 'spend_pools',
     'reservations', 'exam_locks', 'tier_projection', 'breakers']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'tutor' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'tutor' and table_name = t and column_name = 'created_at')),
  0, 'every tutor table carries tenant_id and created_at'
);
select has_column('tutor', 'messages', 'expires_at', 'Q&A has a retention column');

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['tutor_events', 'tutor_events_dlq', 'tutor_ai_grading', 'tutor_ai_grading_dlq']) as q;
select is((select schedule from cron.job where jobname = 'tutor-retention'), '15 4 * * *', 'the retention purge runs nightly');
select is((select schedule from cron.job where jobname = 'tutor-reservation-sweep'), '*/5 * * * *', 'stale reservations are swept');
select ok(not has_function_privilege('qm_tutor', 'tutor.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures, as the module's system actor.
select set_config('qm.actor', 'system', true);
insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
values (1, 100000000, 40000000, 60000000, 'launch', 'ai-cap-recompute');
insert into tutor.spend_pools (month, tier, cap_micros, limits_version) values
  (date_trunc('month', now()), 'free', 1000, 1), (date_trunc('month', now()), 'paid', 60000000, 1);
insert into tutor.conversations (conversation_id, user_id, locale)
values ('01J7TV0C00000000000000000B', '01J7TV0S00000000000000000B', 'sv');
insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
values ('01J7TV0M00000000000000000B', '01J7TV0C00000000000000000B', '01J7TV0S00000000000000000B', 'student', 'B frågar');
insert into tutor.usage_counters (user_id, period, period_start, questions)
values ('01J7TV0S00000000000000000B', 'month', '2026-12-01', 3);
select set_config('qm.actor', '', true);

select throws_ok(
  $$insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
    values (2, 100, 40, 50, 'x', 'ai-cap-recompute')$$,
  '23514', null, 'the global cap must equal the sum of the pools'
);
select throws_ok(
  $$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, model_id)
    values ('01J7TV0M00000000000000000Z', '01J7TV0C00000000000000000B', '01J7TV0S00000000000000000B', 'tutor', 'x', 'us.anthropic.claude')$$,
  '23514', null, 'only eu. inference profiles are recorded'
);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the tutor schema.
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
  bool_and(pg_temp.denied(r, 'select 1 from tutor.messages limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from tutor.spend_pools limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into tutor.conversations (conversation_id, user_id, locale)
      values ('01J7TV0C00000000000000000Z', '01J7TV0S00000000000000000B', 'sv')$$))
    and bool_and(pg_temp.denied(r, $$select tutor.reserve_spend('01J7TV0R00000000000000000Z', '01J7TV0S00000000000000000B', 'free', 1)$$)),
  'no other module role can read or write tutor tables or reserve spend'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_analytics', 'qm_adaptive', 'qm_planner', 'qm_notifications',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A through the tutor module role.
set local role qm_tutor;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7TV0S00000000000000000A"}', true);
select is((select count(*)::int from tutor.conversations), 0, 'student A sees no conversation of student B');
select is((select count(*)::int from tutor.messages), 0, 'student A sees no Q&A of student B');
select is((select count(*)::int from tutor.usage_counters), 0, 'student A sees no usage of student B');
select is((select count(*)::int from tutor.spend_pools), 0, 'a student transaction does not see the spend pools');
select lives_ok(
  $$insert into tutor.conversations (conversation_id, user_id, locale) values ('01J7TV0C00000000000000000A', '01J7TV0S00000000000000000A', 'en')$$,
  'student A opens their own conversation'
);
select throws_ok(
  $$insert into tutor.conversations (conversation_id, user_id, locale) values ('01J7TV0C00000000000000000C', '01J7TV0S00000000000000000B', 'en')$$,
  '42501', null, 'student A cannot open a conversation for student B'
);
select throws_ok(
  $$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
    values ('01J7TV0M00000000000000000A', '01J7TV0C00000000000000000A', '01J7TV0S00000000000000000A', 'tutor', 'fake answer')$$,
  '42501', null, 'student A cannot write Q&A, even in their own conversation'
);
select throws_ok(
  $$insert into tutor.usage_counters (user_id, period, period_start) values ('01J7TV0S00000000000000000A', 'month', '2026-12-01')$$,
  '42501', null, 'student A cannot create their own counters'
);
select is(pg_temp.affected($$update tutor.spend_pools set cap_micros = 999999999$$), 0, 'student A cannot raise a cap');
select throws_ok(
  $$select tutor.reserve_spend('01J7TV0R00000000000000000A', '01J7TV0S00000000000000000A', 'free', 1)$$,
  '42501', null, 'student A cannot reserve spend'
);
select is(pg_temp.affected($$delete from tutor.messages$$), 0, 'student A cannot delete Q&A');
select throws_ok($$insert into tutor.tombstones (user_id) values ('01J7TV0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');
select throws_ok($$insert into tutor.processed_events (event_id) values ('01J7TV0E00000000000000000A')$$, '42501', null,
  'student A cannot mark an event processed');

-- The module (system actor): the hard cap.
select set_config('qm.actor', 'system', true);
select set_config('request.jwt.claims', '', true);
select ok(tutor.reserve_spend('01J7TV0R00000000000000000A', '01J7TV0S00000000000000000A', 'free', 600),
  'a reservation within the pool succeeds');
select ok(not tutor.reserve_spend('01J7TV0R00000000000000000B', '01J7TV0S00000000000000000A', 'free', 500),
  'a reservation past the cap is refused before any Bedrock call');
select ok(not tutor.reserve_spend('01J7TV0R00000000000000000C', '01J7TV0S00000000000000000A', 'none', 1),
  'a tier without a pool fails closed');
select is((select reserved_micros from tutor.spend_pools where tier = 'free'), 600::bigint, 'only the accepted reservation is held');
select lives_ok($$select tutor.settle_spend('01J7TV0R00000000000000000A', 650)$$, 'settling at the actual cost');
select lives_ok($$select tutor.settle_spend('01J7TV0R00000000000000000A', 650)$$, 'a repeated settle is a no-op');
select results_eq($$select reserved_micros, spent_micros from tutor.spend_pools where tier = 'free'$$,
  $$values (0::bigint, 650::bigint)$$, 'moves the reservation to spent once');
select ok(tutor.reserve_spend('01J7TV0R00000000000000000D', '01J7TV0S00000000000000000A', 'free', 300),
  'the remaining headroom can be reserved');
select lives_ok($$select tutor.release_spend('01J7TV0R00000000000000000D')$$, 'a failed call releases its reservation');
select results_eq($$select reserved_micros, spent_micros from tutor.spend_pools where tier = 'free'$$,
  $$values (0::bigint, 650::bigint)$$, 'and frees the headroom');
select lives_ok($$select tutor.settle_spend('01J7TV0R00000000000000000D', 300)$$, 'a late settle after a release');
select results_eq($$select reserved_micros, spent_micros from tutor.spend_pools where tier = 'free'$$,
  $$values (0::bigint, 950::bigint)$$, 'still counts the cost, without releasing twice');
select throws_ok(
  $$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, expires_at)
    values ('01J7TV0M00000000000000000D', '01J7TV0C00000000000000000A', '01J7TV0S00000000000000000A', 'tutor', 'x', 'infinity')$$,
  '23514', null, 'Q&A cannot be kept past 180 days'
);
select throws_ok($$update tutor.ai_limits set reason = 'edited'$$, '42501', null, 'limit versions are never edited');
select lives_ok(
  $$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, model_id, route, cost_micros)
    values ('01J7TV0M00000000000000000A', '01J7TV0C00000000000000000A', '01J7TV0S00000000000000000A', 'tutor', 'svar', 'eu.anthropic.claude-haiku-5-5', 'R1', 650)$$,
  'the module stores the scrubbed answer'
);
select throws_ok(
  $$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
    values ('01J7TV0M00000000000000000C', '01J7TV0C00000000000000000A', '01J7TV0S00000000000000000B', 'tutor', 'x')$$,
  '23503', null, 'a message belongs to the conversation owner'
);
select lives_ok($$select count(*) from tutor.read_events(1, 30, 5, 'tutor_ai_grading')$$, 'qm_tutor reads its AI-grading queue');
reset role;

-- Jobs.
insert into tutor.reservations (reservation_id, user_id, month, tier, amount_micros, created_at)
values ('01J7TV0R00000000000000000E', '01J7TV0S00000000000000000A', date_trunc('month', now()), 'paid', 100, now() - interval '1 hour');
update tutor.spend_pools set reserved_micros = 100 where tier = 'paid';
select is(tutor.sweep_reservations(), 1, 'the sweep releases a reservation its request abandoned');
select is((select reserved_micros from tutor.spend_pools where tier = 'paid'), 0::bigint, 'and frees the paid pool');
update tutor.messages set expires_at = now() - interval '1 second' where message_id = '01J7TV0M00000000000000000B';
insert into tutor.tombstones (user_id) values ('01J7TV0S00000000000000000A');
select lives_ok($$select tutor.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from tutor.messages where message_id = '01J7TV0M00000000000000000B'), 0, 'expired Q&A is purged after 180 days');
select is((select count(*)::int from tutor.conversations where user_id = '01J7TV0S00000000000000000A'), 0,
  'a tombstoned user''s conversations and Q&A are gone');
select is((select count(*)::int from tutor.usage_counters where user_id = '01J7TV0S00000000000000000B'), 1,
  'other users keep their counters');

select * from finish();
rollback;
