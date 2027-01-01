-- XCT-02: every period in the README retention schedule (§11.5) has a scheduled purge job that enforces it.
-- Each check runs the job's own cron command, so a missing, renamed or inactive job fails here. S3 and logs: docs/operations/retention.md.
begin;
select plan(50);

create function pg_temp.run_job(p_job text) returns void language plpgsql as $$
declare
  c text;
begin
  select command into strict c from cron.job
  where jobname = p_job and active and username = current_user and database = current_database();
  execute c;
end
$$;

select set_has(
  $$select jobname from cron.job where active and schedule ~ '^[0-9]+ [0-9]+ \* \* \*$'$$,
  $$values ('event-tables-purge'), ('event-queues-purge'), ('cron-log-purge'), ('profile-retention'), ('admin-retention'), ('exams-retention'), ('tutor-retention'),
           ('analytics-retention'), ('billing-retention'), ('adaptive-retention'), ('planner-retention'),
           ('notifications-retention'), ('gamification-retention'), ('profile-inactivity')$$,
  'every module retention job is active and runs daily'
);

-- A: warned now. B active, C 23 months, D/G erased on day 30, E 29 days, F and J signed in since the warning (J only in Auth),
-- H and M suspended, K signed in per Auth only, N warned, suspended, then reinstated. now() is fixed, so days count by date.
insert into profile.identity_map (auth_user_id, user_id) values
  ('00000000-0000-4000-8000-0000000c7a01', '01JXCT0300000000000000VSRA'), ('00000000-0000-4000-8000-0000000c7a02', '01JXCT0300000000000000VSRB'),
  ('00000000-0000-4000-8000-0000000c7a03', '01JXCT0300000000000000VSRC'), ('00000000-0000-4000-8000-0000000c7a04', '01JXCT0300000000000000VSRD'),
  ('00000000-0000-4000-8000-0000000c7a05', '01JXCT0300000000000000VSRE'), ('00000000-0000-4000-8000-0000000c7a06', '01JXCT0300000000000000VSRF'),
  ('00000000-0000-4000-8000-0000000c7a07', '01JXCT0300000000000000VSRG'), ('00000000-0000-4000-8000-0000000c7a08', '01JXCT0300000000000000VSRH'),
  ('00000000-0000-4000-8000-0000000c7a09', '01JXCT0300000000000000VSRM'), ('00000000-0000-4000-8000-0000000c7a0a', '01JXCT0300000000000000VSRJ'),
  ('00000000-0000-4000-8000-0000000c7a0b', '01JXCT0300000000000000VSRK'),
  ('00000000-0000-4000-8000-0000000c7a0c', '01JXCT0300000000000000VSRN');
insert into auth.users (id, last_sign_in_at) values
  ('00000000-0000-4000-8000-0000000c7a0a', now() - interval '1 day'), ('00000000-0000-4000-8000-0000000c7a0b', now() - interval '1 day');
insert into profile.users (user_id, last_active_at, inactivity_warned_at, status) values
  ('01JXCT0300000000000000VSRA', now() - interval '24 months 1 day', null, 'active'),
  ('01JXCT0300000000000000VSRB', now(), null, 'active'),
  ('01JXCT0300000000000000VSRC', now() - interval '23 months', null, 'active'),
  ('01JXCT0300000000000000VSRD', now() - interval '25 months', now() - interval '31 days', 'active'),
  ('01JXCT0300000000000000VSRE', now() - interval '25 months', now() - interval '29 days', 'active'),
  ('01JXCT0300000000000000VSRF', now() - interval '1 day', now() - interval '31 days', 'active'),
  ('01JXCT0300000000000000VSRG', now() - interval '25 months', date_trunc('day', now(), 'UTC') - interval '30 days' + interval '23 hours', 'active'),
  ('01JXCT0300000000000000VSRH', now() - interval '25 months', null, 'suspended'),
  ('01JXCT0300000000000000VSRM', now() - interval '25 months', now() - interval '31 days', 'suspended'),
  ('01JXCT0300000000000000VSRJ', now() - interval '25 months', now() - interval '31 days', 'active'),
  ('01JXCT0300000000000000VSRK', now() - interval '25 months', null, 'active'),
  ('01JXCT0300000000000000VSRN', now() - interval '25 months', now() - interval '31 days', 'suspended');
