-- Complimentary premium (BIL-07b, README §5.10): a grant lives in billing's own table, not as a Stripe trial. An admin-super
-- grant runs until `until`; the `billing-complimentary` job ends grants that expired or were revoked and emits the
-- downgrade when no Stripe subscription keeps the user premium. Retention: the account's lifetime, like subscriptions;
-- erasure deletes the rows, and the nightly purge is the backstop for tombstoned users.
create table billing.complimentary_grants (
  grant_id text primary key check (grant_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  until timestamptz not null,
  -- The granting admin's qmathUserId; the reason is kept only in the admin audit log.
  granted_by text not null check (granted_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  revoked_at timestamptz,
  -- Set by the job once the end has been applied (and the downgrade emitted when due).
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (until > created_at)
);
create index complimentary_grants_user on billing.complimentary_grants (user_id) where ended_at is null;
create index complimentary_grants_due on billing.complimentary_grants (until) where ended_at is null;

-- Written and read only by the module itself: students have no policy, so no access at all.
alter table billing.complimentary_grants enable row level security;
create policy complimentary_grants_system on billing.complimentary_grants for all to qm_billing
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create trigger complimentary_grants_updated_at before update on billing.complimentary_grants
  for each row execute function billing.set_updated_at();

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
  delete from billing.complimentary_grants g using billing.tombstones t where g.user_id = t.user_id;
  update billing.invoices i set user_id = null from billing.tombstones t where i.user_id = t.user_id;
end
$$;
revoke all on function billing.purge_retention() from public, anon, authenticated, service_role, qm_billing;

-- The job runs in the student app (it writes subscription.changed through the outbox), and only when a grant is due.
select cron.schedule('billing-complimentary', '* * * * *',
  $$select platform.call_job('billing-complimentary')
     where exists (select 1 from billing.complimentary_grants where ended_at is null and (revoked_at is not null or until <= now()))$$);
