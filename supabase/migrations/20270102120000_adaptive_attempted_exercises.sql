-- Targeted practice (ADR-0055): which exercises a student has attempted, so practice sets and "study next" offer new
-- ones first. Written from exercise.attempted. Retention is the learning profile's: the account's lifetime.
create table adaptive.attempted_exercises (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  exercise_id text not null check (exercise_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, exercise_id)
);
alter table adaptive.attempted_exercises enable row level security;
create trigger attempted_exercises_updated_at before update on adaptive.attempted_exercises
  for each row execute function adaptive.set_updated_at();
create policy attempted_exercises_system on adaptive.attempted_exercises for all to qm_adaptive
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy attempted_exercises_own_read on adaptive.attempted_exercises for select to qm_adaptive
  using (user_id = (auth.jwt() ->> 'qm:uid'));

-- The topic a WEAK_TOPIC or REVIEW_DUE recommendation is about; null for a lesson and for rows ranked before this.
alter table adaptive.recommendations
  add column topic_id text check (topic_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$');

create or replace function adaptive.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from adaptive.mastery x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.exam_summaries x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.habits x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.recommendations x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.dashboard_summary x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.tier_projection x using adaptive.tombstones t where x.user_id = t.user_id;
  delete from adaptive.attempted_exercises x using adaptive.tombstones t where x.user_id = t.user_id;
end
$$;