select pg_temp.run_job('profile-inactivity');
select results_eq($$select user_id from profile.users where inactivity_warned_at is not null and user_id like '01JXCT03%' order by 1$$,
  $$values ('01JXCT0300000000000000VSRA'), ('01JXCT0300000000000000VSRE')$$, 'inactivity: the account inactive for 24 months is warned; active, 23-month, suspended and Auth-signed-in accounts are not');
select is((select count(*)::int from profile.users where user_id in ('01JXCT0300000000000000VSRH', '01JXCT0300000000000000VSRK') and inactivity_warned_at is not null), 0,
  'inactivity: a suspended account and one with a sign-in only in Auth get no warning');
select results_eq($$select envelope -> 'data' ->> 'userId' from profile.outbox where detail_type = 'user.inactivity.warned' and envelope -> 'data' ->> 'userId' like '01JXCT03%'$$,
  $$values ('01JXCT0300000000000000VSRA')$$, 'inactivity: the warning event carries the user ID');
select is((select envelope -> 'data' ->> 'erasureStartsAt' from profile.outbox where detail_type = 'user.inactivity.warned' and envelope -> 'data' ->> 'userId' = '01JXCT0300000000000000VSRA'),
  to_char(date_trunc('day', now() at time zone 'UTC') + interval '30 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'inactivity: the warning names the start of the UTC day 30 days ahead');
select is((select count(*)::int from profile.dsr where user_id in ('01JXCT0300000000000000VSRA', '01JXCT0300000000000000VSRB', '01JXCT0300000000000000VSRC', '01JXCT0300000000000000VSRE', '01JXCT0300000000000000VSRF', '01JXCT0300000000000000VSRH', '01JXCT0300000000000000VSRM', '01JXCT0300000000000000VSRN', '01JXCT0300000000000000VSRJ', '01JXCT0300000000000000VSRK')), 0,
  'inactivity: nobody else has an erasure: not the warned, active, suspended or Auth-signed-in accounts');
select is((select count(*)::int from profile.users where user_id in ('01JXCT0300000000000000VSRF', '01JXCT0300000000000000VSRJ') and inactivity_warned_at is not null), 0,
  'inactivity: a sign-in after the warning cancels it, also when only Auth recorded it');
select results_eq($$select user_id, status, requested_by, execute_at between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days',
                          participants = array['content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications', 'gamification', 'billing']
                   from profile.dsr where user_id in ('01JXCT0300000000000000VSRD', '01JXCT0300000000000000VSRG') and kind = 'erasure' order by 1$$,
  $$values ('01JXCT0300000000000000VSRD', 'GRACE', 'admin', true, true), ('01JXCT0300000000000000VSRG', 'GRACE', 'admin', true, true)$$,
  'inactivity: on the 30th UTC day after the warning, however late in it, the normal erasure starts with its 7-day grace');
select is((select count(*)::int from profile.outbox where detail_type = 'user.deletion.requested' and envelope -> 'data' ->> 'userId' = '01JXCT0300000000000000VSRD'), 1,
  'inactivity: the erasure emits user.deletion.requested');
-- N is reinstated: it is warned again and not erased.
update profile.users set status = 'active' where user_id = '01JXCT0300000000000000VSRN';
select pg_temp.run_job('profile-inactivity');
select results_eq($$select inactivity_warned_at is not null, (select count(*)::int from profile.dsr where user_id = '01JXCT0300000000000000VSRN') from profile.users where user_id = '01JXCT0300000000000000VSRN'$$,
  $$values (true, 0)$$, 'inactivity: a reinstated account is warned again and not erased from its old warning');
select is((select count(*)::int from profile.users where user_id = '01JXCT0300000000000000VSRM' and inactivity_warned_at is not null), 0, 'inactivity: a suspension drops the warning');
select pg_temp.run_job('profile-inactivity');
select is((select count(*)::int from profile.outbox where envelope -> 'data' ->> 'userId' in ('01JXCT0300000000000000VSRA', '01JXCT0300000000000000VSRD', '01JXCT0300000000000000VSRG')
           and detail_type in ('user.inactivity.warned', 'user.deletion.requested')), 3,
  'inactivity: a second run neither warns nor erases again');
update profile.users set last_active_at = now() where user_id = '01JXCT0300000000000000VSRE';
update profile.users set inactivity_warned_at = now() - interval '31 days' where user_id in ('01JXCT0300000000000000VSRA', '01JXCT0300000000000000VSRE');
select pg_temp.run_job('profile-inactivity');
select results_eq($$select user_id from profile.dsr where user_id in ('01JXCT0300000000000000VSRA', '01JXCT0300000000000000VSRE') and kind = 'erasure' order by 1$$, $$values ('01JXCT0300000000000000VSRA')$$,
  'inactivity: the account that was active again after its warning is not erased; the one that stayed inactive is');

-- An open erasure drops the warning, so a later cancel cannot erase from it (P). With a limit of 1, an Auth-signed-in account that
-- sorts first (Q) must not keep the due account behind it (R) from being warned.
insert into profile.identity_map (auth_user_id, user_id) values
  ('00000000-0000-4000-8000-0000000c7a0d', '01JXCT0300000000000000VSRP'), ('00000000-0000-4000-8000-0000000c7a0e', '01JXCT0300000000000000VSRQ'),
  ('00000000-0000-4000-8000-0000000c7a0f', '01JXCT0300000000000000VSRR');
insert into auth.users (id, last_sign_in_at) values ('00000000-0000-4000-8000-0000000c7a0e', now() - interval '1 day');
insert into profile.users (user_id, last_active_at, inactivity_warned_at) values
  ('01JXCT0300000000000000VSRP', now() - interval '25 months', now() - interval '28 days'),
  ('01JXCT0300000000000000VSRQ', now() - interval '40 months', null),
  ('01JXCT0300000000000000VSRR', now() - interval '26 months', null);
insert into profile.dsr (request_id, user_id, kind, status, requested_by, execute_at, participants)
values ('01JXCT0300000000000000DSRP', '01JXCT0300000000000000VSRP', 'erasure', 'GRACE', 'admin', now() + interval '7 days', '{content}');
select profile.inactivity_sweep(1);
select is((select inactivity_warned_at from profile.users where user_id = '01JXCT0300000000000000VSRP'), null, 'inactivity: an open erasure drops the pending warning');
select results_eq($$select user_id from profile.users where user_id in ('01JXCT0300000000000000VSRQ', '01JXCT0300000000000000VSRR') and inactivity_warned_at is not null$$,
  $$values ('01JXCT0300000000000000VSRR')$$, 'inactivity: an account that cannot be warned does not use up the limit');

-- Paid plans: S is inactive on a paid plan and is not warned; T has a due warning, loses it and is not erased.
-- One failing account: the outbox trigger refuses Y (warning) and W (erasure); V is warned and X erased in the same run.
insert into profile.identity_map (auth_user_id, user_id) values
  ('00000000-0000-4000-8000-0000000c7b01', '01JXCT0400000000000000VSRS'), ('00000000-0000-4000-8000-0000000c7b02', '01JXCT0400000000000000VSRT'),
  ('00000000-0000-4000-8000-0000000c7b03', '01JXCT0400000000000000VSRY'), ('00000000-0000-4000-8000-0000000c7b04', '01JXCT0400000000000000VSRV'),
  ('00000000-0000-4000-8000-0000000c7b05', '01JXCT0400000000000000VSRW'), ('00000000-0000-4000-8000-0000000c7b06', '01JXCT0400000000000000VSRX');
insert into profile.users (user_id, last_active_at, inactivity_warned_at, tier) values
  ('01JXCT0400000000000000VSRS', now() - interval '25 months', null, 'premium'),
  ('01JXCT0400000000000000VSRT', now() - interval '25 months', now() - interval '31 days', 'premium'),
  ('01JXCT0400000000000000VSRY', now() - interval '25 months', null, 'free'),
  ('01JXCT0400000000000000VSRV', now() - interval '25 months', null, 'free'),
  ('01JXCT0400000000000000VSRW', now() - interval '25 months', now() - interval '31 days', 'free'),
  ('01JXCT0400000000000000VSRX', now() - interval '25 months', now() - interval '31 days', 'free');
create function public.it_refuse_account() returns trigger language plpgsql as $f$
begin
  if new.envelope -> 'data' ->> 'userId' in ('01JXCT0400000000000000VSRY', '01JXCT0400000000000000VSRW') then raise exception 'refused'; end if;
  return new;
end
$f$;
create trigger it_refuse_account before insert on profile.outbox for each row execute function public.it_refuse_account();
create temp table it_run as select profile.inactivity_job() as failures;
select is((select failures from it_run), 2, 'inactivity: two failing accounts are counted');
select is((select failures from profile.inactivity_runs), 2, 'inactivity: the job stores the count for the app');
select results_eq($$select user_id from profile.users where user_id like '01JXCT04%' and inactivity_warned_at is not null and user_id <> '01JXCT0400000000000000VSRW' and user_id <> '01JXCT0400000000000000VSRX' order by 1$$,
  $$values ('01JXCT0400000000000000VSRV')$$, 'inactivity: a paid plan is not warned and loses its warning; the account that fails is not warned, the next one is');
select results_eq($$select user_id from profile.dsr where user_id like '01JXCT04%' order by 1$$, $$values ('01JXCT0400000000000000VSRX')$$,
  'inactivity: a paid plan is not erased; the account that fails is not, the next one is');
select is((select inactivity_warned_at is not null from profile.users where user_id = '01JXCT0400000000000000VSRW'), true,
  'inactivity: the failing account keeps its warning, so the next run tries it again');
drop trigger it_refuse_account on profile.outbox;
select results_eq($$select failures from profile.inactivity_run()$$, $$values (0)$$, 'inactivity: the next run has no failure');
select results_eq($$select user_id from profile.users where user_id like '01JXCT04%' and inactivity_warned_at is not null order by 1$$,
  $$values ('01JXCT0400000000000000VSRV'), ('01JXCT0400000000000000VSRY')$$, 'inactivity: the account that failed to be warned is warned on the next run');
select results_eq($$select user_id from profile.dsr where user_id like '01JXCT04%' order by 1$$,
  $$values ('01JXCT0400000000000000VSRW'), ('01JXCT0400000000000000VSRX')$$, 'inactivity: the account that failed to be erased is erased on the next run');
select is((select count(*)::int from profile.outbox where envelope -> 'data' ->> 'userId' in ('01JXCT0400000000000000VSRS', '01JXCT0400000000000000VSRT')), 0,
  'inactivity: a paid plan gets no event');
select is((select (envelope -> 'meta' ->> 'schemaVersion')::int from profile.outbox where detail_type = 'user.inactivity.warned' and envelope -> 'data' ->> 'userId' = '01JXCT0400000000000000VSRV'), 2,
  'inactivity: the warning carries the current schema version');

-- Completed planner items: 12 months.
insert into planner.items (item_id, user_id, type, title, due_at, completed_at, created_at) values
  ('01JXCT020000000000000000A1', '01JXCT0200000000000000VSR1', 'task', 'x', now(), now() - interval '12 months 1 day', now() - interval '2 years'),
  ('01JXCT020000000000000000A2', '01JXCT0200000000000000VSR1', 'task', 'x', now(), now() - interval '12 months' + interval '1 day', now() - interval '2 years'),
  ('01JXCT020000000000000000A3', '01JXCT0200000000000000VSR1', 'task', 'x', now(), null, now() - interval '2 years');
select pg_temp.run_job('planner-retention');
select results_eq($$select item_id from planner.items where item_id like '01JXCT02%' order by item_id$$,
  $$values ('01JXCT020000000000000000A2'), ('01JXCT020000000000000000A3')$$,
  'planner: items completed over 12 months ago are purged, open ones stay');

-- Tutor Q&A text: 180 days.
insert into tutor.conversations (conversation_id, user_id, locale, created_at) values
  ('01JXCT020000000000000000B1', '01JXCT0200000000000000VSR1', 'en', now() - interval '181 days'),
  ('01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1', 'en', now() - interval '179 days'),
  ('01JXCT020000000000000000B3', '01JXCT0200000000000000VSR1', 'en', now() - interval '179 days'),
  ('01JXCT020000000000000000B4', '01JXCT0200000000000000VSR1', 'en', now() - interval '181 days');
insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, created_at, expires_at) values
  ('01JXCT020000000000000000C1', '01JXCT020000000000000000B1', '01JXCT0200000000000000VSR1', 'student', 'x',
   now() - interval '181 days', now() - interval '1 day'),
  ('01JXCT020000000000000000C2', '01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1', 'student', 'x',
   now() - interval '179 days', now() + interval '1 day'),
  ('01JXCT020000000000000000C4', '01JXCT020000000000000000B4', '01JXCT0200000000000000VSR1', 'student', 'x',
   now() - interval '1 day', now() + interval '179 days');
select throws_ok($$insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed, expires_at)
                   values ('01JXCT020000000000000000C3', '01JXCT020000000000000000B2', '01JXCT0200000000000000VSR1',
                           'student', 'x', now() + interval '181 days')$$,
                 '23514', null, 'tutor: a message cannot be kept longer than 180 days');
