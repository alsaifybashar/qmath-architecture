-- Practice sets repeat what went wrong (ADR-0055): when the student last answered the exercise wrong (less than half of
-- the points) and last right. Null: no such answer, or only answers from before these columns. Purpose, RLS, erasure and
-- retention are the table's: the account's lifetime.
alter table adaptive.attempted_exercises
  add column last_wrong_at timestamptz,
  add column last_right_at timestamptz;
