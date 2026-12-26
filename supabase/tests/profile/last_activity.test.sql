begin;
select plan(9);

create function pg_temp.hook() returns text language sql as $$
  select profile.access_token_hook('{"user_id": "55555555-5555-4555-8555-555555555555", "claims": {}}') -> 'claims' ->> 'qm:uid'
$$;
create temp table uid as select pg_temp.hook() as v;
-- Sets the stored activity, issues a token and returns the activity after it.
create function pg_temp.after_token(p_before timestamptz) returns timestamptz language plpgsql as $$
begin
  update profile.users set last_active_at = p_before where user_id = (select v from uid);
  perform pg_temp.hook();
  return (select last_active_at from profile.users where user_id = (select v from uid));
end
$$;
insert into profile.identity_map (auth_user_id, user_id) values ('66666666-6666-4666-8666-666666666666', '01JPRF03A00000000000000THR');
insert into profile.users (user_id, last_active_at) values ('01JPRF03A00000000000000THR', '2020-01-01Z');

select is(pg_temp.after_token(now() - interval '23 months'), now(), 'a token issue moves last_active_at forward');
select is(pg_temp.after_token(date_trunc('day', now(), 'UTC') - interval '1 microsecond'), now(), 'activity yesterday (UTC) is replaced');
select is(pg_temp.after_token(date_trunc('day', now(), 'UTC')), date_trunc('day', now(), 'UTC'), 'a second token on the same UTC day writes nothing');
select is(pg_temp.after_token(now() + interval '1 day'), now() + interval '1 day', 'last_active_at never moves back');
select is((select last_active_at from profile.users where user_id = '01JPRF03A00000000000000THR'), '2020-01-01Z'::timestamptz, 'other students are untouched');

select ok((select 'lock_timeout=200ms' = any (proconfig) from pg_proc where oid = 'profile.record_activity(text)'::regprocedure),
          'a locked row cannot hold up the sign-in');
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'qm_profile', 'qm_admin']) r
   where has_function_privilege(r, 'profile.record_activity(text)', 'execute')),
  null, 'only the hook can record activity');

update profile.users set last_active_at = '2020-01-01Z' where user_id = (select v from uid);
create function pg_temp.refuse() returns trigger language plpgsql as $$ begin raise exception 'write refused'; end $$;
create trigger refuse before update on profile.users for each row execute function pg_temp.refuse();
select is(pg_temp.hook(), (select v from uid), 'a failed activity write still issues the token');
select is((select last_active_at from profile.users where user_id = (select v from uid)), '2020-01-01Z'::timestamptz, 'the failed write changed nothing');

select * from finish();
rollback;
