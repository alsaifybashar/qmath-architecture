-- Two-person GDPR erasure (api.md §4.11, ADM-02f): DELETE /v1/users/{userId} records a pending request here, and a
-- second admin-super approves it; approval opens profile's GRACE tracker under the same request_id. The operator's
-- reason stays in the audit log only. Holds IDs only; terminal rows are purged after 30 days.
create table admin.erasure_requests (
  request_id text primary key check (request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  status text not null default 'PENDING_APPROVAL' check (status in ('PENDING_APPROVAL', 'APPROVED', 'CANCELLED')),
  requested_by text not null check (requested_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  approved_by text check (approved_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The approver is never the requester, whatever the caller does.
  check (approved_by is null or approved_by <> requested_by),
  check ((status = 'APPROVED') = (approved_by is not null)),
  check ((status = 'PENDING_APPROVAL') = (decided_at is null))
);
create unique index erasure_requests_one_pending on admin.erasure_requests (user_id) where status = 'PENDING_APPROVAL';
create index erasure_requests_list on admin.erasure_requests (request_id desc) where status = 'PENDING_APPROVAL';
create index erasure_requests_purge on admin.erasure_requests (decided_at) where status <> 'PENDING_APPROVAL';

alter table admin.erasure_requests enable row level security;
create policy erasure_requests_read on admin.erasure_requests for select to qm_admin
  using (admin.is_admin(array['admin-support']));
create policy erasure_requests_request on admin.erasure_requests for insert to qm_admin
  with check (admin.is_admin(array['admin-support']) and requested_by = (auth.jwt() ->> 'qm:uid') and status = 'PENDING_APPROVAL');
-- Only a pending request is decided, once: support may cancel; only admin-super may approve, and only as themselves.
-- The module role may change the decision columns only, so the requester cannot be rewritten to pass the check.
create policy erasure_requests_decide on admin.erasure_requests for update to qm_admin
  using (status = 'PENDING_APPROVAL' and admin.is_admin(array['admin-support']))
  with check (
    (status = 'CANCELLED' and admin.is_admin(array['admin-support']))
    or (status = 'APPROVED' and admin.is_admin(array['admin-super']) and approved_by = (auth.jwt() ->> 'qm:uid'))
  );
revoke update, delete, truncate on admin.erasure_requests from qm_admin;
grant update (status, approved_by, decided_at, updated_at) on admin.erasure_requests to qm_admin;

create or replace function admin.purge_erasure_requests()
returns integer
language sql
security definer
set search_path = pg_catalog
as $$
  with gone as (
    delete from admin.erasure_requests where status <> 'PENDING_APPROVAL' and decided_at < now() - interval '30 days' returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function admin.purge_erasure_requests() from public, anon, authenticated, service_role, qm_admin;
select cron.schedule('admin-erasure-requests-purge', '17 3 * * *', 'select admin.purge_erasure_requests()');
