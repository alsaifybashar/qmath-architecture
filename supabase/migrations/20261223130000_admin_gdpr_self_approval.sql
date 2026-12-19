-- ADR-0048: while admin.admins has exactly one active admin (disabled_at is null), the admin-super who requested an
-- erasure may approve it themselves 24 hours after the request was created. The rule ends on its own once a second
-- admin is active. Destructive only in form: it replaces the approver <> requester check (DROP CONSTRAINT); no data
-- changes, and the running app keeps working.
create or replace function admin.may_self_approve(p_created_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select p_created_at <= now() - interval '24 hours'
    and (select count(*) from admin.admins where disabled_at is null) = 1
$$;
revoke all on function admin.may_self_approve(timestamptz) from public, anon, authenticated, service_role;
grant execute on function admin.may_self_approve(timestamptz) to qm_admin;

-- The 24-hour clock starts at created_at, so the module role may set only the columns it inserts today.
revoke insert on admin.erasure_requests from qm_admin;
grant insert (request_id, user_id, requested_by) on admin.erasure_requests to qm_admin;

-- Every writer, the owner included: a requester approves only 24 hours or more after the request.
alter table admin.erasure_requests add constraint erasure_requests_approver_check
  check (approved_by is null or approved_by <> requested_by or decided_at - created_at >= interval '24 hours');
alter table admin.erasure_requests drop constraint erasure_requests_check;

-- The admin role: a self-approval also needs one active admin now, measured on the database clock.
alter policy erasure_requests_decide on admin.erasure_requests
  with check (
    (status = 'CANCELLED' and admin.is_admin(array['admin-support']))
    or (status = 'APPROVED' and admin.is_admin(array['admin-super']) and approved_by = (auth.jwt() ->> 'qm:uid')
        and (approved_by <> requested_by or admin.may_self_approve(created_at)))
  );
