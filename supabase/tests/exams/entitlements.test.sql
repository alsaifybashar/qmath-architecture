begin;
select plan(8);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

select has_table('exams', 'entitlements', 'exams.entitlements exists');
select ok((select relrowsecurity from pg_class where oid = 'exams.entitlements'::regclass), 'exams.entitlements has RLS');

-- No other module role, and no plain Supabase role, can read the copy.
create function pg_temp.denied(p_role text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin
    perform 1 from exams.entitlements limit 1;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(
  bool_and(pg_temp.denied(r)),
  'only qm_exams can read exams.entitlements'
) from unnest(array['qm_profile', 'qm_content', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner', 'qm_notifications',
                    'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

select set_config('qm.actor', 'system', true);
insert into exams.entitlements (user_id, tier) values ('01J7EX0S00000000000000000A', 'premium'), ('01J7EX0S00000000000000000B', 'free');
select set_config('qm.actor', '', true);

grant usage on schema extensions to qm_exams;
set local role qm_exams;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EX0S00000000000000000A"}', true);
select is((select array_agg(tier) from exams.entitlements), array['premium'], 'a student reads only their own copy');
select is(pg_temp.affected($$update exams.entitlements set tier = 'free'$$), 0, 'a student cannot change a tier');
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from exams.entitlements), 2, 'the system actor sees every copy');
reset role;

insert into exams.tombstones (user_id) values ('01J7EX0S00000000000000000B');
select ok(exams.purge_retention() >= 1, 'the purge reports deleted rows');
select is((select array_agg(user_id) from exams.entitlements), array['01J7EX0S00000000000000000A'], 'the purge clears a tombstoned user''s copy');

select * from finish();
rollback;
