-- Exams' copy of each student's tier, fed by subscription.changed (README §5.3, api.md §2.1: entitlements are checked
-- against the module's own copy, never qm:tier). Retention: the account's lifetime; the user.deleted handler deletes it.
create table exams.entitlements (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  tier text not null default 'free' check (tier in ('free', 'premium')),
  status text not null default 'active' check (status in ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  current_period_end timestamptz,
  stripe_event_created timestamptz,
  last_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table exams.entitlements enable row level security;
create trigger entitlements_updated_at before update on exams.entitlements
  for each row execute function exams.set_updated_at();
create policy entitlements_system on exams.entitlements for all to qm_exams
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy entitlements_own_read on exams.entitlements for select to qm_exams
  using (user_id = (auth.jwt() ->> 'qm:uid'));

-- The retention backstop also clears entitlement copies of tombstoned users.
create or replace function exams.purge_retention()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
  m integer;
  e integer;
begin
  delete from exams.attempts a using exams.tombstones t where a.user_id = t.user_id;
  get diagnostics n = row_count;
  delete from exams.exercise_attempts x using exams.tombstones t where x.user_id = t.user_id;
  get diagnostics m = row_count;
  delete from exams.entitlements x using exams.tombstones t where x.user_id = t.user_id;
  get diagnostics e = row_count;
  return n + m + e;
end
$$;
revoke all on function exams.purge_retention() from public, anon, authenticated, service_role, qm_exams;
