-- README §11.5: inactive for 24 months, then a warning, then 30 days later the existing erasure flow (same tracker as DELETE /me).
insert into platform.event_producers (module, detail_type) values ('profile', 'user.inactivity.warned') on conflict do nothing;
insert into platform.subscriptions (detail_type, queue) values ('user.inactivity.warned', 'notifications_events') on conflict do nothing;

-- The Auth sign-in is a backstop for a last_active_at write that failed (the token hook swallows errors, README §5.1).
create function profile.active_since(p_user_id text, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (select 1 from profile.users where user_id = p_user_id and last_active_at > p_since)
      or exists (select 1 from profile.identity_map m join auth.users a on a.id = m.auth_user_id
                 where m.user_id = p_user_id and a.last_sign_in_at > p_since)
$$;
revoke all on function profile.active_since(text, timestamptz) from public, anon, authenticated, service_role, qm_profile;

-- Daily. A user whose advisory lock (the one DELETE /me and the admin approve take) is busy waits for the next run.
create function profile.inactivity_sweep(p_limit integer default 500)
returns table (warned integer, erasures integer)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  r record;
  v_event text;
  v_request text;
  v_at timestamptz;
  utc constant text := 'YYYY-MM-DD"T"HH24:MI:SS"Z"';
  -- Same list as GDPR_PARTICIPANT_MODULES in @qmath/contracts; an integration test keeps them equal.
  participants constant text[] := array['content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications', 'gamification', 'billing'];
begin
  warned := 0;
  erasures := 0;

  -- Step 1 (events.md §6.1): activity cancels a warning. So does a suspension in force at this run, so reinstatement starts the
  -- 30 days again, and so does an open erasure: if that one is cancelled later, the old warning must not erase the account.
  update profile.users u set inactivity_warned_at = null
  where inactivity_warned_at is not null and (status <> 'active' or profile.active_since(user_id, inactivity_warned_at)
    or exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS')));

  -- Step 2: start the erasure. Counted by UTC date, so the daily run never starts a day late.
  for r in
    select u.user_id, u.tenant_id from profile.users u
    where u.inactivity_warned_at is not null and u.status = 'active'
      and (u.inactivity_warned_at at time zone 'UTC')::date + 30 <= (now() at time zone 'UTC')::date
      and not profile.active_since(u.user_id, u.inactivity_warned_at)
      and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS'))
    order by u.inactivity_warned_at
    limit p_limit
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('profile-dsr:' || r.user_id, 0));
    -- Lock order: advisory lock, Auth row, profile row (the other way round can deadlock). A sign-in writes the Auth row and a token
    -- refresh writes the profile row, so holding both makes any that commits later wait and lets the check below see any that committed.
    -- A row that is taken is skipped, never waited for: the next run picks the user up.
    perform 1 from auth.users a join profile.identity_map m on m.auth_user_id = a.id where m.user_id = r.user_id for no key update of a skip locked;
    continue when not found and exists (select 1 from auth.users a join profile.identity_map m on m.auth_user_id = a.id where m.user_id = r.user_id);
    perform 1 from profile.users where user_id = r.user_id for no key update skip locked;
    continue when not found;
    continue when not exists (
      select 1 from profile.users u
      where u.user_id = r.user_id and u.status = 'active' and u.inactivity_warned_at is not null
        and (u.inactivity_warned_at at time zone 'UTC')::date + 30 <= (now() at time zone 'UTC')::date
        and not profile.active_since(u.user_id, u.inactivity_warned_at)
        and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS')));
    v_request := profile.new_ulid();
    v_at := date_trunc('second', now() + interval '7 days');
    -- The tracker allows only 'student' and 'admin' (events.md §4).
    insert into profile.dsr (request_id, user_id, tenant_id, kind, status, requested_by, execute_at, participants)
    values (v_request, r.user_id, r.tenant_id, 'erasure', 'GRACE', 'admin', v_at, participants);
    perform profile.ban_for_erasure(r.user_id);
    v_event := profile.new_ulid();
    insert into profile.outbox (event_id, source, detail_type, envelope)
    values (v_event, 'qmath.profile', 'user.deletion.requested', jsonb_build_object(
      'source', 'qmath.profile',
      'detail-type', 'user.deletion.requested',
      'meta', jsonb_build_object(
        'eventId', v_event, 'schemaVersion', 1, 'occurredAt', to_char(now() at time zone 'UTC', utc),
        'correlationId', v_request, 'producer', 'profile', 'tenantId', r.tenant_id),
      'data', jsonb_build_object(
        'userId', r.user_id, 'erasureRequestId', v_request, 'requestedBy', 'admin',
        'executeAt', to_char(v_at at time zone 'UTC', utc))));
    update profile.users set inactivity_warned_at = null where user_id = r.user_id;
    erasures := erasures + 1;
  end loop;

  -- Step 3: warn. The filters sit in the candidate query, so rows that cannot be warned never fill the limit.
  for r in
    select u.user_id, u.tenant_id from profile.users u
    where u.inactivity_warned_at is null and u.status = 'active' and u.last_active_at < now() - interval '24 months'
      and not profile.active_since(u.user_id, now() - interval '24 months')
      and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS'))
    order by u.last_active_at
    limit p_limit
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('profile-dsr:' || r.user_id, 0));
    continue when not exists (
      select 1 from profile.users u
      where u.user_id = r.user_id and u.status = 'active' and u.inactivity_warned_at is null
        and not profile.active_since(u.user_id, now() - interval '24 months')
        and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS')));
    update profile.users set inactivity_warned_at = now() where user_id = r.user_id;
    v_event := profile.new_ulid();
    -- The start of the UTC day: the daily run is at 03:10 and never earlier, so the student is never told a time later than the start.
    insert into profile.outbox (event_id, source, detail_type, envelope)
    values (v_event, 'qmath.profile', 'user.inactivity.warned', jsonb_build_object(
      'source', 'qmath.profile',
      'detail-type', 'user.inactivity.warned',
      'meta', jsonb_build_object(
        'eventId', v_event, 'schemaVersion', 1, 'occurredAt', to_char(now() at time zone 'UTC', utc),
        'correlationId', v_event, 'producer', 'profile', 'tenantId', r.tenant_id),
      'data', jsonb_build_object(
        'userId', r.user_id,
        'erasureStartsAt', to_char(date_trunc('day', now() at time zone 'UTC') + interval '30 days', utc))));
    warned := warned + 1;
  end loop;
  return next;
end
$$;
revoke all on function profile.inactivity_sweep(integer) from public, anon, authenticated, service_role, qm_profile;

select cron.schedule('profile-inactivity', '10 3 * * *', 'select profile.inactivity_sweep()');
