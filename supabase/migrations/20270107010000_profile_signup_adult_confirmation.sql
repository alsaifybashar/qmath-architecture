-- Once enabled at Supabase Auth, this hook checks every new self-service account,
-- including direct Auth API calls. The confirmation is a declaration, not proof of age,
-- and is not stored apart from the Auth user metadata.
create function profile.before_self_service_signup(event jsonb)
returns jsonb
language sql
set search_path = pg_catalog
as $$
  select case
    when event #>> '{user,user_metadata,adultConfirmed}' = 'true' then '{}'::jsonb
    else jsonb_build_object('error', jsonb_build_object(
      'http_code', 400, 'message', 'Confirm that you are 18 or older to create an account.'))
  end
$$;
revoke all on function profile.before_self_service_signup(jsonb) from public, anon, authenticated, service_role, qm_profile;
grant execute on function profile.before_self_service_signup(jsonb) to supabase_auth_admin;
