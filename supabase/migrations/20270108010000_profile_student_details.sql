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

-- The details of a new account wait in its Auth user until the first sign-in. Without one, no profile, erasure or
-- inactivity rule ever reaches them, so the nightly profile-retention job deletes the account 30 days after its last link.
create or replace function profile.purge_retention()
returns void
language sql
security definer
set search_path = pg_catalog
as $$
  delete from profile.dsr where status in ('EXPIRED', 'FAILED', 'COMPLETED', 'CANCELLED')
    and updated_at < now() - interval '100 days';
  delete from profile.erased where erased_at < now() - interval '100 days';
  with gone as (
    delete from auth.users u
    where u.email_confirmed_at is null and u.phone_confirmed_at is null and u.last_sign_in_at is null and u.invited_at is null
      and greatest(u.created_at, u.confirmation_sent_at) < now() - interval '30 days'
      and not exists (select 1 from profile.identity_map m where m.auth_user_id = u.id)
    returning u.id::text)
  delete from auth.audit_log_entries a using gone
    where gone.id in (a.payload ->> 'actor_id', a.payload -> 'traits' ->> 'user_id');
$$;
