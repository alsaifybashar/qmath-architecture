-- Admin port helpers (PRF-05). Both run only for the module's system actor: the admin port calls them after it
-- has checked the admin's role, never with a student's claims.

create or replace function profile.admin_user_by_email(p_email text)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'admin_user_by_email: system actor only' using errcode = '42501';
  end if;
  return (select m.user_id from auth.users a join profile.identity_map m on m.auth_user_id = a.id
          where lower(a.email) = lower(p_email) limit 1);
end
$$;
revoke all on function profile.admin_user_by_email(text) from public, anon, authenticated, service_role;
grant execute on function profile.admin_user_by_email(text) to qm_profile;

-- Mirrors profile.users.status onto the auth user: suspended bans and revokes sessions; active lifts the ban
-- unless an erasure is pending, which keeps its own ban (profile.ban_for_erasure).
create or replace function profile.apply_suspension(p_user_id text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_status text;
  v_auth uuid;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'apply_suspension: system actor only' using errcode = '42501';
  end if;
  select status into v_status from profile.users where user_id = p_user_id;
  if v_status is null then
    raise exception 'apply_suspension: unknown user' using errcode = 'P0002';
  end if;
  select auth_user_id into v_auth from profile.identity_map where user_id = p_user_id;
  if v_auth is null then
    return;
  end if;
  if v_status = 'suspended' then
    update auth.users set banned_until = now() + interval '100 years' where id = v_auth;
    delete from auth.refresh_tokens where user_id = v_auth::text;
    delete from auth.sessions where user_id = v_auth;
  elsif not exists (select 1 from profile.dsr where user_id = p_user_id and kind = 'erasure'
                    and status in ('GRACE', 'IN_PROGRESS')) then
    update auth.users set banned_until = null where id = v_auth;
  end if;
end
$$;
revoke all on function profile.apply_suspension(text) from public, anon, authenticated, service_role;
grant execute on function profile.apply_suspension(text) to qm_profile;
