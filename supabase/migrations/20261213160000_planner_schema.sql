-- Planner module schema (README §5.7, api.md §4.7). Retention (README §11.5): planner data lives for the account's
-- lifetime, completed items 12 months; erasure deletes a user's rows, and the nightly purge is the backstop for
-- tombstoned users. Queues planner_events and planner_events_dlq already exist (platform events migration).
select platform.enable_events('planner');

create or replace function planner.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Item titles are user-authored free text: never in logs, and only the 120-char cut goes into planner.reminder.due.
create table planner.items (
  item_id text primary key check (item_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  type text not null check (type in ('task', 'deadline', 'examDate', 'studySession')),
  title text not null check (char_length(title) between 1 and 200),
  due_at timestamptz not null,
  course_id text check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (item_id, user_id)
);
create index items_user_due on planner.items (user_id, due_at);
create index items_completed on planner.items (completed_at) where completed_at is not null;

-- due_at is computed by the module in the student's timezone; the planner-reminders job fires rows with fired_at null.
create table planner.reminders (
  reminder_id text primary key check (reminder_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  item_id text not null,
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  offset_min integer not null check (offset_min >= 0),
  channels text[] not null check (cardinality(channels) >= 1 and channels <@ array['email', 'inapp']),
  due_at timestamptz not null,
  fired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (item_id, user_id) references planner.items (item_id, user_id) on delete cascade
);
create index reminders_due on planner.reminders (due_at) where fired_at is null;
create index reminders_item on planner.reminders (item_id);

-- One row per active day (the student's local date), from lesson.completed and exercise.attempted.
create table planner.habit_days (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  day date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table planner.streaks (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  current_days integer not null default 0 check (current_days >= 0),
  longest_days integer not null default 0 check (longest_days >= current_days),
  last_active_day date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The feed token is a 256-bit bearer secret; only its SHA-256 is stored. One live token per student.
create table planner.ical_tokens (
  token_id text primary key check (token_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  token_sha256 bytea not null unique check (length(token_sha256) = 32),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ical_tokens_live on planner.ical_tokens (user_id) where revoked_at is null;

do $$
declare
  t text;
begin
  foreach t in array array['items', 'reminders', 'habit_days', 'streaks', 'ical_tokens'] loop
    execute format('alter table planner.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on planner.%1$I for each row execute function planner.set_updated_at()', t);
    -- Consumers, jobs and the ical route (no student session) run as the system actor.
    execute format($p$create policy %1$s_system on planner.%1$I for all to qm_planner
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
    execute format($p$create policy %1$s_own_read on planner.%1$I for select to qm_planner
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  -- A student manages their own items, reminders and feed token. Habit days and streaks come from events only.
  foreach t in array array['items', 'reminders', 'ical_tokens'] loop
    execute format($p$create policy %1$s_own_insert on planner.%1$I for insert to qm_planner
      with check (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
    execute format($p$create policy %1$s_own_update on planner.%1$I for update to qm_planner
      using (user_id = (auth.jwt() ->> 'qm:uid')) with check (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  foreach t in array array['items', 'reminders'] loop
    execute format($p$create policy %1$s_own_delete on planner.%1$I for delete to qm_planner
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

create or replace function planner.purge_retention()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
  total integer := 0;
begin
  -- Reminders cascade from items.
  delete from planner.items where completed_at < now() - interval '12 months';
  get diagnostics n = row_count;
  total := total + n;
  delete from planner.ical_tokens where revoked_at < now() - interval '30 days';
  get diagnostics n = row_count;
  total := total + n;
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from planner.items i using planner.tombstones t where i.user_id = t.user_id;
  get diagnostics n = row_count;
  total := total + n;
  delete from planner.habit_days h using planner.tombstones t where h.user_id = t.user_id;
  get diagnostics n = row_count;
  total := total + n;
  delete from planner.streaks s using planner.tombstones t where s.user_id = t.user_id;
  get diagnostics n = row_count;
  total := total + n;
  delete from planner.ical_tokens k using planner.tombstones t where k.user_id = t.user_id;
  get diagnostics n = row_count;
  return total + n;
end
$$;
revoke all on function planner.purge_retention() from public, anon, authenticated, service_role, qm_planner;

select cron.schedule('planner-retention', '30 4 * * *', 'select planner.purge_retention()');
