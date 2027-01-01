-- What a student tells us when they create an account. Null for accounts from before it, until they next sign in.
-- RLS and the grants of profile.users cover new columns; erasure deletes the row.
alter table profile.users
  add column first_name text check (char_length(first_name) between 1 and 80),
  add column last_name text check (char_length(last_name) between 1 and 80),
  add column date_of_birth date check (date_of_birth >= '1900-01-01'),
  add column university text check (char_length(university) between 1 and 120),
  -- 6 is "year 6 or later".
  add column study_year smallint check (study_year between 1 and 6),
  add column program text check (char_length(program) between 1 and 120);
