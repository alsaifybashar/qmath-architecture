-- Billing module schema (README §5.10, ADR-0010). Stripe Checkout and Portal are hosted (SAQ-A, PRV-06): no card data,
-- names or emails are stored here, only Stripe object IDs. Retention (README §11.5): customers and subscriptions for
-- the account lifetime; Stripe event IDs 30 days; invoice references 7 years, minimised to `customer_ref` (user_id
-- nulled) after erasure. The nightly purge is the backstop for expired rows and tombstoned users.
-- Queues billing_events and billing_events_dlq already exist (platform events migration).
select platform.enable_events('billing');

create or replace function billing.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create table billing.customers (
  customer_id text primary key check (customer_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null unique check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,250}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Entitlement source of truth. The consumer writes a row and its subscription.changed outbox row in one transaction,
-- and only when stripeEventCreated is newer than stripe_event_created (version guard, events.md §2).
create table billing.subscriptions (
  subscription_id text primary key check (subscription_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  stripe_subscription_id text not null unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  tier text not null check (tier in ('free', 'premium')),
  status text not null check (status in ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  stripe_event_created timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_user on billing.subscriptions (user_id, updated_at desc);

-- Webhook dedup (README §5.10): the route inserts the event ID before enqueueing it on billing_stripe.
create table billing.stripe_events (
  stripe_event_id text primary key check (stripe_event_id ~ '^evt_[A-Za-z0-9]{1,250}$'),
  tenant_id text not null default 'b2c',
  event_type text not null check (char_length(event_type) between 1 and 100),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  check (expires_at <= created_at + interval '30 days')
);
create index stripe_events_expiry on billing.stripe_events (expires_at);

-- Minimised invoice references for bookkeeping (7 years). `customer_ref` is the opaque billing customer ID, kept after
-- erasure deletes the customer row and nulls user_id.
create table billing.invoices (
  invoice_id text primary key check (invoice_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  customer_ref text not null check (customer_ref ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  stripe_invoice_id text not null unique check (stripe_invoice_id ~ '^in_[A-Za-z0-9]{1,250}$'),
  status text not null check (status in ('draft', 'open', 'paid', 'void', 'uncollectible')),
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  issued_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 years'
);
create index invoices_user on billing.invoices (user_id) where user_id is not null;
create index invoices_expiry on billing.invoices (expires_at);

do $$
declare
  t text;
begin
  foreach t in array array['customers', 'subscriptions', 'stripe_events', 'invoices'] loop
    execute format('alter table billing.%I enable row level security', t);
    execute format($p$create policy %1$s_system on billing.%1$I for all to qm_billing
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  foreach t in array array['customers', 'subscriptions', 'invoices'] loop
    execute format('create trigger %1$s_updated_at before update on billing.%1$I for each row execute function billing.set_updated_at()', t);
    -- The student reads their own rows (GET /v1/subscription); every write comes from the module (webhook consumer,
    -- checkout, reconcile, admin), never from student claims.
    execute format($p$create policy %1$s_own_read on billing.%1$I for select to qm_billing
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

-- Raw Stripe events (events.md §3): an internal queue, not a domain event. read_events() serves it to the consumer.
select pgmq.create('billing_stripe');
select pgmq.create('billing_stripe_dlq');
grant select, insert, update, delete on pgmq.q_billing_stripe to qm_billing;
grant insert, select (msg_id) on pgmq.a_billing_stripe to qm_billing;
grant insert, select (msg_id) on pgmq.q_billing_stripe_dlq to qm_billing;

create or replace function billing.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from billing.stripe_events where expires_at < now();
  delete from billing.invoices where expires_at < now();
  -- Backstop for erasure (events.md §6): the user.deleted handler does this; anything left for a tombstoned user.
  delete from billing.subscriptions s using billing.tombstones t where s.user_id = t.user_id;
  delete from billing.customers c using billing.tombstones t where c.user_id = t.user_id;
  update billing.invoices i set user_id = null from billing.tombstones t where i.user_id = t.user_id;
end
$$;
revoke all on function billing.purge_retention() from public, anon, authenticated, service_role, qm_billing;

select cron.schedule('billing-retention', '30 4 * * *', 'select billing.purge_retention()');
