begin;
select plan(44);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_table('analytics', t, format('analytics.%s exists', t))
from unnest(array['pseudonyms', 'consent', 'events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics', 'daily_aggregates',
                  'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'analytics' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table or partition in the analytics schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['pseudonyms', 'consent', 'events_raw', 'daily_activity', 'ux_funnel',
     'tutor_topics', 'daily_aggregates']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'analytics' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'analytics' and table_name = t and column_name = 'created_at')),
  0, 'every analytics table carries tenant_id and created_at'
);
select is(
  (select count(*)::int from information_schema.columns where table_schema = 'analytics' and column_name = 'user_id'
     and table_name not in ('pseudonyms', 'consent', 'tombstones', 'idempotency_keys')),
  0, 'besides tombstones and idempotency keys, only the mapping and the consent copy hold a qmathUserId'
);
select is(
  (select partstrat::text || ':' || (select attname from pg_attribute where attrelid = partrelid and attnum = partattrs[0])
   from pg_partitioned_table where partrelid = 'analytics.events_raw'::regclass),
  'r:created_at', 'raw events are range-partitioned on created_at'
);
select has_table('analytics', 'events_raw_' || to_char(now() at time zone 'UTC', 'YYYYMM'), 'this month has a partition');
select has_table('analytics', 'events_raw_' || to_char((now() at time zone 'UTC') + interval '1 month', 'YYYYMM'),
  'next month has a partition');
select is(
  (select string_agg(a.attname::text, ',') from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
   where i.indrelid = 'analytics.pseudonyms'::regclass),
  'user_id', 'the pseudonym mapping has no reverse index'
);

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['analytics_events', 'analytics_events_dlq']) as q;
select is((select schedule from cron.job where jobname = 'analytics-retention'), '45 3 * * *', 'the retention purge runs nightly');
select is((select schedule from cron.job where jobname = 'analytics-partitions'), '5 0 * * *', 'partitions are created ahead');
select ok(not has_function_privilege('qm_analytics', 'analytics.purge_retention()', 'execute')
  and not has_function_privilege('qm_analytics', 'analytics.create_partitions(integer)', 'execute'), 'only cron runs the jobs');
select lives_ok($$select analytics.create_partitions()$$, 'creating partitions is idempotent');

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- The module role, as the system actor (ingest, consumer).
set local role qm_analytics;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into analytics.pseudonyms (user_id) values ('01J7AN0S00000000000000000A'), ('01J7AN0S00000000000000000B')$$,
  'the module creates pseudonyms'
);
insert into analytics.consent (user_id, analytics, device_signals, policy_version, source_event_at) values
  ('01J7AN0S00000000000000000A', true, false, '2026-12', now()), ('01J7AN0S00000000000000000B', true, true, '2026-12', now());
select lives_ok(
  $$insert into analytics.events_raw (event_id, pseudo_id, category, name, occurred_at)
    select '01J7AN0E00000000000000000' || right(user_id, 1), pseudo_id, 'analytics', 'lesson.opened', now()
    from analytics.pseudonyms$$,
  'the module inserts pseudonymous raw events'
);
insert into analytics.daily_activity (pseudo_id, day, lessons_completed)
select pseudo_id, current_date, 1 from analytics.pseudonyms;
select throws_ok($$update analytics.pseudonyms set pseudo_id = gen_random_uuid()$$, '42501', null, 'a pseudonym never changes');
select throws_ok($$update analytics.events_raw set name = 'x'$$, '42501', null, 'raw events are append-only');
select throws_ok(
  $$insert into analytics.daily_aggregates (day, metric, value, subjects) values (current_date, 'lessons', 9, 9)$$,
  '23514', null, 'an aggregate cell needs at least 10 learners'
);
select set_config('qm.actor', '', true);
reset role;

-- No other module role can read or write the analytics schema.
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
  bool_and(pg_temp.denied(r, 'select 1 from analytics.pseudonyms limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from analytics.events_raw limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from analytics.daily_aggregates limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into analytics.consent (user_id, analytics, device_signals, policy_version, source_event_at)
      values ('01J7AN0S00000000000000000Z', true, true, 'x', now())$$)),
  'no other module role can read or write analytics tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_adaptive', 'qm_planner', 'qm_notifications',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A through the analytics module role, without the system actor.
set local role qm_analytics;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AN0S00000000000000000A"}', true);
select is((select count(*)::int from analytics.pseudonyms), 0, 'a student transaction cannot read the pseudonym mapping');
select is((select count(*)::int from analytics.events_raw), 0, 'a student transaction cannot read raw events');
select is((select count(*)::int from analytics.daily_activity), 0, 'a student transaction cannot read curated rows');
select results_eq($$select user_id from analytics.consent$$, $$values ('01J7AN0S00000000000000000A')$$,
  'student A reads their own consent copy and not student B''s');
select is(pg_temp.affected($$update analytics.consent set analytics = false$$), 0, 'student A cannot change consent');
select throws_ok($$insert into analytics.pseudonyms (user_id) values ('01J7AN0S00000000000000000C')$$, '42501', null,
  'student A cannot create a pseudonym');
select throws_ok(
  $$insert into analytics.events_raw (event_id, pseudo_id, category, name, occurred_at)
    values ('01J7AN0E00000000000000000Z', gen_random_uuid(), 'analytics', 'x', now())$$,
  '42501', null, 'student A cannot insert raw events directly'
);
select is(pg_temp.affected($$delete from analytics.daily_activity$$), 0, 'student A cannot delete curated rows');
select throws_ok($$insert into analytics.tombstones (user_id) values ('01J7AN0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user');
reset role;

-- Retention purge (runs as the job owner).
create table analytics.events_raw_test partition of analytics.events_raw
  for values from (minvalue) to (date_trunc('month', now() at time zone 'UTC') at time zone 'UTC');
insert into analytics.events_raw (event_id, pseudo_id, category, name, occurred_at, created_at)
select '01J7AN0E0000000000000000ZA', pseudo_id, 'analytics', 'old', now() - interval '31 days', now() - interval '31 days'
from analytics.pseudonyms where user_id = '01J7AN0S00000000000000000A';
insert into analytics.daily_activity (pseudo_id, day)
select pseudo_id, current_date - 800 from analytics.pseudonyms where user_id = '01J7AN0S00000000000000000A';
insert into analytics.tombstones (user_id) values ('01J7AN0S00000000000000000B');
select lives_ok($$select analytics.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from analytics.events_raw where name = 'old'), 0, 'raw events older than 30 days are purged');
select is((select count(*)::int from analytics.daily_activity where day < current_date - 730), 0,
  'curated rows older than 24 months are purged');
select is((select count(*)::int from analytics.pseudonyms where user_id = '01J7AN0S00000000000000000B')
  + (select count(*)::int from analytics.consent where user_id = '01J7AN0S00000000000000000B'), 0,
  'a tombstoned user''s mapping and consent copy are gone');
select results_eq($$select count(*)::int from analytics.events_raw$$, $$values (1)$$,
  'only the tombstoned user''s raw events went with them');
select results_eq($$select count(*)::int from analytics.daily_activity$$, $$values (1)$$,
  'other users keep their curated rows');

select * from finish();
rollback;
