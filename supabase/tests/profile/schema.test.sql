begin;
select plan(36);

grant usage on schema extensions to qm_profile, qm_content;

-- Two synthetic students.
insert into profile.identity_map (auth_user_id, user_id) values
  ('aaaaaaaa-0000-4000-8000-00000000000a', '01JTESTSTVDENTA00000000000'),
  ('bbbbbbbb-0000-4000-8000-00000000000b', '01JTESTSTVDENTB00000000000');
insert into profile.users (user_id) values ('01JTESTSTVDENTA00000000000'), ('01JTESTSTVDENTB00000000000');
insert into profile.consent_log (consent_id, user_id, analytics, device_signals, marketing_email, policy_version, banner_hash)
values ('01JTESTC0NSENTA00000000000', '01JTESTSTVDENTA00000000000', true, false, false, '2026-12-01', 'h'),
       ('01JTESTC0NSENTB00000000000', '01JTESTSTVDENTB00000000000', false, false, false, '2026-12-01', 'h');

-- Structure.
select has_table('profile', t, 'profile.' || t || ' exists')
from unnest(array['users', 'consent_log', 'dsr', 'erased', 'identity_map', 'outbox', 'processed_events', 'tombstones']) t;
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'profile' and c.relkind = 'r' and not c.relrowsecurity), 0, 'every profile table has RLS enabled');
select is((select count(*)::int from pgmq.list_queues() where queue_name in ('profile_events', 'profile_events_dlq')), 2, 'profile queues exist');
select is((select schedule from cron.job where jobname = 'profile-retention'), '30 3 * * *', 'the retention purge runs nightly');

-- A request acting for student A.
set local role qm_profile;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTSTVDENTA00000000000"}', true);
select results_eq('select user_id from profile.users', $$values ('01JTESTSTVDENTA00000000000')$$, 'a student request sees only its own profile');
select is((select count(*)::int from profile.consent_log), 1, 'and only its own consent rows');
select is((select count(*)::int from profile.identity_map), 0, 'and never the identity map');
select throws_ok($$insert into profile.dsr (request_id, user_id, kind, status, requested_by)
                   values ('01JTESTDSR0000000000000001', '01JTESTSTVDENTB00000000000', 'export', 'PENDING', 'student')$$,
                 '42501', null, 'it cannot write a row for another student');
select lives_ok($$insert into profile.dsr (request_id, user_id, kind, status, requested_by)
                  values ('01JTESTDSR0000000000000002', '01JTESTSTVDENTA00000000000', 'export', 'PENDING', 'student')$$,
                'it can write its own row');
with changed as (update profile.users set theme = 'dark' where user_id = '01JTESTSTVDENTB00000000000' returning 1)
select is((select count(*)::int from changed), 0, 'updating another student changes nothing');
select lives_ok($$update profile.users set first_name = 'Ada', last_name = 'Lovelace', date_of_birth = '2004-02-29', university = 'KTH', study_year = 6, program = 'Physics'$$,
                'it can store its student details');
select throws_ok($$update profile.users set study_year = 7$$, '23514', null, 'a year of study is 1 to 6');
select throws_ok($$update profile.users set date_of_birth = '1899-12-31'$$, '23514', null, 'a date of birth is from 1900 on');
select throws_ok($$update profile.consent_log set analytics = true$$, '42501', null, 'the consent ledger is append-only');
select throws_ok($$delete from profile.consent_log$$, '42501', null, 'and its rows cannot be deleted');
select is((select count(*)::int from profile.erased), 0, 'a student request never sees the erasure copy');

-- Claims without qm:uid fail closed instead of acting as system work.
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is((select count(*)::int from profile.users), 0, 'claims without qm:uid see no profile');

-- Neither claims nor the system flag: nothing.
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from profile.users), 0, 'a request with no claims and no system flag sees no profile');

-- System work opts in and sees every row.
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from profile.users where user_id like '01JTEST%'), 2, 'system work sees every profile');
select is((select count(*)::int from profile.identity_map where user_id like '01JTEST%'), 2, 'and the identity map');
select throws_ok($$select profile.purge_retention()$$, '42501', null, 'the module role cannot run the purge directly');
reset role;

-- Other roles.
set local role qm_content;
select throws_ok($$select * from profile.users$$, '42501', null, 'another module role cannot read profile rows');
select throws_ok($$insert into profile.consent_log (consent_id, user_id, analytics, device_signals, marketing_email, policy_version, banner_hash)
                   values ('01JTESTC0NSENTX00000000000', '01JTESTSTVDENTA00000000000', true, true, true, 'x', 'x')$$,
                 '42501', null, 'or write them');
reset role;
set local role authenticated;
select throws_ok($$select * from profile.users$$, '42501', null, 'a client session cannot reach the profile schema');
reset role;
select ok(not has_function_privilege('supabase_auth_admin', 'profile.purge_retention()', 'execute'),
      'Supabase Auth gets no new profile function');

-- Retention.
insert into profile.dsr (request_id, user_id, kind, status, requested_by, expires_at) values
  ('01JTESTDSR0000000000000003', '01JTESTSTVDENTA00000000000', 'export', 'READY', 'student', now() - interval '1 minute'),
  ('01JTESTDSR0000000000000004', '01JTESTSTVDENTA00000000000', 'export', 'READY', 'student', now() + interval '1 day');
insert into profile.erased (user_id, erasure_request_id, erased_at) values
  ('01JTESTERASEDOLD0000000000', '01JTESTERS0000000000000001', now() - interval '101 days'),
  ('01JTESTERASEDNEW0000000000', '01JTESTERS0000000000000002', now() - interval '99 days');
select profile.purge_retention();
select results_eq($$select status from profile.dsr where request_id in ('01JTESTDSR0000000000000003', '01JTESTDSR0000000000000004') order by request_id$$,
                  $$values ('READY'), ('READY')$$, 'the nightly purge leaves export expiry to the gdpr-exports job, which deletes the objects first');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, updated_at, participants) values
  ('01JTESTDSR0000000000000006', '01JTESTSTVDENTA00000000000', 'erasure', 'COMPLETED', 'student', now(), now() - interval '101 days', '{content}');
select profile.purge_retention();
select is((select count(*)::int from profile.dsr where request_id = '01JTESTDSR0000000000000006'), 0, 'finished trackers older than 100 days are purged');
select results_eq($$select user_id from profile.erased where user_id like '01JTEST%'$$, $$values ('01JTESTERASEDNEW0000000000')$$,
                  'erasure copies older than 100 days are purged');
select throws_ok($$insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants)
                   values ('01JTESTDSR0000000000000005', '01JTESTSTVDENTA00000000000', 'erasure', 'GRACE', 'student', '{content}')$$,
                 '23514', null, 'an erasure needs its execute_at');

select * from finish();
rollback;
