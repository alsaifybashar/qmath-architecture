-- The erasure events of a student arrive in any order (events.md §6.1). A cancellation is kept here, so that its own
-- request, or an older one, cannot pause the student when it arrives later. It is not a flag on planner.reminder_pauses,
-- because the version before this one reads every row there as an open pause (an app rollback leaves the migration).
create table planner.erasure_cancellations (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  erasure_request_id text not null check (char_length(erasure_request_id) between 1 and 128),
  event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, erasure_request_id)
);
alter table planner.erasure_cancellations enable row level security;
create trigger erasure_cancellations_updated_at before update on planner.erasure_cancellations
  for each row execute function planner.set_updated_at();
-- Written and read only by the event consumer: system actor only, no student access.
create policy erasure_cancellations_system on planner.erasure_cancellations for all to qm_planner
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

-- When the request happened. Null: written by the version before, which does not know it.
alter table planner.reminder_pauses add column event_at timestamptz;

create or replace function planner.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  -- Reminders cascade from items.
  delete from planner.items where completed_at < now() - interval '12 months';
  delete from planner.ical_tokens where revoked_at < now() - interval '30 days';
  -- The version before pauses for a request that is already cancelled. This must run before the cancellations go.
  delete from planner.reminder_pauses p using planner.erasure_cancellations c
    where p.user_id = c.user_id and p.erasure_request_id = c.erasure_request_id;
  -- A cancellation outlives every outbox row (30 days) that could still bring its request back.
  delete from planner.erasure_cancellations where created_at < now() - interval '35 days';
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from planner.items i using planner.tombstones t where i.user_id = t.user_id;
  delete from planner.habit_days h using planner.tombstones t where h.user_id = t.user_id;
  delete from planner.streaks s using planner.tombstones t where s.user_id = t.user_id;
  delete from planner.ical_tokens k using planner.tombstones t where k.user_id = t.user_id;
  delete from planner.reminder_pauses p using planner.tombstones t where p.user_id = t.user_id;
  delete from planner.erasure_cancellations c using planner.tombstones t where c.user_id = t.user_id;
end
$$;
revoke all on function planner.purge_retention() from public, anon, authenticated, service_role, qm_planner;
