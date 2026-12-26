-- Review today (FR-ADP-02, FR-ADP-03): the dates a student practised each topic, from which engine/review.ts derives when
-- the topic comes back. One row per date, so the order in which events arrive does not matter. Apart from adaptive.mastery,
-- because a repeat counts for the review and must not add a mastery value. Reading a lesson is no practice. Retention is
-- the learning profile's: the account's lifetime.
create table adaptive.practice_days (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  topic_id text not null check (topic_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  day date not null,
  tenant_id text not null default 'b2c',
  class_id text,
  failed boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic_id, day)
);
alter table adaptive.practice_days enable row level security;
create trigger practice_days_updated_at before update on adaptive.practice_days
  for each row execute function adaptive.set_updated_at();
create policy practice_days_system on adaptive.practice_days for all to qm_adaptive
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy practice_days_own_read on adaptive.practice_days for select to qm_adaptive
  using (user_id = (auth.jwt() ->> 'qm:uid'));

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
  delete from adaptive.practice_days x using adaptive.tombstones t where x.user_id = t.user_id;
end
$$;
