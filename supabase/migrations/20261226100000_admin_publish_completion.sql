-- ADR-0045 §5: admin_events subscribes to content.published, and the admin consumer completes the matching CMS publish
-- job and writes its audit outcome in one transaction. Before this, every publish ended as outcome UNKNOWN (sweeper).
insert into platform.subscriptions (detail_type, queue) values ('content.published', 'admin_events')
on conflict do nothing;

-- The publish route stores {itemId, version} as the job's params (content's job ID is not known to admin). Every still
-- open publish job for that version succeeds, and each gets a SUCCESS outcome copied from its intent row unless one
-- exists already (a late event after the sweeper's UNKNOWN adds nothing). Conditional updates, so a redelivery
-- changes nothing. Security definer so qm_admin_consumer needs no grant on admin.jobs or admin.audit_log.
create or replace function admin.complete_publish_job(p_item_id text, p_version integer)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  j record;
  n integer := 0;
begin
  if coalesce(current_setting('qm.actor', true), '') <> 'system' then
    raise exception 'complete_publish_job: system work only' using errcode = '42501';
  end if;
  for j in
    update admin.jobs set status = 'SUCCEEDED', result = '{}', started_at = coalesce(started_at, now()), finished_at = now(),
                          updated_at = now()
     where kind = 'publish' and status in ('PENDING', 'RUNNING')
       and params ->> 'itemId' = p_item_id and params ->> 'version' = p_version::text
    returning request_id
  loop
    insert into admin.audit_log (audit_id, tenant_id, phase, request_id, actor_user_id, actor_roles, ip_truncated, aal,
                                 auth_time, action, target_type, target_id, result)
    select admin.new_ulid(), i.tenant_id, 'outcome', i.request_id, i.actor_user_id, i.actor_roles, i.ip_truncated, i.aal,
           i.auth_time, i.action, i.target_type, i.target_id, 'SUCCESS'
      from admin.audit_log i
     where i.request_id = j.request_id and i.phase = 'intent'
       and not exists (select 1 from admin.audit_log o where o.request_id = j.request_id and o.phase = 'outcome');
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function admin.complete_publish_job(text, integer) from public, anon, authenticated, service_role, qm_admin;
grant execute on function admin.complete_publish_job(text, integer) to qm_admin_consumer;
