-- Identity (README §5.1, ADR-0026, ADR-0028): the only map from the Supabase auth user ID to `qmathUserId`, and the
-- custom access-token hook that adds `qm:uid`. The hook creates the mapping on first sign-in (federated users
-- included) and raises on any error, so Supabase Auth never issues a token without `qm:uid`.
create table profile.identity_map (
  auth_user_id uuid primary key,
  user_id text not null unique check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  created_at timestamptz not null default now()
);

create or replace function profile.new_ulid()
returns text
language plpgsql
volatile
set search_path = pg_catalog
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  rnd bytea := extensions.gen_random_bytes(10);
  result text := '';
  chunk bigint;
begin
  for i in reverse 9..0 loop
    result := result || substr(alphabet, ((ms >> (i * 5)) & 31)::int + 1, 1);
  end loop;
  for c in 0..1 loop
    chunk := 0;
    for j in 0..4 loop
      chunk := (chunk << 8) | get_byte(rnd, c * 5 + j);
    end loop;
    for i in reverse 7..0 loop
      result := result || substr(alphabet, ((chunk >> (i * 5)) & 31)::int + 1, 1);
    end loop;
  end loop;
  return result;
end
$$;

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
begin
  if v_auth is null or jsonb_typeof(event -> 'claims') is distinct from 'object' then
    raise exception 'access_token_hook: event without user_id or claims';
  end if;
  select user_id, tenant_id into v_uid, v_tenant from profile.identity_map where auth_user_id = v_auth;
  if v_uid is null then
    insert into profile.identity_map (auth_user_id, user_id) values (v_auth, profile.new_ulid())
    on conflict (auth_user_id) do nothing;
    select user_id, tenant_id into strict v_uid, v_tenant from profile.identity_map where auth_user_id = v_auth;
  end if;
  -- qm:roles and qm:tier are hints with fixed fallbacks (ADR-0028); access is checked on the server.
  return jsonb_build_object('claims', (event -> 'claims') || jsonb_build_object(
    'qm:uid', v_uid, 'qm:tenant', v_tenant, 'qm:roles', jsonb_build_array('student'), 'qm:tier', 'free'));
end
$$;

revoke all on function profile.new_ulid() from public, anon, authenticated, service_role;
revoke all on function profile.access_token_hook(jsonb) from public, anon, authenticated, service_role;
grant usage on schema profile to supabase_auth_admin;
grant execute on function profile.access_token_hook(jsonb) to supabase_auth_admin;
