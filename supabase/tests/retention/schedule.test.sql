-- XCT-02: every period in the README retention schedule (§11.5) has a scheduled purge job that enforces it.
-- Each check runs the job's own cron command, so an unscheduled, renamed or inactive job fails here. Stores outside
-- Postgres (logs, backups, the erasure ledger and audit copy in S3) are covered in docs/operations/retention.md.
begin;
select plan(18);

create function pg_temp.run_job(p_job text) returns void language plpgsql as $$
declare
  c text;
begin
  select command into strict c from cron.job where jobname = p_job and active;
  execute c;
end
$$;

select set_has(
  $$select jobname from cron.job where active and schedule ~ '^[0-9]+ [0-9]+ \* \* \*$'$$,
  $$values ('event-tables-purge'), ('profile-retention'), ('admin-retention'), ('exams-retention'), ('tutor-retention'),
           ('analytics-retention'), ('billing-retention'), ('adaptive-retention'), ('planner-retention'),
           ('notifications-retention'), ('gamification-retention')$$,
  'every module retention job is active and runs daily'
);

-- Account and profile: inactive for 24 months → warning → erasure.
select todo('gap: no job warns or erases accounts inactive for 24 months (profile.users.last_active_at is never read)', 1);
select ok(exists (select 1 from cron.job where active and (jobname || command) ~* 'inactiv'),
          'a scheduled job warns, then erases, accounts inactive for 24 months');

-- Completed planner items: 12 months.
insert into planner.items (item_id, user_id, type, title, due_at, completed_at, created_at) values
  ('01JXCT020000000000000000A1', '01JXCT0200000000000000VSR1', 'task', 'x', now(), now() - interval '12 months 1 day', now() - interval '2 years'),
  ('01JXCT020000000000000000A2', '01JXCT0200000000000000VSR1', 'task', 'x', now(), now() - interval '11 months', now() - interval '2 years'),
  ('01JXCT020000000000000000A3', '01JXCT0200000000000000VSR1', 'task', 'x', now(), null, now() - interval '2 years');
select pg_temp.run_job('planner-retention');
select results_eq($$select item_id from planner.items where item_id like '01JXCT02%' order by item_id$$,
  $$values ('01JXCT020000000000000000A2'), ('01JXCT020000000000000000A3')$$,
  'planner: items completed over 12 months ago are purged, open ones stay');

-- Tutor Q&A text: 180 days.
insert into tutor.conversations (conversation_id, user_id, locale, created_at) values
  ('01JXCT020000000000000000B1', '01JXCT0200000000000000VSR1', 'en', now() - interval '181 days'),
  ('01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1', 'en', now() - interval '179 days');
insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, created_at, expires_at) values
  ('01JXCT020000000000000000C1', '01JXCT020000000000000000B1', '01JXCT0200000000000000VSR1', 'student', 'x',
   now() - interval '181 days', now() - interval '1 day'),
  ('01JXCT020000000000000000C2', '01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1', 'student', 'x',
   now() - interval '179 days', now() + interval '1 day');
select throws_ok($$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, expires_at)
                   values ('01JXCT020000000000000000C3', '01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1',
                           'student', 'x', now() + interval '181 days')$$,
                 '23514', null, 'tutor: a message cannot be kept longer than 180 days');
select pg_temp.run_job('tutor-retention');
select results_eq($$select message_id from tutor.messages where message_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000C2')$$, 'tutor: messages past 180 days are purged');
select results_eq($$select conversation_id from tutor.conversations where conversation_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000B2')$$, 'tutor: emptied conversations past 180 days are purged');

-- Raw analytics events and device signals: 30 days. Curated (pseudonymous): 24 months. Anonymous aggregates: kept.
do $$
declare
  m timestamp;
begin
  for m in select distinct date_trunc('month', t at time zone 'UTC')
           from unnest(array[now() - interval '31 days', now() - interval '29 days']) t loop
    execute format('create table if not exists analytics.%I partition of analytics.events_raw for values from (%L) to (%L)',
      'events_raw_' || to_char(m, 'YYYYMM'), m at time zone 'UTC', (m + interval '1 month') at time zone 'UTC');
  end loop;
end
$$;
insert into analytics.events_raw (event_id, pseudo_id, category, name, occurred_at, created_at) values
  ('01JXCT020000000000000000D1', gen_random_uuid(), 'deviceSignals', 'x', now(), now() - interval '31 days'),
  ('01JXCT020000000000000000D2', gen_random_uuid(), 'analytics', 'x', now(), now() - interval '31 days'),
  ('01JXCT020000000000000000D3', gen_random_uuid(), 'analytics', 'x', now(), now() - interval '29 days');
insert into analytics.daily_activity (pseudo_id, day) values
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months 1 day')::date),
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '23 months')::date);
insert into analytics.ux_funnel (pseudo_id, day, funnel, step) values
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months 1 day')::date, 'x', 'x');
insert into analytics.tutor_topics (pseudo_id, day, topic_id) values
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months 1 day')::date, '01JXCT020000000000000000E1');
insert into analytics.daily_aggregates (day, metric, value, subjects) values
  ((current_date - interval '5 years')::date, 'xct02', 1, 10);
