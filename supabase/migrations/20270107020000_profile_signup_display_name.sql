-- Preserve the name collected at email sign-up when the first token creates the profile.
-- Auth user metadata is user-editable, so treat this only as a profile preference.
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
  v_display_name text;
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
      select user_id, tenant_id into strict v_uid, v_tenant from profile.identity_map where auth_user_id = v_auth;
    else
      v_event := profile.new_ulid();
      v_locale := case event -> 'claims' -> 'user_metadata' -> 'locale' when '"en"'::jsonb then 'en' else 'sv' end;
      if jsonb_typeof(event -> 'claims' -> 'user_metadata' -> 'displayName') = 'string' then
        v_display_name := nullif(btrim(event #>> '{claims,user_metadata,displayName}'), '');
        if char_length(v_display_name) > 80 then v_display_name := null; end if;
      end if;
      insert into profile.users (user_id, tenant_id, locale, display_name)
      values (v_uid, v_tenant, v_locale, v_display_name) on conflict (user_id) do nothing;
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
  return jsonb_build_object('claims', (event -> 'claims') || jsonb_build_object(
    'qm:uid', v_uid, 'qm:tenant', v_tenant, 'qm:roles', jsonb_build_array('student'), 'qm:tier', 'free'));
end
$$;
