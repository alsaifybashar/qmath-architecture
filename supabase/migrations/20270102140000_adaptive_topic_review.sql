-- Review today (FR-ADP-02, FR-ADP-03): days from the last practice (source_event_at) until the topic comes back, set by the
-- engine on every practice (engine/review.ts). A topic practised before this column existed comes back once, at 1 day.
alter table adaptive.mastery
  add column review_days smallint not null default 1 check (review_days between 1 and 60);
