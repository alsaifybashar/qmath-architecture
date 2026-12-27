-- Weekly study islands (ADR-0059, README §5.9). Expand step: the city tables stay until the switch is released.
-- Retention (README §11.5): the account's lifetime; erasure deletes a user's rows and the nightly purge is the backstop.

-- The student's daily goal; an island copies it when it is created.
create table gamification.goals (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  daily_xp integer not null check (daily_xp in (20, 40, 70)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One island per student and week, Monday to Sunday in Europe/Stockholm. Created with the first XP of the week.
create table gamification.islands (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  week_start date not null check (extract(isodow from week_start) = 1),
  tenant_id text not null default 'b2c',
  biome text not null check (biome in ('tropical', 'winter', 'volcano', 'crystal', 'mountain', 'autumn')),
  xp integer not null default 0 check (xp >= 0),
  xp_per_level integer not null check (xp_per_level > 0),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, week_start)
);

-- When a student studied. `minutes` and `earned_on` are set when the session is settled.
create table gamification.focus_sessions (
  session_id text primary key check (session_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  topic_id text check (topic_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  started_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > started_at and ends_at <= started_at + interval '90 minutes'),
  ended_at timestamptz check (ended_at >= started_at and ended_at <= ends_at),
  minutes integer check (minutes between 0 and 90),
  earned_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((ended_at is null) = (minutes is null) and (ended_at is null) = (earned_on is null))
);
create unique index focus_sessions_open on gamification.focus_sessions (user_id) where ended_at is null;
create index focus_sessions_user_day on gamification.focus_sessions (user_id, earned_on);

-- The day and the topics of each award. Until the new code runs, the old code inserts rows without a day: the default is today.
alter table gamification.ledger
  add column earned_on date not null default ((now() at time zone 'Europe/Stockholm')::date),
  add column topic_ids text[] not null default '{}';
update gamification.ledger set earned_on = (created_at at time zone 'Europe/Stockholm')::date;
create index ledger_user_day on gamification.ledger (user_id, earned_on);

-- As for the other tables: only the module (system actor) writes, students read their own rows.
do $$
declare
  t text;
begin
  foreach t in array array['goals', 'islands', 'focus_sessions'] loop
    execute format('alter table gamification.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on gamification.%1$I for each row execute function gamification.set_updated_at()', t);
    execute format($p$create policy %1$s_system on gamification.%1$I for all to qm_gamification
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
    execute format($p$create policy %1$s_own_read on gamification.%1$I for select to qm_gamification
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

create or replace function gamification.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from gamification.cities c using gamification.tombstones t where c.user_id = t.user_id;
  delete from gamification.achievements a using gamification.tombstones t where a.user_id = t.user_id;
  delete from gamification.ledger l using gamification.tombstones t where l.user_id = t.user_id;
  delete from gamification.islands i using gamification.tombstones t where i.user_id = t.user_id;
  delete from gamification.focus_sessions f using gamification.tombstones t where f.user_id = t.user_id;
  delete from gamification.goals g using gamification.tombstones t where g.user_id = t.user_id;
end
$$;

-- A topic that becomes strong gives XP (events.md §3).
insert into platform.subscriptions (detail_type, queue) values ('profile.mastery.updated', 'gamification_events')
on conflict do nothing;
