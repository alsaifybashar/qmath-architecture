begin;
select plan(9);

grant usage on schema extensions to qm_profile;

insert into auth.users (id, aud, role, email) values ('eeeeeeee-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'admin.port@example.test');
insert into auth.sessions (id, user_id) values ('ffffffff-0000-4000-8000-00000000000f', 'eeeeeeee-0000-4000-8000-00000000000e');
insert into profile.identity_map (auth_user_id, user_id) values ('eeeeeeee-0000-4000-8000-00000000000e', '01JTESTADM1NP0RT0000000000');
insert into profile.users (user_id) values ('01JTESTADM1NP0RT0000000000');

set local role qm_profile;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTADM1NP0RT0000000000"}', true);
select throws_ok($$select profile.admin_user_by_email('admin.port@example.test')$$, '42501', null,
  'a student transaction cannot look up emails');
select throws_ok($$select profile.apply_suspension('01JTESTADM1NP0RT0000000000')$$, '42501', null,
  'a student transaction cannot change a ban');

select set_config('qm.actor', 'system', true);
select is(profile.admin_user_by_email('admin.port@EXAMPLE.test'), '01JTESTADM1NP0RT0000000000', 'email lookup normalises the input to the stored lower case');
select is(profile.admin_user_by_email('nobody@example.test'), null, 'an unknown email finds nobody');

update profile.users set status = 'suspended' where user_id = '01JTESTADM1NP0RT0000000000';
select profile.apply_suspension('01JTESTADM1NP0RT0000000000');
reset role;
select ok((select banned_until > now() + interval '99 years' from auth.users where id = 'eeeeeeee-0000-4000-8000-00000000000e')
      and not exists (select 1 from auth.sessions where user_id = 'eeeeeeee-0000-4000-8000-00000000000e'),
  'suspension bans the auth user and revokes its sessions');

set local role qm_profile;
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants)
values ('01JTESTDSRADM1N00000000000', '01JTESTADM1NP0RT0000000000', 'erasure', 'GRACE', 'student', now() + interval '7 days', '{content}');
update profile.users set status = 'active' where user_id = '01JTESTADM1NP0RT0000000000';
select profile.apply_suspension('01JTESTADM1NP0RT0000000000');
reset role;
select ok((select banned_until is not null from auth.users where id = 'eeeeeeee-0000-4000-8000-00000000000e'),
  'reinstating keeps the ban while an erasure is pending');

set local role qm_profile;
update profile.dsr set status = 'CANCELLED' where request_id = '01JTESTDSRADM1N00000000000';
select profile.apply_suspension('01JTESTADM1NP0RT0000000000');
reset role;
select ok((select banned_until is null from auth.users where id = 'eeeeeeee-0000-4000-8000-00000000000e'),
  'reinstating lifts the ban');

select ok(not has_function_privilege('authenticated', 'profile.apply_suspension(text)', 'execute')
      and not has_function_privilege('qm_content', 'profile.apply_suspension(text)', 'execute'),
  'only the profile module role can change a ban');
select ok(not has_function_privilege('authenticated', 'profile.admin_user_by_email(text)', 'execute')
      and not has_function_privilege('qm_content', 'profile.admin_user_by_email(text)', 'execute'),
  'only the profile module role can look up emails');

select * from finish();
rollback;
