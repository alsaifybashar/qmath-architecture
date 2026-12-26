-- Review today (FR-ADP-02, FR-ADP-03): when each practised topic comes back, set by the engine on every practice
-- (engine/review.ts). Apart from adaptive.mastery, because a repeat moves the review and must not add a mastery value.
-- Retention is the learning profile's: the account's lifetime.
create table adaptive.topic_reviews (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  topic_id text not null check (topic_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  review_days smallint not null default 1 check (review_days between 1 and 60),
  -- The newest practice, right or wrong; reading a lesson is none. Null only inside the transaction of the first one.
  last_practice_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic_id)
);
alter table adaptive.topic_reviews enable row level security;
create trigger topic_reviews_updated_at before update on adaptive.topic_reviews
  for each row execute function adaptive.set_updated_at();
create policy topic_reviews_system on adaptive.topic_reviews for all to qm_adaptive
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy topic_reviews_own_read on adaptive.topic_reviews for select to qm_adaptive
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
  delete from adaptive.topic_reviews x using adaptive.tombstones t where x.user_id = t.user_id;
end
$$;
