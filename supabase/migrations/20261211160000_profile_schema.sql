-- Profile module tables (README §5.1, §4.3, §11.5). The module role qm_profile reads and writes them. When a request
-- acts for a student (request.jwt.claims carries qm:uid), the policies limit it to that student's rows; system work
-- without student claims (consumers, jobs) sees every row.
select platform.enable_events('profile');
-- Supabase Auth has usage on this schema (the access-token hook), so the queue reader must not stay executable by PUBLIC.
revoke all on function profile.read_events(integer, integer, integer, text) from public;
grant execute on function profile.read_events(integer, integer, integer, text) to qm_profile;

-- The acting student's qmathUserId, or null for system work. Read from the claims directly: module roles have no
-- grant on the auth schema.
create or replace function profile.current_uid()
returns text
language sql
stable
set search_path = pg_catalog
as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'qm:uid'
$$;
revoke all on function profile.current_uid() from public, anon, authenticated, service_role;
grant execute on function profile.current_uid() to qm_profile;

create table profile.users (
  user_id text primary key references profile.identity_map (user_id),
  tenant_id text not null default 'b2c',
  display_name text check (char_length(display_name) between 1 and 80),
  locale text not null default 'sv' check (locale in ('sv', 'en')),
  timezone text not null default 'Europe/Stockholm',
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  -- UI hint projected from subscription.changed; access is checked against each module's own copy.
  tier text not null default 'free' check (tier in ('free', 'premium')),
  tier_changed_at timestamptz,
  status text not null default 'active' check (status in ('active', 'suspended')),
  -- §11.5: inactive for 24 months → warning → erasure.
  last_active_at timestamptz not null default now(),
  inactivity_warned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Append-only consent ledger (PRV-01). Rows go only with the account (erasure).
create table profile.consent_log (
  consent_id text primary key check (consent_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null references profile.users (user_id) on delete cascade,
  tenant_id text not null default 'b2c',
  analytics boolean not null,
  device_signals boolean not null,
  marketing_email boolean not null,
  policy_version text not null,
  banner_hash text not null,
  created_at timestamptz not null default now()
);
create index consent_log_user on profile.consent_log (user_id, created_at desc);
revoke update, truncate on profile.consent_log from qm_profile;

-- GDPR export and erasure trackers (events.md §6). No foreign key: an erasure tracker outlives the profile row.
create table profile.dsr (
  request_id text primary key check (request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null,
  tenant_id text not null default 'b2c',
  kind text not null check (kind in ('export', 'erasure')),
  status text not null check (
    (kind = 'export' and status in ('PENDING', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED'))
    or (kind = 'erasure' and status in ('GRACE', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'))
  ),
  requested_by text not null check (requested_by in ('student', 'admin')),
  participants text[] not null default '{}',
  completed_participants text[] not null default '{}',
  execute_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'erasure' or execute_at is not null)
);
create index dsr_user on profile.dsr (user_id, created_at desc);
create index dsr_due on profile.dsr (execute_at) where kind = 'erasure' and status = 'GRACE';

-- Secondary copy of finalised erasures (events.md §6.1); kept ≈ 100 days like the erasure ledger.
create table profile.erased (
  user_id text primary key,
  erasure_request_id text not null,
  erased_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['users', 'consent_log', 'dsr'] loop
    execute format($p$create policy %1$s_module on profile.%1$I for all to qm_profile
      using (profile.current_uid() is null or user_id = profile.current_uid())
      with check (profile.current_uid() is null or user_id = profile.current_uid())$p$, t);
  end loop;
  -- Never visible in a student request: the auth user ID and the erasure record are system data.
  foreach t in array array['identity_map', 'erased'] loop
    execute format($p$create policy %1$s_system on profile.%1$I for all to qm_profile
      using (profile.current_uid() is null) with check (profile.current_uid() is null)$p$, t);
  end loop;
end
$$;

-- Nightly retention (§11.5): exports expire after their 7-day download window; the erasure copy goes after 100 days.
-- Inactive-account erasure is a profile job (warning first), not a purge.
create or replace function profile.purge_retention()
returns void
language sql
security definer
set search_path = pg_catalog
as $$
  update profile.dsr set status = 'EXPIRED', updated_at = now()
  where kind = 'export' and status = 'READY' and expires_at < now();
  delete from profile.erased where erased_at < now() - interval '100 days';
$$;
revoke all on function profile.purge_retention() from public, anon, authenticated, service_role, qm_profile;

select cron.schedule('profile-retention', '30 3 * * *', 'select profile.purge_retention()');
