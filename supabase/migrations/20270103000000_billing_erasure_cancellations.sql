-- The erasure events of a student arrive in any order (events.md §6.1). A cancelled request is kept here, so that it
-- cancels no Stripe subscription when it arrives after its cancellation.
create table billing.erasure_cancellations (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  erasure_request_id text not null check (char_length(erasure_request_id) between 1 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, erasure_request_id)
);
alter table billing.erasure_cancellations enable row level security;
create trigger erasure_cancellations_updated_at before update on billing.erasure_cancellations
  for each row execute function billing.set_updated_at();
-- Written and read only by the event consumer: system actor only, no student access.
create policy erasure_cancellations_system on billing.erasure_cancellations for all to qm_billing
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

-- When Stripe created the subscription; created_at is when our webhook ran, which can be much later. Null: written by
-- the version before, which does not know it.
alter table billing.subscriptions add column stripe_created_at timestamptz;

create or replace function billing.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from billing.stripe_events where expires_at < now();
  delete from billing.invoices where expires_at < now();
  -- A cancellation outlives every outbox row (30 days) that could still bring its request back.
  delete from billing.erasure_cancellations where created_at < now() - interval '35 days';
  -- Backstop for erasure (events.md §6): the user.deleted handler does this; anything left for a tombstoned user.
  delete from billing.subscriptions s using billing.tombstones t where s.user_id = t.user_id;
  delete from billing.customers c using billing.tombstones t where c.user_id = t.user_id;
  delete from billing.complimentary_grants g using billing.tombstones t where g.user_id = t.user_id;
  delete from billing.erasure_cancellations e using billing.tombstones t where e.user_id = t.user_id;
  update billing.invoices i set user_id = null from billing.tombstones t where i.user_id = t.user_id;
end
$$;
revoke all on function billing.purge_retention() from public, anon, authenticated, service_role, qm_billing;