select pg_temp.run_job('tutor-retention');
select results_eq($$select message_id from tutor.messages where message_id like '01JXCT02%' order by 1$$,
  $$values ('01JXCT020000000000000000C2'), ('01JXCT020000000000000000C4')$$, 'tutor: messages past 180 days are purged');
select results_eq($$select conversation_id from tutor.conversations where conversation_id like '01JXCT02%' order by 1$$,
  $$values ('01JXCT020000000000000000B2'), ('01JXCT020000000000000000B3'), ('01JXCT020000000000000000B4')$$,
  'tutor: only emptied conversations past 180 days are purged');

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
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months' + interval '1 day')::date);
insert into analytics.ux_funnel (pseudo_id, day, funnel, step) values
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months 1 day')::date, 'x', 'x'),
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months' + interval '1 day')::date, 'x', 'x');
insert into analytics.tutor_topics (pseudo_id, day, topic_id) values
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months 1 day')::date, '01JXCT020000000000000000E1'),
  ('00000000-0000-4000-8000-00000000c702', (current_date - interval '24 months' + interval '1 day')::date, '01JXCT020000000000000000E1');
insert into analytics.daily_aggregates (day, metric, value, subjects) values
  ((current_date - interval '5 years')::date, 'xct02', 1, 10);
select pg_temp.run_job('analytics-retention');
select results_eq($$select event_id from analytics.events_raw where event_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000D3')$$, 'analytics: raw events and device signals past 30 days are purged');
select results_eq(format('select day from analytics.%I where pseudo_id = %L', t, '00000000-0000-4000-8000-00000000c702'),
  $$values ((current_date - interval '24 months' + interval '1 day')::date)$$,
  'analytics: ' || t || ' rows past 24 months are purged, newer ones stay')
from unnest(array['daily_activity', 'ux_funnel', 'tutor_topics']) t;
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

-- Event dead letters / event archives: 14 / 7 days. The windows are tested in events/queue_purge.test.sql.
select is((select command from cron.job where jobname = 'event-queues-purge'), 'select platform.purge_event_queues()',
          'events: the nightly queue purge removes old dead letters and archives');

-- pg_cron run log: 3 days.
insert into cron.job_run_details (jobid, runid, username, start_time) values
  (0, -1, current_user, now() - interval '3 days 1 hour'), (0, -2, current_user, now() - interval '2 days 23 hours');
select pg_temp.run_job('cron-log-purge');
select results_eq($$select runid from cron.job_run_details where runid < 0$$, $$values (-2::bigint)$$,
  'platform: pg_cron run log rows over 3 days old are purged');

-- Admin audit: 2 years, purged only once copied to the Object Lock bucket.
select set_config('qm.actor', 'system', true);
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
values ('01JXCT020000000000000000H1', 'intent', 'xct02', '01JXCT0200000000000000VSR1', '{admin-super}', 'aal2', 'x'),
       ('01JXCT020000000000000000H2', 'intent', 'xct02', '01JXCT0200000000000000VSR1', '{admin-super}', 'aal2', 'x');
select is((select retain_until from admin.audit_log where audit_id = '01JXCT020000000000000000H1'), now() + interval '2 years',
          'admin: audit rows are retained for 2 years');
update admin.audit_log set exported_at = now() - interval '2 days',
  retain_until = case audit_id when '01JXCT020000000000000000H1' then now() - interval '1 day' else now() + interval '1 day' end
where audit_id like '01JXCT02%';
select pg_temp.run_job('admin-retention');
select results_eq($$select audit_id from admin.audit_log where audit_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000H2')$$, 'admin: exported audit rows past retention are purged, others stay');

-- Erasure ledger: the database copy (profile.erased) is kept 100 days, like the Object Lock record.
insert into profile.erased (user_id, erasure_request_id, erased_at) values
  ('01JXCT020000000000000000J1', '01JXCT020000000000000000J9', now() - interval '101 days'),
  ('01JXCT020000000000000000J2', '01JXCT020000000000000000J9', now() - interval '99 days');
-- Accounts that were never confirmed: 30 days from the last link. 1 goes; 2 is recent, 3 got a new link, 4 is confirmed,
-- 5 is invited, 6 has a profile.
insert into auth.users (id, aud, role, email, created_at, confirmation_sent_at, email_confirmed_at, invited_at)
select ('cccccccc-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', 'xct02-' || n || '@example.test', created, sent, confirmed, invited
from (values (1, now() - interval '31 days', now() - interval '31 days', null::timestamptz, null::timestamptz),
             (2, now() - interval '29 days', null, null, null),
             (3, now() - interval '31 days', now() - interval '1 day', null, null),
             (4, now() - interval '31 days', null, now(), null),
             (5, now() - interval '31 days', null, null, now() - interval '31 days'),
             (6, now() - interval '31 days', null, null, null)) v (n, created, sent, confirmed, invited);
insert into profile.identity_map (auth_user_id, user_id) values ('cccccccc-0000-4000-8000-000000000006', '01JXCT020000000000000000J6');
insert into auth.audit_log_entries (instance_id, id, payload)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(),
  json_build_object('action', 'user_confirmation_requested', 'actor_id', 'cccccccc-0000-4000-8000-00000000000' || n, 'actor_username', 'xct02-' || n || '@example.test')
from generate_series(1, 2) n;
select pg_temp.run_job('profile-retention');
select results_eq($$select email::text from auth.users where email like 'xct02-%' order by 1$$,
  $$select 'xct02-' || n || '@example.test' from generate_series(2, 6) n$$, 'profile: accounts not confirmed in 30 days are deleted, others stay');
select results_eq($$select payload ->> 'actor_username' from auth.audit_log_entries where payload ->> 'actor_username' like 'xct02-%'$$,
  $$values ('xct02-2@example.test')$$, 'profile: with the Auth log rows that name them');
select results_eq($$select user_id from profile.erased where user_id like '01JXCT02%'$$,
  $$values ('01JXCT020000000000000000J2')$$, 'profile: erasure records past 100 days are purged');

-- GDPR exports: 7 days. Objects go through the Storage API, so the gdpr-exports job in the app deletes them and marks
-- the tracker EXPIRED (unit tests in profile/gdpr-orchestrator, e2e in tests/e2e/gdpr). Here: pg_cron calls it once due.
delete from vault.secrets where name in ('qmath_app_base_url', 'qmath_consumer_secret');
select vault.create_secret('https://app.test/', 'qmath_app_base_url');
select vault.create_secret('test-secret', 'qmath_consumer_secret');
select is((select schedule from cron.job where jobname = 'gdpr-exports' and active), '* * * * *', 'profile: gdpr-exports runs every minute');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants, expires_at) values
  ('01JXCT020000000000000000K1', '01JXCT0200000000000000VSR1', 'export', 'READY', 'student', '{content}', now() + interval '1 minute');
select pg_temp.run_job('gdpr-exports');
select is((select count(*)::int from net.http_request_queue where url = 'https://app.test/api/internal/jobs/gdpr-exports'), 0,
  'profile: gdpr-exports is not called while every export is inside its 7 days');
update profile.dsr set expires_at = now() - interval '1 second' where request_id = '01JXCT020000000000000000K1';
select pg_temp.run_job('gdpr-exports');
select is((select count(*)::int from net.http_request_queue where url = 'https://app.test/api/internal/jobs/gdpr-exports'), 1,
  'profile: gdpr-exports is called once an export is past its 7 days');
update profile.dsr set expires_at = now() + interval '1 minute' where request_id = '01JXCT020000000000000000K1';
insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants, completed_participants, created_at) values
  ('01JXCT020000000000000000K2', '01JXCT0200000000000000VSR2', 'export', 'PROCESSING', 'student', '{content}', '{content}', now()),
  ('01JXCT020000000000000000K3', '01JXCT0200000000000000VSR3', 'export', 'PROCESSING', 'student', '{content,billing}', '{}', now() - interval '6 days');
insert into profile.dsr (request_id, user_id, kind, status, requested_by, participants, execute_at) values
  ('01JXCT020000000000000000K4', '01JXCT0200000000000000VSR2', 'erasure', 'IN_PROGRESS', 'student', '{content}', now());
select pg_temp.run_job('gdpr-exports');
select is((select count(*)::int from net.http_request_queue where url = 'https://app.test/api/internal/jobs/gdpr-exports'), 1,
  'profile: gdpr-exports is not called for an export whose user is being erased, nor for one under 7 days old');
update profile.dsr set created_at = now() - interval '8 days' where request_id = '01JXCT020000000000000000K3';
select pg_temp.run_job('gdpr-exports');
select is((select count(*)::int from net.http_request_queue where url = 'https://app.test/api/internal/jobs/gdpr-exports'), 2,
  'profile: gdpr-exports is called for an export still unfinished after 7 days');

select * from finish();
rollback;
