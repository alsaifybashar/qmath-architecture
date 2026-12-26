begin;
select plan(14);

select has_table('billing', 'erasure_cancellations', 'billing.erasure_cancellations exists');
select ok((select relrowsecurity from pg_class where oid = 'billing.erasure_cancellations'::regclass), 'RLS is on');
select col_is_null('billing', 'subscriptions', 'stripe_created_at', 'a subscription may lack Stripe''s creation time');
select ok(not has_function_privilege('qm_billing', 'billing.purge_retention()', 'execute'), 'only cron runs the purge');

grant usage on schema extensions to qm_billing, qm_planner;

set local role qm_billing;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into billing.erasure_cancellations (user_id, erasure_request_id) values ('01J7B10S00000000000000000A', 'er_a')$$,
  'the consumer stores a cancellation as the system actor'
);
select lives_ok(
  $$insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
    values ('01J7B10R00000000000000000A', '01J7B10S00000000000000000A', 'sub_TestErasureA', 'premium', 'active', now())$$,
  'the version before stripe_created_at still writes a subscription'
);
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7B10S00000000000000000A"}', true);
select is((select count(*)::int from billing.erasure_cancellations), 0, 'a student cannot read cancellations, not even their own');
select throws_ok(
  $$insert into billing.erasure_cancellations (user_id, erasure_request_id) values ('01J7B10S00000000000000000A', 'er_x')$$,
  '42501', null, 'a student cannot write a cancellation'
);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7B10S00000000000000000B"}', true);
select is((select count(*)::int from billing.erasure_cancellations), 0, 'another student cannot read them');
reset role;

set local role qm_planner;
select throws_ok($$select 1 from billing.erasure_cancellations$$, '42501', null, 'another module role is denied');
reset role;
set local role authenticated;
select throws_ok($$select 1 from billing.erasure_cancellations$$, '42501', null, 'the API role is denied');
reset role;

-- Retention, through the job's own command.
insert into billing.erasure_cancellations (user_id, erasure_request_id, created_at) values
  ('01J7B10S00000000000000000B', 'er_b', now() - interval '34 days'),
  ('01J7B10S00000000000000000C', 'er_c', now() - interval '36 days'),
  ('01J7B10S00000000000000000D', 'er_d', now());
insert into billing.tombstones (user_id) values ('01J7B10S00000000000000000D');
select is((select command from cron.job where jobname = 'billing-retention' and active), 'select billing.purge_retention()', 'the nightly job runs the purge');
select lives_ok('select billing.purge_retention()', 'the purge runs');
select is(
  (select array_agg(erasure_request_id order by erasure_request_id) from billing.erasure_cancellations where user_id like '01J7B10S%'),
  array['er_a', 'er_b'], 'a cancellation goes after 35 days, or at once for an erased student'
);

select * from finish();
rollback;
