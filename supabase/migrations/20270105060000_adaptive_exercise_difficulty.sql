-- Practice follows the student's level (LRN-60). Expand only: both columns are nullable or defaulted, so the running app keeps working.
-- `difficulty` is the level of an exercise from content.published (easy|medium|hard); null counts as medium until a later publish fills it.
-- `misses` is the run of wrong first exercise attempts on a topic: it grows by one on a wrong one and returns to 0 on a right one. A
-- repeat attempt, an exam and an event older than the stored one leave it unchanged.
-- Purpose, RLS, erasure and retention are those of the tables: topic_items holds no user data, mastery lives as long as the account.
alter table adaptive.topic_items
  add column difficulty text check (difficulty in ('easy', 'medium', 'hard'));
alter table adaptive.mastery
  add column misses integer not null default 0 check (misses >= 0);
