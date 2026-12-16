begin;
select plan(7);

grant usage on schema extensions to qm_profile;

insert into profile.erased (user_id, erasure_request_id) values ('01JTESTERASED0000000000000', '01JTESTERASEDREQ0000000000');

set local role qm_profile;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTERASED0000000000000"}', true);
select is((select count(*)::int from profile.erased), 0, 'the student transaction still cannot read profile.erased');
select ok(profile.caller_erased(), 'an erased caller is reported erased');
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTLIVE000000000000000"}', true);
select ok(not profile.caller_erased(), 'another caller is not');
select set_config('request.jwt.claims', '{}', true);
select ok(not profile.caller_erased(), 'a caller without qm:uid is not');
reset role;

select ok((select proconfig from pg_proc where oid = 'profile.caller_erased()'::regprocedure) @> array['search_path=pg_catalog'],
  'search_path is pinned');
select ok(not has_function_privilege('qm_content', 'profile.caller_erased()', 'execute')
      and not has_function_privilege('supabase_auth_admin', 'profile.caller_erased()', 'execute')
      and not has_function_privilege('service_role', 'profile.caller_erased()', 'execute'),
  'only the profile module role can call it');
select ok(not has_function_privilege('authenticated', 'profile.caller_erased()', 'execute')
      and not has_function_privilege('anon', 'profile.caller_erased()', 'execute'), 'clients cannot');

select * from finish();
rollback;
