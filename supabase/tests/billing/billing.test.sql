begin;
select plan(48);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, columns and RLS.
select has_table('billing', t, format('billing.%s exists', t))
from unnest(array['customers', 'subscriptions', 'stripe_events', 'invoices', 'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'billing' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the billing schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['customers', 'subscriptions', 'stripe_events', 'invoices']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'billing' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'billing' and table_name = t and column_name = 'created_at')),
  0, 'every billing table carries tenant_id and created_at'
);
select has_column('billing', 'stripe_events', 'expires_at', 'Stripe event IDs have a retention column');
select has_column('billing', 'invoices', 'expires_at', 'invoice references have a retention column');

-- Queues, helpers and the purge job.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['billing_events', 'billing_events_dlq', 'billing_stripe', 'billing_stripe_dlq']) as q;
select has_function('billing', 'read_events', 'billing.read_events exists');
select has_function('billing', 'erase_outbox', array['text'], 'billing.erase_outbox exists');
select is((select schedule from cron.job where jobname = 'billing-retention'), '30 4 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_billing', 'billing.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures (synthetic IDs), written as the module's system actor would.
select set_config('qm.actor', 'system', true);
insert into billing.customers (customer_id, user_id, stripe_customer_id)
values ('01J7BB0C00000000000000000B', '01J7BB0S00000000000000000B', 'cus_TestB');
insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
values ('01J7BB0R00000000000000000B', '01J7BB0S00000000000000000B', 'sub_TestB', 'premium', 'active', now());
insert into billing.invoices (invoice_id, user_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at)
values ('01J7BB0N00000000000000000B', '01J7BB0S00000000000000000B', '01J7BB0C00000000000000000B', 'in_TestB', 'paid', 9900, 'sek', now());
select set_config('qm.actor', '', true);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the billing schema.
create function pg_temp.denied(p_role text, p_sql text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(
  bool_and(pg_temp.denied(r, 'select 1 from billing.subscriptions limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from billing.invoices limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into billing.stripe_events (stripe_event_id, event_type) values ('evt_Other', 'x')$$))
    and bool_and(pg_temp.denied(r, $$update billing.subscriptions set tier = 'premium'$$)),
  'no other module role can read or write billing tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner',
                  'qm_notifications', 'qm_gamification', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A, through the billing module role with A's claims.
set local role qm_billing;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7BB0S00000000000000000A"}', true);
select is((select count(*)::int from billing.customers), 0, 'student A sees no customer of student B');
select is((select count(*)::int from billing.subscriptions), 0, 'student A sees no subscription of student B');
select is((select count(*)::int from billing.invoices), 0, 'student A sees no invoice of student B');
select is((select count(*)::int from billing.stripe_events), 0, 'a student transaction does not see Stripe events');
select throws_ok(
  $$insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
    values ('01J7BB0R00000000000000000A', '01J7BB0S00000000000000000A', 'sub_TestA', 'premium', 'active', now())$$,
  '42501', null, 'student A cannot grant themselves a subscription'
);
select is(pg_temp.affected($$update billing.subscriptions set tier = 'free'$$), 0, 'student A cannot change B''s subscription');
select is(pg_temp.affected($$delete from billing.invoices$$), 0, 'student A cannot delete invoices');
select throws_ok($$insert into billing.stripe_events (stripe_event_id, event_type) values ('evt_Forged', 'x')$$, '42501', null,
  'student A cannot pre-mark a Stripe event as seen');
select throws_ok($$insert into billing.tombstones (user_id) values ('01J7BB0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user');
select throws_ok($$insert into billing.processed_events (event_id) values ('01J7BB0E00000000000000000A')$$, '42501', null,
  'student A cannot mark an event processed');

-- Student B reads their own rows.
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7BB0S00000000000000000B"}', true);
select is((select tier from billing.subscriptions), 'premium', 'student B reads their own subscription');
select is((select count(*)::int from billing.invoices), 1, 'student B reads their own invoice');

-- The module (system actor).
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into billing.stripe_events (stripe_event_id, event_type) values ('evt_Test1', 'customer.subscription.updated')$$,
  'the webhook records a Stripe event ID');
select throws_ok($$insert into billing.stripe_events (stripe_event_id, event_type) values ('evt_Test1', 'customer.subscription.updated')$$,
  '23505', null, 'a redelivered Stripe event is deduplicated');
select throws_ok($$insert into billing.stripe_events (stripe_event_id, event_type, expires_at) values ('evt_Test2', 'x', 'infinity')$$,
  '23514', null, 'Stripe event IDs cannot be kept past 30 days');
select lives_ok($$select pgmq.send('billing_stripe', '{"stripeEventId": "evt_Test1"}'::jsonb)$$, 'qm_billing enqueues the Stripe event');
select is((select count(*)::int from billing.read_events(10, 30, 5, 'billing_stripe')), 1, 'and its consumer reads it');
select lives_ok(
  $$with s as (
      update billing.subscriptions set status = 'canceled', stripe_event_created = now()
      where stripe_subscription_id = 'sub_TestB' returning subscription_id)
    insert into billing.outbox (event_id, source, detail_type, envelope)
    select '01J7BB0V00000000000000000A', 'qmath.billing', 'subscription.changed',
      jsonb_build_object('source', 'qmath.billing', 'detail-type', 'subscription.changed',
        'meta', jsonb_build_object('eventId', '01J7BB0V00000000000000000A'),
        'data', jsonb_build_object('userId', '01J7BB0S00000000000000000B', 'subscriptionId', subscription_id))
    from s$$,
  'the subscription change and its subscription.changed outbox row are written in one statement'
);
select throws_ok(
  $$insert into billing.outbox (event_id, source, detail_type, envelope)
    values ('01J7BB0V00000000000000000B', 'qmath.billing', 'exam.graded',
      jsonb_build_object('source', 'qmath.billing', 'detail-type', 'exam.graded',
        'meta', jsonb_build_object('eventId', '01J7BB0V00000000000000000B'), 'data', '{}'::jsonb))$$,
  '42501', null, 'qm_billing cannot publish an event it does not own'
);
select throws_ok(
  $$insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
    values ('01J7BB0R00000000000000000C', '01J7BB0S00000000000000000A', 'sub_TestC', 'gold', 'active', now())$$,
  '23514', null, 'tiers are free or premium'
);
select throws_ok(
  $$insert into billing.customers (customer_id, user_id, stripe_customer_id) values ('01J7BB0C00000000000000000A', 'a@example.com', 'cus_TestA')$$,
  '23514', null, 'a customer row holds a ULID, never an email'
);
reset role;

-- Retention purge.
select set_config('qm.actor', '', true);
insert into billing.customers (customer_id, user_id, stripe_customer_id)
values ('01J7BB0C00000000000000000A', '01J7BB0S00000000000000000A', 'cus_TestA');
insert into billing.invoices (invoice_id, user_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at, expires_at)
values ('01J7BB0N00000000000000000A', '01J7BB0S00000000000000000A', '01J7BB0C00000000000000000A', 'in_TestOld', 'paid', 9900, 'sek',
        now() - interval '7 years', now() - interval '1 second');
update billing.stripe_events set created_at = now() - interval '31 days', expires_at = now() - interval '1 day';
insert into billing.tombstones (user_id) values ('01J7BB0S00000000000000000B');
select lives_ok($$select billing.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from billing.stripe_events), 0, 'Stripe event IDs are purged after 30 days');
select is((select count(*)::int from billing.invoices where invoice_id = '01J7BB0N00000000000000000A'), 0,
  'invoice references are purged after 7 years');
select is((select count(*)::int from billing.subscriptions where user_id = '01J7BB0S00000000000000000B'), 0,
  'a tombstoned user''s subscription is gone');
select is((select count(*)::int from billing.customers where user_id = '01J7BB0S00000000000000000B'), 0,
  'and their customer row');
select results_eq($$select user_id, customer_ref from billing.invoices where invoice_id = '01J7BB0N00000000000000000B'$$,
  $$values (null::text, '01J7BB0C00000000000000000B'::text)$$, 'their invoice is minimised to customer_ref');
select is((select count(*)::int from billing.customers where user_id = '01J7BB0S00000000000000000A'), 1,
  'other users keep their customer row');

select * from finish();
rollback;
