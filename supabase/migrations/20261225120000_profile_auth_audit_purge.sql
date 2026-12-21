-- D-06: Supabase Auth's audit log has no foreign key to auth.users, so its rows (actor_username, traits.user_email)
-- keep the email after the auth user is deleted. Finalisation calls this in the same transaction as
-- profile.complete_erasure, before it deletes the auth user, so the email is still known. Rows name the user by
-- payload.actor_id or payload.traits.user_id (the auth user ID) and by actor_username or traits.user_email (the email).
-- Emails are the current one plus every one the log ties to the auth ID (old addresses after an email change). An email
-- match counts only when the row names no other user ID, so another user who once had the address keeps their rows.
-- a SQL delete of auth.users writes no audit row. postgres holds DELETE on auth.audit_log_entries, granted by
-- supabase_auth_admin, locally and on hosted Supabase. Same guards as complete_erasure; a completed erasure has no
-- identity mapping left, so a retry deletes nothing.
create or replace function profile.purge_auth_audit_log(p_request_id text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  t record;
  v_auth text;
  v_email text;
  v_emails text[];
  n integer;
begin
  select user_id, status, participants <@ completed_participants as ready into t
  from profile.dsr where request_id = p_request_id and kind = 'erasure';
  if t.status = 'COMPLETED' then
    return 0;
  end if;
  if t.status is distinct from 'IN_PROGRESS' or not t.ready or exists (select 1 from profile.users where user_id = t.user_id) then
    raise exception 'purge_auth_audit_log: erasure % is not ready', p_request_id using errcode = '42501';
  end if;
  select m.auth_user_id::text, lower(u.email) into v_auth, v_email
  from profile.identity_map m left join auth.users u on u.id = m.auth_user_id
  where m.user_id = t.user_id;
  -- shortcut: no index on payload (auth owns the table), so this scans the log; add Auth log retention if it grows.
  select array_agg(distinct e) into v_emails
  from (
    select v_email as e
    union select lower(a.payload ->> 'actor_username') from auth.audit_log_entries a where a.payload ->> 'actor_id' = v_auth
    union select lower(a.payload -> 'traits' ->> 'user_email') from auth.audit_log_entries a
          where a.payload -> 'traits' ->> 'user_id' = v_auth
  ) s
  where e is not null and e <> '';
  delete from auth.audit_log_entries a
  where a.payload ->> 'actor_id' = v_auth
     or a.payload -> 'traits' ->> 'user_id' = v_auth
     or (lower(a.payload ->> 'actor_username') = any (v_emails) and coalesce(a.payload ->> 'actor_id', '') in ('', v_auth))
     or (lower(a.payload -> 'traits' ->> 'user_email') = any (v_emails)
         and coalesce(a.payload -> 'traits' ->> 'user_id', '') in ('', v_auth));
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function profile.purge_auth_audit_log(text) from public, anon, authenticated, service_role;
grant execute on function profile.purge_auth_audit_log(text) to qm_profile;
