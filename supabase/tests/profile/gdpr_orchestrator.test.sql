begin;
select plan(17);

grant usage on schema extensions to qm_profile;

-- Synthetic users: A has an erasure past its grace, B one still in grace.
insert into auth.users (id, aud, role, email, banned_until) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'gdpr-a@example.test', now() + interval '100 years');
insert into profile.identity_map (auth_user_id, user_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', '01JTESTGDPRA0000000000000A'),
  ('aaaaaaaa-0000-4000-8000-0000000000b1', '01JTESTGDPRB0000000000000B');
insert into profile.users (user_id) values ('01JTESTGDPRA0000000000000A'), ('01JTESTGDPRB0000000000000B');
insert into profile.consent_log (consent_id, user_id, analytics, device_signals, marketing_email, policy_version, banner_hash)
values ('01JTESTC0NSENTGDPR00000001', '01JTESTGDPRA0000000000000A', true, false, false, '2026-12', 'b1');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants, created_at) values
  ('01JTESTDSRGDPRA00000000001', '01JTESTGDPRA0000000000000A', 'erasure', 'GRACE', 'student', now() - interval '1 minute', '{content,billing}', '2026-12-04T10:00:00Z'),
  ('01JTESTDSRGDPRB00000000001', '01JTESTGDPRB0000000000000B', 'erasure', 'GRACE', 'admin', now() + interval '1 day', '{content}', now());
insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants)
values ('01JTESTDSRGDPRA00000000002', '01JTESTGDPRA0000000000000A', 'export', 'READY', 'student', '{content}');

select throws_ok($$insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at)
  values ('01JTESTDSRGDPRX00000000001', '01JTESTGDPRX0000000000000X', 'erasure', 'GRACE', 'student', now())$$,
  '23514', null, 'an erasure tracker needs participants');

select is(profile.erasure_execute(), 1, 'erasure-execute starts only erasures whose grace has ended');
select is((select status from profile.dsr where request_id = '01JTESTDSRGDPRA00000000001'), 'IN_PROGRESS', 'A is in progress');
select is((select status from profile.dsr where request_id = '01JTESTDSRGDPRB00000000001'), 'GRACE', 'B stays in grace');
select is((select envelope -> 'data' from profile.outbox where detail_type = 'user.deleted'),
  '{"userId": "01JTESTGDPRA0000000000000A", "erasureRequestId": "01JTESTDSRGDPRA00000000001", "requestedBy": "self", "requestedAt": "2026-12-04T10:00:00Z"}'::jsonb,
  'user.deleted carries IDs and the request time');
select is((select envelope -> 'meta' ->> 'producer' from profile.outbox where detail_type = 'user.deleted'), 'profile', 'with a profile envelope');
select is(profile.erasure_execute(), 0, 'a second run does nothing');
select ok(exists (select 1 from cron.job where jobname = 'erasure-execute' and schedule = '5 * * * *'), 'the job runs hourly');

set local role qm_profile;
select set_config('qm.actor', 'system', true);
select throws_ok($$select profile.erase_user_rows('01JTESTDSRGDPRA00000000001')$$, '42501', null,
  'rows are not erased before every participant is done');
update profile.dsr set completed_participants = '{billing,content}' where request_id = '01JTESTDSRGDPRA00000000001';
select is(profile.erase_user_rows('01JTESTDSRGDPRA00000000001'),
  '{"users": 1, "consentLog": 1, "dsr": 1, "idempotencyKeys": 0}'::jsonb, 'then the module role erases them, consent log included');
select is((select count(*)::int from profile.dsr where user_id = '01JTESTGDPRA0000000000000A'), 1, 'only the erasure tracker is kept');
select throws_ok($$select profile.delete_auth_user('01JTESTGDPRA0000000000000A')$$, '42501', null,
  'the auth user is not deleted before the user is recorded as erased');
insert into profile.erased (user_id, erasure_request_id) values ('01JTESTGDPRA0000000000000A', '01JTESTDSRGDPRA00000000001');
select is(profile.delete_auth_user('01JTESTGDPRA0000000000000A'), true, 'then it is');
select is(profile.delete_auth_user('01JTESTGDPRA0000000000000A'), false, 'and a retry is harmless');
reset role;

select is((select count(*)::int from auth.users where id = 'aaaaaaaa-0000-4000-8000-0000000000a1'), 0, 'the auth user is gone');
select is((select count(*)::int from profile.identity_map where user_id = '01JTESTGDPRA0000000000000A'), 0, 'and its mapping');
select ok(not has_function_privilege('qm_content', 'profile.delete_auth_user(text)', 'execute')
      and not has_function_privilege('authenticated', 'profile.erase_user_rows(text)', 'execute')
      and not has_function_privilege('qm_profile', 'profile.erasure_execute(integer)', 'execute'),
  'only the profile module role calls the guarded functions; erasure-execute is cron only');

select * from finish();
rollback;
