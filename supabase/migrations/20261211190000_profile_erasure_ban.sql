-- Self-service erasure disables the account at once (api.md §4.1, events.md §6.1 step 1) without the service_role key:
-- the profile route calls this in the transaction that schedules the erasure. Only a user with an erasure in GRACE
-- can be banned, so the module role cannot ban arbitrary accounts. Access tokens already issued expire within 1 h.
create or replace function profile.ban_for_erasure(p_user_id text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_auth uuid;
begin
  if not exists (select 1 from profile.dsr where user_id = p_user_id and kind = 'erasure' and status = 'GRACE') then
    raise exception 'ban_for_erasure: no erasure in grace for this user' using errcode = '42501';
  end if;
  select auth_user_id into v_auth from profile.identity_map where user_id = p_user_id;
  if v_auth is null then
    return;
  end if;
  -- Far future rather than 'infinity', which Supabase Auth cannot parse. Cancelling the erasure clears it.
  update auth.users set banned_until = now() + interval '100 years' where id = v_auth;
  delete from auth.refresh_tokens where user_id = v_auth::text;
  delete from auth.sessions where user_id = v_auth;
end
$$;
revoke all on function profile.ban_for_erasure(text) from public, anon, authenticated, service_role;
grant execute on function profile.ban_for_erasure(text) to qm_profile;