select pg_temp.run_job('analytics-retention');
select results_eq($$select event_id from analytics.events_raw where event_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000D3')$$, 'analytics: raw events and device signals past 30 days are purged');
select results_eq(
  $$select (select count(*) from analytics.daily_activity where pseudo_id = '00000000-0000-4000-8000-00000000c702')
         + (select count(*) from analytics.ux_funnel where pseudo_id = '00000000-0000-4000-8000-00000000c702')
         + (select count(*) from analytics.tutor_topics where pseudo_id = '00000000-0000-4000-8000-00000000c702')$$,
  $$values (1::bigint)$$, 'analytics: curated rows past 24 months are purged, newer ones stay');
select is((select count(*)::int from analytics.daily_aggregates where metric = 'xct02'), 1,
          'analytics: anonymous aggregates are kept indefinitely');

-- In-app notifications: 90 days.
insert into notifications.inbox (notification_id, user_id, kind, title, body, created_at, expires_at) values
  ('01JXCT020000000000000000F1', '01JXCT0200000000000000VSR1', 'product', '{"en":"x","sv":"x"}', '{"en":"x","sv":"x"}',
   now() - interval '91 days', now() - interval '1 day'),
  ('01JXCT020000000000000000F2', '01JXCT0200000000000000VSR1', 'product', '{"en":"x","sv":"x"}', '{"en":"x","sv":"x"}',
   now(), default);
select throws_ok($$insert into notifications.inbox (notification_id, user_id, kind, title, body, expires_at)
                   values ('01JXCT020000000000000000F3', '01JXCT0200000000000000VSR1', 'product', '{"en":"x","sv":"x"}',
                           '{"en":"x","sv":"x"}', now() + interval '91 days')$$,
                 '23514', null, 'notifications: an inbox item cannot be kept longer than 90 days');
select pg_temp.run_job('notifications-retention');
select results_eq($$select notification_id from notifications.inbox where notification_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000F2')$$, 'notifications: inbox items past 90 days are purged');

-- Billing invoice references: 7 years (minimised).
insert into billing.invoices (invoice_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at, expires_at) values
  ('01JXCT020000000000000000G1', '01JXCT020000000000000000G9', 'in_xct02old', 'paid', 1, 'sek', now() - interval '7 years', now() - interval '1 day'),
  ('01JXCT020000000000000000G2', '01JXCT020000000000000000G9', 'in_xct02new', 'paid', 1, 'sek', now(), default);
select pg_temp.run_job('billing-retention');
select results_eq($$select invoice_id, expires_at from billing.invoices where invoice_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000G2', now() + interval '7 years')$$,
  'billing: invoice references are kept 7 years, then purged');

-- Outbox rows / processed-event keys / tombstones: 30 / 7 / 35 days. The windows are tested in events/retention.test.sql.
select is((select command from cron.job where jobname = 'event-tables-purge'), 'select platform.purge_event_tables()',
          'events: the nightly purge uses the 7/30/35-day default windows');

-- Admin audit: 2 years, purged only once copied to the Object Lock bucket.
select set_config('qm.actor', 'system', true);
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
values ('01JXCT020000000000000000H1', 'intent', 'xct02', '01JXCT0200000000000000VSR1', '{admin-super}', 'aal2', 'x');
select is((select retain_until from admin.audit_log where audit_id = '01JXCT020000000000000000H1'), now() + interval '2 years',
          'admin: audit rows are retained for 2 years');
update admin.audit_log set retain_until = now() - interval '1 day', exported_at = now() - interval '2 days'
where audit_id = '01JXCT020000000000000000H1';
select pg_temp.run_job('admin-retention');
select is((select count(*)::int from admin.audit_log where audit_id = '01JXCT020000000000000000H1'), 0,
          'admin: exported audit rows past retention are purged');

-- Erasure ledger: the database copy (profile.erased) is kept 100 days, like the Object Lock record.
-- GDPR exports: 7 days.
insert into profile.erased (user_id, erasure_request_id, erased_at) values
  ('01JXCT020000000000000000J1', '01JXCT020000000000000000J9', now() - interval '101 days'),
  ('01JXCT020000000000000000J2', '01JXCT020000000000000000J9', now() - interval '99 days');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, expires_at) values
  ('01JXCT020000000000000000K1', '01JXCT0200000000000000VSR1', 'export', 'READY', 'student', now() - interval '1 minute');
select pg_temp.run_job('profile-retention');
select results_eq($$select user_id from profile.erased where user_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000J2')$$, 'profile: erasure records past 100 days are purged');
select is((select status from profile.dsr where request_id = '01JXCT020000000000000000K1'), 'EXPIRED',
          'profile: an export past its download window expires');
select todo('gap: no job deletes gdpr-exports Storage objects after 7 days; the tracker expires but the files stay', 1);
select ok(exists (select 1 from cron.job where active and (jobname || command) ~* 'export'),
          'a scheduled job deletes GDPR export files after 7 days');

select * from finish();
rollback;
