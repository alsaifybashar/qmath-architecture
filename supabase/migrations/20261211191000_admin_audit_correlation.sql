-- Audit rows carry the request's x-correlation-id (api.md §2.2, AuditRecord.correlationId), so an auditor can match a
-- row to logs, Sentry and the response. request_id stays server-generated: it pairs intent and outcome and must not be
-- chosen by the client. The value is hashed last, and concat_ws skips NULL, so rows written before this keep their hash.
alter table admin.audit_log
  add column correlation_id text check (correlation_id ~ '^[A-Za-z0-9._-]{8,64}$');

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
    coalesce(r.diff::text, ''), r.correlation_id), 'UTF8')), 'hex')
$$;
