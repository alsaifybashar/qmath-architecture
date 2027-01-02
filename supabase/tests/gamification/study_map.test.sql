begin;
select plan(13);

select is((select count(*)::int from pg_class where oid in ('gamification.presence'::regclass, 'gamification.campus_sharing'::regclass) and relrowsecurity), 2, 'both tables have RLS');
select is((select count(*)::int from information_schema.columns where table_schema = 'gamification' and table_name in ('presence', 'campus_sharing')
  and column_name in ('tenant_id', 'created_at', 'updated_at')), 6, 'both tables carry tenant_id, created_at and updated_at');
select is((select schedule from cron.job where jobname = 'gamification-presence-purge'), '20 * * * *', 'presence is purged every hour');

grant usage on schema extensions to qm_gamification, qm_analytics;

set local role qm_gamification;
select set_config('qm.actor', 'system', true);
insert into gamification.presence (user_id, course_id, campus, seen_at) values
  ('01J7GM0S00000000000000000A', 'crs-1', 'liu', now()),
  ('01J7GM0S00000000000000000B', 'crs-1', null, now() - interval '61 minutes'),
  ('01J7GM0S00000000000000000C', 'crs-1', 'liu', now() - interval '59 minutes');
insert into gamification.campus_sharing (user_id, policy_version, granted_at) values ('01J7GM0S00000000000000000A', 'v1', now());
select throws_ok($$insert into gamification.presence (user_id, course_id, campus) values ('01J7GM0S00000000000000000D', 'crs-1', '130.236.1.2')$$,
  '23514', null, 'an address is not a campus');
select lives_ok($$select 1 from gamification.campus_sharing where user_id = '01J7GM0S00000000000000000A' for share$$, 'the module can lock the choice');

-- Student C reads only themselves, and writes nothing.
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"qm:uid":"01J7GM0S00000000000000000C"}', true);
select results_eq('select user_id from gamification.presence', $$values ('01J7GM0S00000000000000000C')$$, 'a student sees only their own presence');
select is((select count(*)::int from gamification.campus_sharing), 0, 'a student does not see the choice of another');
select throws_ok($$insert into gamification.campus_sharing (user_id, policy_version, granted_at) values ('01J7GM0S00000000000000000C', 'v1', now())$$,
  '42501', null, 'a student does not write the choice directly');

set local role qm_analytics;
select throws_ok('select 1 from gamification.presence', '42501', null, 'another module cannot read presence');
select throws_ok('select 1 from gamification.campus_sharing', '42501', null, 'another module cannot read the choice');
reset role;

-- The command of the job itself.
do $$ begin execute (select command from cron.job where jobname = 'gamification-presence-purge'); end $$;
select results_eq('select user_id from gamification.presence order by 1', $$values ('01J7GM0S00000000000000000A'), ('01J7GM0S00000000000000000C')$$,
  'rows older than an hour go, younger ones stay');

insert into gamification.tombstones (user_id) values ('01J7GM0S00000000000000000A');
select gamification.purge_retention();
select is((select count(*)::int from gamification.presence where user_id = '01J7GM0S00000000000000000A'), 0, 'a tombstoned user has no presence');
select is((select count(*)::int from gamification.campus_sharing), 0, 'and no choice');

select * from finish();
rollback;
