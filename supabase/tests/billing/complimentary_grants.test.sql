begin;
select plan(19);

select has_table('billing', 'complimentary_grants', 'billing.complimentary_grants exists');
select columns_are('billing', 'complimentary_grants',
  array['grant_id', 'user_id', 'tenant_id', 'until', 'granted_by', 'revoked_at', 'ended_at', 'created_at', 'updated_at', 'event_created'],
  'grants hold IDs and times only; the reason stays in the admin audit log');
select ok((select relrowsecurity from pg_class where oid = 'billing.complimentary_grants'::regclass), 'RLS is on');
select policies_are('billing', 'complimentary_grants', array['complimentary_grants_system', 'complimentary_grants_own_read'],
  'the module writes; a student only reads their own');
select is((select schedule from cron.job where jobname = 'billing-complimentary'), '* * * * *', 'the end-of-grant job runs every minute when due');

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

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
  bool_and(pg_temp.denied(r, 'select 1 from billing.complimentary_grants limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
                                     values ('01J7BB0G00000000000000000Z', '01J7BB0S00000000000000000Z', now() + interval '1 day', '01J7BB0D00000000000000000Z')$$)),
  'no other module role can read or write grants'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner',
                  'qm_notifications', 'qm_gamification', 'qm_admin', 'authenticated', 'anon']) as r;

-- The module (system actor) writes a grant for student A.
set local role qm_billing;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
    values ('01J7BB0G00000000000000000A', '01J7BB0S00000000000000000A', now() + interval '30 days', '01J7BB0D00000000000000000A')$$,
  'qm_billing as the system actor writes a grant');
select lives_ok(
  $$update billing.complimentary_grants set event_created = now() where grant_id = '01J7BB0G00000000000000000A' returning event_created$$,
  'qm_billing as the system actor records and reads the event version of a grant');
select throws_ok(
  $$insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
    values ('01J7BB0G00000000000000000B', '01J7BB0S00000000000000000A', now() - interval '1 day', '01J7BB0D00000000000000000A')$$,
  '23514', null, 'a grant must end after it is made');
select throws_ok(
  $$insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
    values ('01J7BB0G00000000000000000C', 'a@example.com', now() + interval '1 day', '01J7BB0D00000000000000000A')$$,
  '23514', null, 'a grant names a ULID, never an email');

insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
values ('01J7BB0G00000000000000000F', '01J7BB0S00000000000000000C', now() + interval '30 days', '01J7BB0D00000000000000000A');

-- Student A through the module role with A's claims: reads their own grant (GET /v1/subscription), nobody else's.
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7BB0S00000000000000000A"}', true);
select is((select array_agg(grant_id) from billing.complimentary_grants), array['01J7BB0G00000000000000000A'], 'a student sees only their own grant');
select is((select count(*)::int from billing.complimentary_grants where user_id = '01J7BB0S00000000000000000C'), 0, 'not another student''s');
select throws_ok($$select granted_by from billing.complimentary_grants$$, '42501', null,
  'a student cannot read who granted their premium');
select is_empty($$update billing.complimentary_grants set until = now() + interval '10 years' returning 1$$,
  'a student cannot extend their own grant');
select throws_ok(
  $$insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
    values ('01J7BB0G00000000000000000D', '01J7BB0S00000000000000000A', now() + interval '1 day', '01J7BB0S00000000000000000A')$$,
  '42501', null, 'a student cannot grant themselves premium');
select set_config('request.jwt.claims', '', true);
reset role;

-- Retention: the purge removes a tombstoned user's grants and keeps everyone else's.
select ok(not has_function_privilege('qm_billing', 'billing.purge_retention()', 'execute'), 'only cron runs the purge');
insert into billing.complimentary_grants (grant_id, user_id, until, granted_by)
values ('01J7BB0G00000000000000000E', '01J7BB0S00000000000000000B', now() + interval '1 day', '01J7BB0D00000000000000000A');
insert into billing.tombstones (user_id) values ('01J7BB0S00000000000000000B');
select lives_ok($$select billing.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from billing.complimentary_grants where user_id = '01J7BB0S00000000000000000B'), 0,
  'a tombstoned user''s grants are purged');
select is((select count(*)::int from billing.complimentary_grants where user_id = '01J7BB0S00000000000000000A'), 1,
  'other users keep theirs');

select * from finish();
rollback;
