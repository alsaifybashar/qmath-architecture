-- GDPR erasure orchestration in the profile module (README §5.1, events.md §6.1, ADR-0019, ADR-0029).
-- Postgres does the parts that need no outside call: starting erasures when the grace ends, deleting the profile
-- module's own rows, and deleting the Supabase Auth user. The erasure ledger (S3) is written by the TypeScript
-- orchestrator between the row deletion and the auth-user deletion, so the auth user is deleted last.

-- Every erasure tracker names its participants; an empty list would finalise before any module deleted its data.
alter table profile.dsr add constraint dsr_erasure_has_participants
  check (kind <> 'erasure' or cardinality(participants) > 0);

-- erasure-execute (hourly): GRACE trackers whose 7-day grace has ended move to IN_PROGRESS and emit user.deleted in the
-- same transaction. The envelope matches buildEnvelope in @qmath/events; an integration test checks it against the
-- contract.
create or replace function profile.erasure_execute(p_limit integer default 500)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  r record;
  v_event text;
  n integer := 0;
  utc constant text := 'YYYY-MM-DD"T"HH24:MI:SS"Z"';
begin
  for r in
    select request_id, user_id, tenant_id, requested_by, created_at
    from profile.dsr
    where kind = 'erasure' and status = 'GRACE' and execute_at <= now()
    order by execute_at
    limit p_limit
    for update skip locked
  loop
    update profile.dsr set status = 'IN_PROGRESS', updated_at = now() where request_id = r.request_id;
    v_event := profile.new_ulid();
    insert into profile.outbox (event_id, source, detail_type, envelope)
    values (v_event, 'qmath.profile', 'user.deleted', jsonb_build_object(
      'source', 'qmath.profile',
      'detail-type', 'user.deleted',
      'meta', jsonb_build_object(
        'eventId', v_event,
        'schemaVersion', 1,
        'occurredAt', to_char(now() at time zone 'UTC', utc),
        'correlationId', r.request_id,
        'producer', 'profile',
        'tenantId', r.tenant_id),
      'data', jsonb_build_object(
        'userId', r.user_id,
        'erasureRequestId', r.request_id,
        'requestedBy', case r.requested_by when 'student' then 'self' else 'admin' end,
        'requestedAt', to_char(r.created_at at time zone 'UTC', utc))));
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function profile.erasure_execute(integer) from public, anon, authenticated, service_role, qm_profile;
select cron.schedule('erasure-execute', '5 * * * *', 'select profile.erasure_execute()');

-- Deletes the profile module's rows for a user whose erasure is IN_PROGRESS and acknowledged by every participant.
-- consent_log is append-only for the module role, so only this function deletes from it. The erasure tracker itself
-- is kept (it holds IDs only) and finalised by the orchestrator. Returns the deleted counts per store.
create or replace function profile.erase_user_rows(p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_user text;
  c_users integer;
  c_consent integer;
  c_dsr integer;
  c_keys integer;
begin
  select user_id into v_user from profile.dsr
  where request_id = p_request_id and kind = 'erasure' and status = 'IN_PROGRESS'
    and participants <@ completed_participants;
  if v_user is null then
    raise exception 'erase_user_rows: erasure % is not ready', p_request_id using errcode = '42501';
  end if;
  delete from profile.consent_log where user_id = v_user;
  get diagnostics c_consent = row_count;
  delete from profile.users where user_id = v_user;
  get diagnostics c_users = row_count;
  delete from profile.dsr where user_id = v_user and request_id <> p_request_id;
  get diagnostics c_dsr = row_count;
  delete from profile.idempotency_keys where user_id = v_user;
  get diagnostics c_keys = row_count;
  return jsonb_build_object('users', c_users, 'consentLog', c_consent, 'dsr', c_dsr, 'idempotencyKeys', c_keys);
end
$$;
revoke all on function profile.erase_user_rows(text) from public, anon, authenticated, service_role;
grant execute on function profile.erase_user_rows(text) to qm_profile;

-- The last step of finalisation, in one transaction (events.md §6.1): record the user in profile.erased and the
-- tombstone, delete the Supabase Auth user (cascading its identities, sessions and refresh tokens) and the identity
-- mapping, and complete the tracker. The orchestrator calls it only after the ledger write succeeded. It refuses unless
-- the tracker is IN_PROGRESS, acknowledged by every participant, and the profile rows are already gone. Returns the
-- user ID, or NULL when there is nothing to do (already completed), so a retry emits no second event.
create or replace function profile.complete_erasure(p_request_id text)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  t record;
  v_auth uuid;
begin
  select user_id, tenant_id, status, participants <@ completed_participants as ready into t
  from profile.dsr where request_id = p_request_id and kind = 'erasure'
  for update;
  if t.status = 'COMPLETED' then
    return null;
  end if;
  if t.status is distinct from 'IN_PROGRESS' or not t.ready or exists (select 1 from profile.users where user_id = t.user_id) then
    raise exception 'complete_erasure: erasure % is not ready', p_request_id using errcode = '42501';
  end if;
  insert into profile.erased (user_id, tenant_id, erasure_request_id) values (t.user_id, t.tenant_id, p_request_id)
  on conflict (user_id) do nothing;
  insert into profile.tombstones (user_id, tenant_id) values (t.user_id, t.tenant_id) on conflict (user_id) do nothing;
  select auth_user_id into v_auth from profile.identity_map where user_id = t.user_id;
  delete from auth.users where id = v_auth;
  delete from profile.identity_map where user_id = t.user_id;
  update profile.dsr set status = 'COMPLETED', updated_at = now() where request_id = p_request_id;
  return t.user_id;
end
$$;
revoke all on function profile.complete_erasure(text) from public, anon, authenticated, service_role;
grant execute on function profile.complete_erasure(text) to qm_profile;

-- Only complete_erasure records a user as erased; the module role keeps read access (ensureUser checks it).
revoke insert, update on profile.erased from qm_profile;
