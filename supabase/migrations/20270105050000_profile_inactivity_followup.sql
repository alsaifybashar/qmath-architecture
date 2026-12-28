-- PRF-03c: the inactivity sweep (PRF-03b) for paid plans and for one failing account.
-- (a) An account on a paid plan, by the profile copy of the plan (tier, projected from subscription.changed), is neither warned
--     nor erased: the erasure would cancel the plan. A warning it already has is dropped, so the 30 days start again after the plan ends.
-- (b) Each account runs in its own sub-transaction. One that fails is counted and logged by SQLSTATE only, and the rest go on.
-- (e) The warning takes the same locks in the same order as the erasure: advisory lock, Auth row, profile row.
-- A function cannot change its result columns without DROP, so the new one has a new name and the old name stays as a thin wrapper.
create function profile.inactivity_run(p_limit integer default 500)
returns table (warned integer, erasures integer, failures integer)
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
  failures := 0;

  -- Step 1 (events.md §6.1): activity cancels a warning. So does a suspension in force at this run, so reinstatement starts the
  -- 30 days again, and so does an open erasure: if that one is cancelled later, the old warning must not erase the account.
  -- A paid plan does too.
  begin
    update profile.users u set inactivity_warned_at = null
    where inactivity_warned_at is not null and (status <> 'active' or tier <> 'free' or profile.active_since(user_id, inactivity_warned_at)
      or exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS')));
  exception when others then
    failures := failures + 1;
    raise warning 'profile-inactivity: step 1 failed, SQLSTATE %', sqlstate;
  end;

  -- Step 2: start the erasure. Counted by UTC date, so the daily run never starts a day late.
  for r in
    select u.user_id, u.tenant_id from profile.users u
    where u.inactivity_warned_at is not null and u.status = 'active' and u.tier = 'free'
      and (u.inactivity_warned_at at time zone 'UTC')::date + 30 <= (now() at time zone 'UTC')::date
      and not profile.active_since(u.user_id, u.inactivity_warned_at)
      and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS'))
    order by u.inactivity_warned_at
    limit p_limit
  loop
    begin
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
        where u.user_id = r.user_id and u.status = 'active' and u.tier = 'free' and u.inactivity_warned_at is not null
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
          'eventId', v_event, 'schemaVersion', 2, 'occurredAt', to_char(now() at time zone 'UTC', utc),
          'correlationId', v_request, 'producer', 'profile', 'tenantId', r.tenant_id),
        'data', jsonb_build_object(
          'userId', r.user_id, 'erasureRequestId', v_request, 'requestedBy', 'admin',
          'executeAt', to_char(v_at at time zone 'UTC', utc))));
      update profile.users set inactivity_warned_at = null where user_id = r.user_id;
      -- Last, so a failure above rolls the account back and never counts it.
      erasures := erasures + 1;
    exception when others then
      failures := failures + 1;
      raise warning 'profile-inactivity: erasure of one account failed, SQLSTATE %', sqlstate;
    end;
  end loop;

  -- Step 3: warn. The filters sit in the candidate query, so rows that cannot be warned never fill the limit.
  for r in
    select u.user_id, u.tenant_id from profile.users u
    where u.inactivity_warned_at is null and u.status = 'active' and u.tier = 'free' and u.last_active_at < now() - interval '24 months'
      and not profile.active_since(u.user_id, now() - interval '24 months')
      and not exists (select 1 from profile.dsr d where d.user_id = u.user_id and d.kind = 'erasure' and d.status in ('GRACE', 'IN_PROGRESS'))
    order by u.last_active_at
    limit p_limit
  loop
    begin
      -- The same locks in the same order as step 2.
      continue when not pg_try_advisory_xact_lock(hashtextextended('profile-dsr:' || r.user_id, 0));
      perform 1 from auth.users a join profile.identity_map m on m.auth_user_id = a.id where m.user_id = r.user_id for no key update of a skip locked;
      continue when not found and exists (select 1 from auth.users a join profile.identity_map m on m.auth_user_id = a.id where m.user_id = r.user_id);
      perform 1 from profile.users where user_id = r.user_id for no key update skip locked;
      continue when not found;
      continue when not exists (
        select 1 from profile.users u
        where u.user_id = r.user_id and u.status = 'active' and u.tier = 'free' and u.inactivity_warned_at is null
          and u.last_active_at < now() - interval '24 months'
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
          'eventId', v_event, 'schemaVersion', 2, 'occurredAt', to_char(now() at time zone 'UTC', utc),
          'correlationId', v_event, 'producer', 'profile', 'tenantId', r.tenant_id),
        'data', jsonb_build_object(
          'userId', r.user_id,
          'erasureStartsAt', to_char(date_trunc('day', now() at time zone 'UTC') + interval '30 days', utc))));
      warned := warned + 1;
    exception when others then
      failures := failures + 1;
      raise warning 'profile-inactivity: warning of one account failed, SQLSTATE %', sqlstate;
    end;
  end loop;
  return next;
end
$$;
revoke all on function profile.inactivity_run(integer) from public, anon, authenticated, service_role, qm_profile;

-- The job and the tests keep their name; the failure count is for the caller that can alert on it.
create or replace function profile.inactivity_sweep(p_limit integer default 500)
returns table (warned integer, erasures integer)
language sql
security definer
set search_path = pg_catalog
as $$
  select r.warned, r.erasures from profile.inactivity_run(p_limit) r
$$;
revoke all on function profile.inactivity_sweep(integer) from public, anon, authenticated, service_role, qm_profile;

-- The last run's counts, for the app: the profile role may read them but cannot run the sweep. No personal data.
create table profile.inactivity_runs (
  singleton boolean primary key default true check (singleton),
  ran_at timestamptz not null,
  warned integer not null,
  erasures integer not null,
  failures integer not null
);
alter table profile.inactivity_runs enable row level security;
create policy inactivity_runs_system on profile.inactivity_runs for select to qm_profile
  using (current_setting('qm.actor', true) = 'system');
-- The default privileges give the module role every right on a new table.
revoke insert, update, delete on profile.inactivity_runs from qm_profile;
grant select on profile.inactivity_runs to qm_profile;

-- What the cron job runs: the sweep, then the counts. Returns the number of failed accounts. Only a failing account is caught inside the
-- sweep; a failure of a candidate query or of the upsert below fails the statement loudly (cron.job_run_details shows it).
create function profile.inactivity_job()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  r record;
begin
  select * into r from profile.inactivity_run();
  insert into profile.inactivity_runs (ran_at, warned, erasures, failures) values (now(), r.warned, r.erasures, r.failures)
  on conflict (singleton) do update set ran_at = excluded.ran_at, warned = excluded.warned, erasures = excluded.erasures, failures = excluded.failures;
  return r.failures;
end
$$;
revoke all on function profile.inactivity_job() from public, anon, authenticated, service_role, qm_profile;

-- The app is called only when an account failed. platform.call_job returns NULL when the Vault secrets are unset (dev, after a restore),
-- so no alert fires there; the job route reads the counts and raises the profile alert.
select cron.schedule('profile-inactivity', '10 3 * * *',
  $$select platform.call_job('profile-inactivity') where profile.inactivity_job() > 0$$);
