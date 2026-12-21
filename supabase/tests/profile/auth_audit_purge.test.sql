begin;
select plan(9);

grant usage on schema extensions to qm_profile;

-- Synthetic users: A is being erased, K is another user whose Auth log rows must stay.
insert into auth.users (id, aud, role, email) values
  ('aaaaaaaa-0000-4000-8000-0000000000d6', 'authenticated', 'authenticated', 'purge-a@example.test'),
  ('aaaaaaaa-0000-4000-8000-0000000000e6', 'authenticated', 'authenticated', 'purge-k@example.test');
insert into profile.identity_map (auth_user_id, user_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000d6', '01JTESTPRGEXA000000000000A'),
  ('aaaaaaaa-0000-4000-8000-0000000000e6', '01JTESTPRGEXK000000000000K');
insert into profile.users (user_id) values ('01JTESTPRGEXA000000000000A'), ('01JTESTPRGEXK000000000000K');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants, completed_participants) values
  ('01JTESTDSRPRGEXA0000000001', '01JTESTPRGEXA000000000000A', 'erasure', 'IN_PROGRESS', 'student', now(), '{content}', '{content}');

-- The row shapes GoTrue v2.199 writes (checked against the local stack): user actions name the user as the actor,
-- admin actions name it in traits. A's email appears in upper case once, as Auth keeps what the user typed, and A's
-- earlier address (before an email change) appears with A's ID and on its own.
insert into auth.audit_log_entries (instance_id, id, payload) values
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"login","actor_id":"aaaaaaaa-0000-4000-8000-0000000000d6","actor_username":"purge-a@example.test","log_type":"account"}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"user_signedup","actor_id":"00000000-0000-0000-0000-000000000000","actor_username":"service_role","log_type":"team","traits":{"user_email":"purge-a@example.test","user_id":"aaaaaaaa-0000-4000-8000-0000000000d6"}}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"user_recovery_requested","actor_username":"PURGE-A@example.test","log_type":"user"}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"login","actor_id":"aaaaaaaa-0000-4000-8000-0000000000d6","actor_username":"old-a@example.test","log_type":"account"}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"user_recovery_requested","actor_username":"old-a@example.test","log_type":"user"}'),
  -- K had A's current address before A: an email match that names another user ID is K's row, not A's.
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"login","actor_id":"aaaaaaaa-0000-4000-8000-0000000000e6","actor_username":"purge-a@example.test","log_type":"account"}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"login","actor_id":"aaaaaaaa-0000-4000-8000-0000000000e6","actor_username":"purge-k@example.test","log_type":"account"}'),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
   '{"action":"user_modified","actor_id":"00000000-0000-0000-0000-000000000000","actor_username":"service_role","log_type":"user","traits":{"user_email":"purge-k@example.test","user_id":"aaaaaaaa-0000-4000-8000-0000000000e6"}}');

set local role qm_profile;
select throws_ok($$select profile.purge_auth_audit_log('01JTESTDSRPRGEXA0000000001')$$, '42501', null,
  'the purge is refused while the profile rows still exist');
select throws_ok($$select profile.purge_auth_audit_log('01JTESTDSRN0NE000000000001')$$, '42501', null,
  'and for an unknown request');
reset role;
delete from profile.users where user_id = '01JTESTPRGEXA000000000000A';
set local role qm_profile;
select is(profile.purge_auth_audit_log('01JTESTDSRPRGEXA0000000001'), 5, 'the module role purges every row naming A, old address included');
select is(profile.complete_erasure('01JTESTDSRPRGEXA0000000001'), '01JTESTPRGEXA000000000000A', 'then finalisation completes');
select is(profile.purge_auth_audit_log('01JTESTDSRPRGEXA0000000001'), 0, 'and a retry purges nothing');
reset role;

select is((select count(*)::int from auth.audit_log_entries
           where strpos(payload::text, 'aaaaaaaa-0000-4000-8000-0000000000d6') > 0 or strpos(payload::text, 'old-a@example.test') > 0
              or (strpos(lower(payload::text), 'purge-a@example.test') > 0 and payload ->> 'actor_id' is distinct from 'aaaaaaaa-0000-4000-8000-0000000000e6')),
  0, 'no Auth log row names the erased user');
select is((select count(*)::int from auth.audit_log_entries
           where strpos(payload::text, 'aaaaaaaa-0000-4000-8000-0000000000e6') > 0), 3,
  'the other user''s rows are kept, including the one with A''s address from before A had it');
select ok(not has_function_privilege('authenticated', 'profile.purge_auth_audit_log(text)', 'execute')
      and not has_function_privilege('service_role', 'profile.purge_auth_audit_log(text)', 'execute')
      and not has_function_privilege('qm_content', 'profile.purge_auth_audit_log(text)', 'execute'),
  'only the profile module role calls the purge');
select ok(not has_table_privilege('qm_profile', 'auth.audit_log_entries', 'delete'), 'the module role has no direct access to the Auth log');

select * from finish();
rollback;
