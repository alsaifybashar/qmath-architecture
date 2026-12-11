-- Admin module tables (README §5.11, §4.3, §11.5; ADR-0018, ADR-0043). The app connects as qm_admin. Admin access is
-- enforced here and in server middleware: a request carries the verified JWT (request.jwt.claims) and passes only
-- when its qm:uid has an active row in admin.admins with a matching role and the token is at aal2. System work
-- (consumers, jobs, the maintenance and flag reads of other modules' middleware) opts in with
-- set_config('qm.actor', 'system', true). Any qm_admin session can set that flag, so on admins, audit_log, flags and
-- maintenance it only reads: writes there need an admin token. Cron jobs run as the owner and need no policy. Neither set: no rows (fail closed). Same access model as profile and content.
-- Admins sign in to the shared Supabase Auth instance, so admins.user_id is their qm:uid. No student owns any admin
-- row; the only own-row policy lets an admin read their own admins row.
select platform.enable_events('admin');

create or replace function admin.new_ulid()
returns text
language plpgsql
volatile
set search_path = pg_catalog
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  rnd bytea := extensions.gen_random_bytes(10);
  result text := '';
  chunk bigint;
begin
  for i in reverse 9..0 loop
    result := result || substr(alphabet, ((ms >> (i * 5)) & 31)::int + 1, 1);
  end loop;
  for c in 0..1 loop
    chunk := 0;
    for j in 0..4 loop
      chunk := (chunk << 8) | get_byte(rnd, c * 5 + j);
    end loop;
    for i in reverse 7..0 loop
      result := result || substr(alphabet, ((chunk >> (i * 5)) & 31)::int + 1, 1);
    end loop;
  end loop;
  return result;
end
$$;
revoke all on function admin.new_ulid() from public, anon, authenticated, service_role;

create table admin.admins (
  admin_id text primary key check (admin_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null unique check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  roles text[] not null check (
    cardinality(roles) > 0
    and roles <@ array['admin-super', 'admin-support', 'admin-finance', 'cms-editor', 'cms-reviewer', 'auditor', 'grader']
  ),
  invited_by text,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function admin.is_admin(p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    and exists (
      select 1 from admin.admins a
      where a.user_id = (auth.jwt() ->> 'qm:uid')
        and a.disabled_at is null
        and (p_roles is null or a.roles && p_roles or 'admin-super' = any (a.roles))
    )
$$;
revoke all on function admin.is_admin(text[]) from public, anon, authenticated, service_role;
grant execute on function admin.is_admin(text[]) to qm_admin;

-- One row per phase. `seq`, `prev_hash` and `row_hash` are set by the trigger below, never by the caller. Records hold
-- opaque IDs only (ADR-0018); `diff` is config-only with PII hashed. Rows are copied nightly to the Object Lock bucket
-- (`exported_at`) and purged here two years after creation, once copied.
create table admin.audit_log (
  audit_id text primary key check (audit_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  seq bigint not null unique,
  tenant_id text not null default 'b2c',
  ts timestamptz not null default now(),
  phase text not null check (phase in ('intent', 'outcome')),
  request_id text not null,
  actor_user_id text not null, -- the admin's qm:uid (admins.user_id), not admins.admin_id
  actor_roles text[] not null,
  ip_truncated text,
  aal text not null,
  auth_time timestamptz,
  action text not null,
  target_type text,
  target_id text,
  reason text,
  result text check (result in ('SUCCESS', 'FAILURE', 'UNKNOWN')),
  diff jsonb,
  prev_hash text not null,
  row_hash text not null,
  exported_at timestamptz,
  retain_until timestamptz not null default now() + interval '2 years',
  check ((phase = 'intent') = (result is null))
);
create index audit_log_request on admin.audit_log (request_id, phase);
create index audit_log_actor on admin.audit_log (actor_user_id, ts desc);
create index audit_log_target on admin.audit_log (target_type, target_id, ts desc);
create index audit_log_unexported on admin.audit_log (seq) where exported_at is null;
-- INSERT-only for the admin role (README §5.11). Export marking and the purge run through the functions below.
revoke update, delete, truncate on admin.audit_log from qm_admin;

create or replace function admin.audit_row_hash(r admin.audit_log)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select encode(sha256(convert_to(concat_ws('|', r.prev_hash, r.audit_id, r.seq::text,
    r.tenant_id, to_char(r.ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), r.phase, r.request_id, r.actor_user_id,
    array_to_string(r.actor_roles, ','), coalesce(r.ip_truncated, ''), r.aal,
    coalesce(to_char(r.auth_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), ''), r.action,
    coalesce(r.target_type, ''), coalesce(r.target_id, ''), coalesce(r.reason, ''), coalesce(r.result, ''),
    coalesce(r.diff::text, '')), 'UTF8')), 'hex')
$$;

create or replace function admin.audit_log_chain()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  last_row admin.audit_log;
begin
  perform pg_advisory_xact_lock(hashtext('admin.audit_log'));
  -- No caller (admin or system) controls the timestamp, the export mark or the retention date.
  new.ts := now();
  new.exported_at := null;
  new.retain_until := now() + interval '2 years';
  -- An admin's roles and step-up evidence come from admin.admins and the verified token, never from the caller.
  -- Rows without claims come only from owner jobs (the outcome sweeper), which copy them from the intent row.
  if (auth.jwt() ->> 'qm:uid') is not null then
    new.actor_roles := coalesce((select a.roles from admin.admins a where a.user_id = (auth.jwt() ->> 'qm:uid')), new.actor_roles);
    new.aal := coalesce(auth.jwt() ->> 'aal', 'aal1');
    new.auth_time := to_timestamp((select max((e ->> 'timestamp')::double precision)
                                   from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) e));
  end if;
  select * into last_row from admin.audit_log order by seq desc limit 1;
  new.seq := coalesce(last_row.seq, 0) + 1;
  new.prev_hash := coalesce(last_row.row_hash, repeat('0', 64));
  new.row_hash := admin.audit_row_hash(new);
  return new;
end
$$;
revoke all on function admin.audit_log_chain() from public;

create trigger audit_log_chain before insert on admin.audit_log
  for each row execute function admin.audit_log_chain();

-- Returns the audit_id of the first row whose hash or link does not match, or null when the retained chain is intact.
create or replace function admin.verify_audit_chain()
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  r admin.audit_log;
  prev text;
begin
  if coalesce(current_setting('qm.actor', true), '') <> 'system' and not admin.is_admin(array['auditor']) then
    raise exception 'verify_audit_chain: not allowed' using errcode = '42501';
  end if;
  for r in select * from admin.audit_log order by seq loop
    if r.row_hash <> admin.audit_row_hash(r) or (prev is not null and r.prev_hash <> prev) then
      return r.audit_id;
    end if;
    prev := r.row_hash;
  end loop;
  return null;
end
$$;
revoke all on function admin.verify_audit_chain() from public, anon, authenticated, service_role;
grant execute on function admin.verify_audit_chain() to qm_admin;

-- Marks rows up to `p_up_to_seq` as copied to the off-site bucket. Owner only (the export job): a false mark would let
-- the purge delete rows that were never copied.
create or replace function admin.mark_audit_exported(p_up_to_seq bigint)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  if coalesce(current_setting('qm.actor', true), '') <> 'system' then
    raise exception 'mark_audit_exported: system work only' using errcode = '42501';
  end if;
  update admin.audit_log set exported_at = now() where seq <= p_up_to_seq and exported_at is null;
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function admin.mark_audit_exported(bigint) from public, anon, authenticated, service_role, qm_admin;

-- ADR-0032: an intent with no outcome after 5 minutes gets an `outcome: UNKNOWN` row (job admin-audit-outcome-sweep).
create or replace function admin.sweep_audit_outcomes()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  i admin.audit_log;
  n integer := 0;
begin
  for i in
    select a.* from admin.audit_log a
    where a.phase = 'intent' and a.ts < now() - interval '5 minutes'
      and not exists (select 1 from admin.audit_log o where o.request_id = a.request_id and o.phase = 'outcome')
    order by a.seq
  loop
    insert into admin.audit_log (audit_id, tenant_id, phase, request_id, actor_user_id, actor_roles, ip_truncated, aal,
                                 auth_time, action, target_type, target_id, result)
    values (admin.new_ulid(), i.tenant_id, 'outcome', i.request_id, i.actor_user_id, i.actor_roles, i.ip_truncated,
            i.aal, i.auth_time, i.action, i.target_type, i.target_id, 'UNKNOWN');
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function admin.sweep_audit_outcomes() from public, anon, authenticated, service_role, qm_admin;

-- Feature flags (FR-ADM-06). Server code caches them for 30 s.
create table admin.flags (
  flag_id text primary key check (flag_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  enabled boolean not null default false,
  value jsonb,
  description text,
  version integer not null default 1,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Per-module maintenance mode (api.md §2.6). No row means not in maintenance.
create table admin.maintenance (
  maintenance_id text primary key check (maintenance_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  module text not null unique check (module in ('profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive',
    'planner', 'notifications', 'gamification', 'billing', 'admin')),
  enabled boolean not null default false,
  until timestamptz,
  message_en text,
  message_sv text,
  version integer not null default 1,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Long operations that return 202 {jobId} (api.md §2.8). `params` and `result` hold IDs and counts only.
create table admin.jobs (
  job_id text primary key check (job_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  kind text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED')),
  requested_by text not null,
  request_id text not null,
  params jsonb not null default '{}',
  result jsonb,
  error_code text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create index jobs_requester on admin.jobs (requested_by, created_at desc);
create index jobs_expiry on admin.jobs (expires_at);

-- Daily cost views (README §13.2). Totals per source and optional module; no user data.
create table admin.cost_snapshots (
  snapshot_id text primary key check (snapshot_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  period_date date not null,
  source text not null check (source in ('vercel', 'supabase', 'bedrock', 'other')),
  scope text not null default 'total',
  amount_usd numeric(12, 4) not null check (amount_usd >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 months',
  unique (period_date, source, scope)
);
create index cost_snapshots_expiry on admin.cost_snapshots (expires_at);

do $$
declare
  t text;
begin
  foreach t in array array['admins', 'audit_log', 'flags', 'maintenance'] loop
    execute format($p$create policy %1$s_system on admin.%1$I for select to qm_admin
      using (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  foreach t in array array['jobs', 'cost_snapshots'] loop
    execute format($p$create policy %1$s_system on admin.%1$I for all to qm_admin
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
end
$$;

create policy admins_self on admin.admins for select to qm_admin
  using (user_id = (auth.jwt() ->> 'qm:uid'));
create policy admins_super on admin.admins for all to qm_admin
  using (admin.is_admin(array['admin-super'])) with check (admin.is_admin(array['admin-super']));

-- The intent row is written before the action, so an actor can only write rows under their own admin ID.
create policy audit_log_insert_admin on admin.audit_log for insert to qm_admin
  with check (admin.is_admin() and actor_user_id = (auth.jwt() ->> 'qm:uid'));
create policy audit_log_select_auditor on admin.audit_log for select to qm_admin
  using (admin.is_admin(array['auditor']));

create policy flags_read on admin.flags for select to qm_admin using (admin.is_admin());
create policy flags_super on admin.flags for all to qm_admin
  using (admin.is_admin(array['admin-super'])) with check (admin.is_admin(array['admin-super']));
create policy maintenance_read on admin.maintenance for select to qm_admin using (admin.is_admin());
create policy maintenance_super on admin.maintenance for all to qm_admin
  using (admin.is_admin(array['admin-super'])) with check (admin.is_admin(array['admin-super']));

create policy jobs_own on admin.jobs for select to qm_admin
  using (admin.is_admin() and requested_by = (auth.jwt() ->> 'qm:uid'));
create policy jobs_own_insert on admin.jobs for insert to qm_admin
  with check (admin.is_admin() and requested_by = (auth.jwt() ->> 'qm:uid'));
create policy jobs_super on admin.jobs for all to qm_admin
  using (admin.is_admin(array['admin-super'])) with check (admin.is_admin(array['admin-super']));

create policy cost_snapshots_finance on admin.cost_snapshots for select to qm_admin
  using (admin.is_admin(array['admin-finance']));

-- Nightly retention (§11.5): audit rows 2 years after creation and only once copied off-site, finished jobs after
-- 30 days, cost snapshots after 24 months. The audit chain is verified from the oldest retained row.
create or replace function admin.purge_retention()
returns void
language sql
security definer
set search_path = pg_catalog
as $$
  delete from admin.audit_log where exported_at is not null and retain_until < now();
  delete from admin.jobs where status in ('SUCCEEDED', 'FAILED') and expires_at < now();
  delete from admin.cost_snapshots where expires_at < now();
$$;
revoke all on function admin.purge_retention() from public, anon, authenticated, service_role, qm_admin;

select cron.schedule('admin-retention', '45 3 * * *', 'select admin.purge_retention()');
select cron.schedule('admin-audit-outcome-sweep', '*/5 * * * *', 'select admin.sweep_audit_outcomes()');
