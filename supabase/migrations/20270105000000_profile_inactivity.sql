-- Accounts inactive for 24 months are warned, then erased (README §11.5, PRV-04, PRV-05, ADR-0019). profile.users.last_active_at
-- is written at every sign-in and token refresh (20270102110000). The warning is profile.users.inactivity_warned_at plus the
-- event user.inactivity.warned; 30 days later the existing erasure flow starts (tracker, ban, user.deletion.requested, 7-day
-- grace). Any activity after the warning cancels it. Suspended accounts are left alone: they cannot sign in to cancel. This is no second erasure path: it only creates the same tracker.
insert into platform.event_producers (module, detail_type) values ('profile', 'user.inactivity.warned') on conflict do nothing;
insert into platform.subscriptions (detail_type, queue) values ('user.inactivity.warned', 'notifications_events') on conflict do nothing;

-- Activity after `p_since`: the activity column, or the last sign-in of the Auth user. The second source covers a
-- last_active_at write that failed (the token hook swallows errors, README §5.1). Auth refreshes last_sign_in_at at
-- sign-in only, so it is a backstop, not the main record.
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

-- Daily. Returns how many accounts were warned and how many erasures were started. Each account is handled under the
-- same advisory lock as DELETE /me and the admin approve and cancel, and skipped when that lock is taken: the next
-- run picks it up. Its state is read again under the lock.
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

  -- Activity after the warning cancels it.
  update profile.users set inactivity_warned_at = null
  where inactivity_warned_at is not null and profile.active_since(user_id, inactivity_warned_at);

  -- Step 2: still inactive on the 30th day after the warning (by UTC date, so the daily run never starts a day late).
  for r in
    select user_id, tenant_id from profile.users
    where inactivity_warned_at is not null and status = 'active'
      and (inactivity_warned_at at time zone 'UTC')::date + 30 <= (now() at time zone 'UTC')::date
    order by inactivity_warned_at
    limit p_limit
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('profile-dsr:' || r.user_id, 0));
    continue when not exists (
      select 1 from profile.users u
      where u.user_id = r.user_id and u.status = 'active' and u.inactivity_warned_at is not null
        and (u.inactivity_warned_at at time zone 'UTC')::date + 30 <= (now() at time zone 'UTC')::date
        and not profile.active_since(u.user_id, u.inactivity_warned_at)
        and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS')));
    v_request := profile.new_ulid();
    v_at := date_trunc('second', now() + interval '7 days');
    -- requested_by 'admin' is the only non-student value the tracker allows; the event says so too (events.md §4).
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

  -- Step 1: inactive for 24 months, not yet warned, no erasure open, not suspended (a suspended student cannot sign in
  -- to cancel; what to do with them is open).
  for r in
    select user_id, tenant_id from profile.users
    where inactivity_warned_at is null and status = 'active' and last_active_at < now() - interval '24 months'
    order by last_active_at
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
    -- The day the erasure can start is the UTC day 30 days on; the daily run is at 03:10, so the student is told the start of that day.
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

-- After erasure-execute (:05), so the grace of a new tracker is not touched in the same run.
select cron.schedule('profile-inactivity', '10 3 * * *', 'select profile.inactivity_sweep()');
