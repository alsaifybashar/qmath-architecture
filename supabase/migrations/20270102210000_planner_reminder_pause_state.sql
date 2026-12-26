-- One row per student with the state of the newest erasure event (events.md §6.1), whatever order the queue gives them
-- in: `cancelled` says whether it was a cancellation, `event_at` when it happened. The defaults keep the running
-- version working: it inserts only open pauses and deletes a cancelled one.
alter table planner.reminder_pauses
  add column cancelled boolean not null default false,
  add column event_at timestamptz not null default now();
-- For existing rows the time they were written is the closest known time.
update planner.reminder_pauses set event_at = updated_at;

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
  -- A cancelled pause outlives every outbox row (30 days) that could still bring its request back.
  delete from planner.reminder_pauses where cancelled and updated_at < now() - interval '35 days';
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from planner.items i using planner.tombstones t where i.user_id = t.user_id;
  delete from planner.habit_days h using planner.tombstones t where h.user_id = t.user_id;
  delete from planner.streaks s using planner.tombstones t where s.user_id = t.user_id;
  delete from planner.ical_tokens k using planner.tombstones t where k.user_id = t.user_id;
  delete from planner.reminder_pauses p using planner.tombstones t where p.user_id = t.user_id;
end
$$;
revoke all on function planner.purge_retention() from public, anon, authenticated, service_role, qm_planner;
