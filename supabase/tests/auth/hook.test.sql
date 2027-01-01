begin;
select plan(17);

create function pg_temp.hook(p_auth text) returns jsonb language sql as $$
  select profile.access_token_hook(jsonb_build_object('user_id', p_auth,
    'claims', jsonb_build_object('sub', p_auth, 'aud', 'authenticated', 'role', 'authenticated', 'aal', 'aal1')))
$$;

select matches(pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' ->> 'qm:uid', '^[0-9A-HJKMNP-TV-Z]{26}$', 'first sign-in gets a ULID qm:uid');
select is(pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' ->> 'qm:uid',
          (select user_id from profile.identity_map where auth_user_id = '11111111-1111-4111-8111-111111111111'),
          'later sign-ins get the same qm:uid');
select is((select count(*)::int from profile.identity_map where auth_user_id = '11111111-1111-4111-8111-111111111111'), 1, 'no second mapping is minted');
select isnt(pg_temp.hook('22222222-2222-4222-8222-222222222222') -> 'claims' ->> 'qm:uid',
            pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' ->> 'qm:uid', 'different users get different IDs');
select is(pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' -> 'qm:roles', '["student"]'::jsonb, 'qm:roles falls back to student');
select is(pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' ->> 'aal', 'aal1', 'standard claims are kept');
select isnt(pg_temp.hook('11111111-1111-4111-8111-111111111111') -> 'claims' ->> 'qm:uid', '11111111-1111-4111-8111-111111111111', 'qm:uid is never the auth user ID');

-- Separate statements: a query does not see the rows that a function inserted within it.
create function pg_temp.first_token(p_auth text, p_name text) returns jsonb language sql as $$
  select profile.access_token_hook(jsonb_build_object('user_id', p_auth,
    'claims', jsonb_build_object('user_metadata', jsonb_build_object('locale', 'en', 'displayName', p_name))));
$$;
select pg_temp.first_token('33333333-3333-4333-8333-333333333333', ' Ada ');
select pg_temp.first_token('44444444-4444-4444-8444-444444444444', repeat('x', 81));
select is((select display_name from profile.users u join profile.identity_map m using (user_id)
           where m.auth_user_id = '33333333-3333-4333-8333-333333333333'), 'Ada',
          'first token copies a trimmed signup display name to the profile');
select results_eq($$select u.display_name from profile.users u join profile.identity_map m using (user_id)
                    where m.auth_user_id = '44444444-4444-4444-8444-444444444444'$$, $$values (null::text)$$,
                  'invalid metadata cannot exceed the profile name limit');

select throws_ok($$select profile.access_token_hook('{"claims": {}}'::jsonb)$$, 'P0001', null, 'an event without user_id fails, so no token is issued');
select throws_ok($$select profile.access_token_hook('{"user_id": "11111111-1111-4111-8111-111111111111"}'::jsonb)$$, 'P0001', null, 'an event without claims fails');

select ok(has_function_privilege('supabase_auth_admin', 'profile.access_token_hook(jsonb)', 'execute'), 'Supabase Auth can call the hook');
select ok(not has_function_privilege('authenticated', 'profile.access_token_hook(jsonb)', 'execute')
      and not has_function_privilege('anon', 'profile.access_token_hook(jsonb)', 'execute'), 'clients cannot call the hook');
select ok(not has_table_privilege('authenticated', 'profile.identity_map', 'select')
      and not has_table_privilege('supabase_auth_admin', 'profile.identity_map', 'select'), 'identity_map is readable only through the hook');

select is(
  (select array_agg(p.proname::text order by p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'profile' and has_function_privilege('supabase_auth_admin', p.oid, 'execute')),
  array['access_token_hook', 'before_self_service_signup'], 'Supabase Auth can execute only its profile hooks');

select is(
  (select array_agg(r.rolname::text order by r.rolname) from pg_roles r
   where r.rolname like 'qm\_%' and r.rolname <> 'qm_profile'
     and (has_table_privilege(r.oid, 'profile.identity_map', 'select')
          or has_function_privilege(r.oid, 'profile.access_token_hook(jsonb)', 'execute')
          or has_function_privilege(r.oid, 'profile.new_ulid()', 'execute'))),
  null, 'no other module role can read the map or call the hook');
select ok((select relrowsecurity from pg_class where oid = 'profile.identity_map'::regclass), 'identity_map has RLS enabled');

select * from finish();
rollback;
