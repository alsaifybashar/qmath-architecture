-- README §11.5: account inactivity counts from profile.users.last_active_at, which nothing wrote after sign-up (F-02). Supabase
-- Auth calls the access-token hook at sign-in and at every token refresh (hourly), so a student who stays signed in counts too.

-- Moves last_active_at forward at most once per UTC day. It never raises and waits at most 200 ms for a lock: a lost write is
-- retried at the next refresh, while a failed or slow hook would stop the sign-in.
create function profile.record_activity(p_user_id text)
returns void
language plpgsql
set search_path = pg_catalog
set lock_timeout = '200ms'
as $$
begin
  update profile.users set last_active_at = now()
  where user_id = p_user_id and last_active_at < date_trunc('day', now(), 'UTC');
exception when others then
  raise warning 'record_activity failed: %', sqlstate;
end
$$;
revoke all on function profile.record_activity(text) from public, anon, authenticated, service_role, qm_profile;

-- Unchanged from 20261229110000_profile_signup_locale.sql except for the record_activity call.
create or replace function profile.access_token_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_auth uuid := (event ->> 'user_id')::uuid;
  v_uid text;
  v_tenant text;
  v_created timestamptz;
  v_event text;
  v_locale text;
  utc constant text := 'YYYY-MM-DD"T"HH24:MI:SS"Z"';
begin
  if v_auth is null or jsonb_typeof(event -> 'claims') is distinct from 'object' then
    raise exception 'access_token_hook: event without user_id or claims';
  end if;
  select user_id, tenant_id into v_uid, v_tenant from profile.identity_map where auth_user_id = v_auth;
  if v_uid is null then
    insert into profile.identity_map (auth_user_id, user_id) values (v_auth, profile.new_ulid())
    on conflict (auth_user_id) do nothing
    returning user_id, tenant_id, created_at into v_uid, v_tenant, v_created;
    if v_uid is null then
      -- A concurrent first sign-in inserted the mapping and emits the event.
      select user_id, tenant_id into strict v_uid, v_tenant from profile.identity_map where auth_user_id = v_auth;
    else
      v_event := profile.new_ulid();
      -- The page's language, sent at sign-up. The user can edit user_metadata, so it sets only this preference and any
      -- other value means sv.
      v_locale := case event -> 'claims' -> 'user_metadata' -> 'locale' when '"en"'::jsonb then 'en' else 'sv' end;
      insert into profile.users (user_id, tenant_id, locale) values (v_uid, v_tenant, v_locale) on conflict (user_id) do nothing;
      insert into profile.outbox (event_id, source, detail_type, envelope)
      values (v_event, 'qmath.profile', 'user.created', jsonb_build_object(
        'source', 'qmath.profile',
        'detail-type', 'user.created',
        'meta', jsonb_build_object(
          'eventId', v_event,
          'schemaVersion', 1,
          'occurredAt', to_char(v_created at time zone 'UTC', utc),
          'correlationId', v_event,
          'producer', 'profile',
          'tenantId', v_tenant),
        'data', jsonb_build_object(
          'userId', v_uid,
          'locale', v_locale,
          'signUpMethod', case event -> 'claims' -> 'app_metadata' ->> 'provider'
                            when 'google' then 'google' when 'azure' then 'microsoft' when 'apple' then 'apple'
                            else 'email' end,
          'createdAt', to_char(v_created at time zone 'UTC', utc))));
    end if;
  end if;
  perform profile.record_activity(v_uid);
  -- qm:roles and qm:tier are hints with fixed fallbacks (ADR-0028); access is checked on the server.
  return jsonb_build_object('claims', (event -> 'claims') || jsonb_build_object(
    'qm:uid', v_uid, 'qm:tenant', v_tenant, 'qm:roles', jsonb_build_array('student'), 'qm:tier', 'free'));
end
$$;

-- Nobody is judged on their sign-up date: existing accounts count as active on the day this ships.
update profile.users set last_active_at = now();
