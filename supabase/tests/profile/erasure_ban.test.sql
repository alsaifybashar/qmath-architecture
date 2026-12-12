begin;
select plan(6);

grant usage on schema extensions to qm_profile;

insert into auth.users (id, aud, role, email) values ('cccccccc-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'ban@example.test');
insert into auth.sessions (id, user_id) values ('dddddddd-0000-4000-8000-00000000000d', 'cccccccc-0000-4000-8000-00000000000c');
insert into profile.identity_map (auth_user_id, user_id) values ('cccccccc-0000-4000-8000-00000000000c', '01JTESTBANNED0000000000000');
insert into profile.users (user_id) values ('01JTESTBANNED0000000000000');

set local role qm_profile;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTBANNED0000000000000"}', true);
select throws_ok($$select profile.ban_for_erasure('01JTESTBANNED0000000000000')$$, '42501', null,
  'no ban without an erasure in grace');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants)
values ('01JTESTDSRBAN0000000000000', '01JTESTBANNED0000000000000', 'erasure', 'GRACE', 'student', now() + interval '7 days', '{content}');
select lives_ok($$select profile.ban_for_erasure('01JTESTBANNED0000000000000')$$, 'the module bans a user whose erasure is in grace');
reset role;

select ok((select banned_until > now() + interval '99 years' from auth.users where id = 'cccccccc-0000-4000-8000-00000000000c'),
  'the auth user is banned');
select is((select count(*)::int from auth.sessions where user_id = 'cccccccc-0000-4000-8000-00000000000c'), 0,
  'and its sessions are revoked');
select ok(not has_function_privilege('supabase_auth_admin', 'profile.ban_for_erasure(text)', 'execute')
      and not has_function_privilege('qm_content', 'profile.ban_for_erasure(text)', 'execute'),
  'only the profile module role can call it');
select ok(not has_function_privilege('authenticated', 'profile.ban_for_erasure(text)', 'execute'), 'clients cannot');

select * from finish();
rollback;
