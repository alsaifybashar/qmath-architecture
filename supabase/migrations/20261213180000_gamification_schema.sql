-- Gamification module schema (README §5.9, api.md §4.9). Retention (README §11.5): the city lives for the account's
-- lifetime; erasure deletes a user's rows, and the nightly purge is the backstop for tombstoned users.
-- Queues gamification_events and gamification_events_dlq already exist (platform events migration).
select platform.enable_events('gamification');

create or replace function gamification.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- `version` is bumped by the module on every change, so concurrent event handlers and placements cannot overwrite
-- each other (compare-and-set on version).
create table gamification.cities (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  level integer not null default 1 check (level >= 1),
  population integer not null default 0 check (population >= 0),
  build_points integer not null default 0 check (build_points >= 0),
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table gamification.placements (
  placement_id text primary key check (placement_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null references gamification.cities (user_id) on delete cascade,
  tenant_id text not null default 'b2c',
  building_type text not null check (building_type ~ '^[a-z0-9_-]{1,64}$'),
  x integer not null check (x >= 0),
  y integer not null check (y >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, x, y)
);

-- A student's progress per achievement; the definitions (titles, targets) live in the module's code.
create table gamification.achievements (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  achievement_id text not null check (achievement_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  progress integer not null default 0 check (progress >= 0),
  unlocked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

-- One row per source event, so a redelivered event never awards points twice.
create table gamification.ledger (
  entry_id text primary key check (entry_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  source_event_id text not null unique,
  source text not null check (source ~ '^[a-z]+(\.[a-z-]+)+$'),
  points integer not null check (points >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ledger_user on gamification.ledger (user_id, source);

-- Every write goes through the module as the system actor (consumers, and the placement route after it has checked
-- points and the grid): a student transaction could otherwise grant itself points. Students read their own rows.
do $$
declare
  t text;
begin
  foreach t in array array['cities', 'placements', 'achievements', 'ledger'] loop
    execute format('alter table gamification.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on gamification.%1$I for each row execute function gamification.set_updated_at()', t);
    execute format($p$create policy %1$s_system on gamification.%1$I for all to qm_gamification
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
    execute format($p$create policy %1$s_own_read on gamification.%1$I for select to qm_gamification
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

-- Points are history: an award is never edited.
revoke update on gamification.ledger from qm_gamification;

-- Backstop for erasure (events.md §6): anything left for a tombstoned user. Placements cascade from cities.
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
end
$$;
revoke all on function gamification.purge_retention() from public, anon, authenticated, service_role, qm_gamification;

select cron.schedule('gamification-retention', '0 5 * * *', 'select gamification.purge_retention()');
