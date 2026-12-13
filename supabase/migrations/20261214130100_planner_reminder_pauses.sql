-- Reminder pauses (events.md §6.1): user.deletion.requested pauses a student's reminders and digests for the erasure
-- grace period; user.deletion.cancelled removes the row. The planner jobs skip paused students, and their unfired
-- reminders fire afterwards if still due. Erasure deletes the row; the nightly purge is the backstop.
create table planner.reminder_pauses (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  erasure_request_id text not null check (char_length(erasure_request_id) between 1 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table planner.reminder_pauses enable row level security;
create trigger reminder_pauses_updated_at before update on planner.reminder_pauses
  for each row execute function planner.set_updated_at();
-- Written only by the event consumer and read only by the jobs: system actor only, no student access.
create policy reminder_pauses_system on planner.reminder_pauses for all to qm_planner
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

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
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from planner.items i using planner.tombstones t where i.user_id = t.user_id;
  delete from planner.habit_days h using planner.tombstones t where h.user_id = t.user_id;
  delete from planner.streaks s using planner.tombstones t where s.user_id = t.user_id;
  delete from planner.ical_tokens k using planner.tombstones t where k.user_id = t.user_id;
  delete from planner.reminder_pauses p using planner.tombstones t where p.user_id = t.user_id;
end
$$;
revoke all on function planner.purge_retention() from public, anon, authenticated, service_role, qm_planner;
