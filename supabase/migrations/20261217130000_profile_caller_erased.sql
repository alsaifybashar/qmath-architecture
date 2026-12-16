-- profile.erased is system-only under RLS, so a student transaction cannot see its own row and ensureUser's check
-- never fired. This answers only "is the caller erased?" for the token's own qm:uid, without exposing the row.
create or replace function profile.caller_erased()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (select 1 from profile.erased where user_id = (auth.jwt() ->> 'qm:uid'));
$$;
revoke all on function profile.caller_erased() from public, anon, authenticated, service_role;
grant execute on function profile.caller_erased() to qm_profile;
