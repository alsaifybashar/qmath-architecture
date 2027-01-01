-- Who is studying a course now (ADR-0070, README §5.9). Retention (README §11.5): presence 1 hour, the choice the account's lifetime.

-- One row per student, overwritten by each report, so there is no history. The IP address is never stored.
create table gamification.presence (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  course_id text not null check (course_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  -- Only while the student shares it.
  campus text check (campus ~ '^[a-z]{2,16}$'),
  seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index presence_course_seen on gamification.presence (course_id, seen_at);

-- The student's consent to being counted at their university. Withdrawn: `withdrawn_at` is set.
create table gamification.campus_sharing (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  policy_version text not null,
  granted_at timestamptz not null,
  withdrawn_at timestamptz check (withdrawn_at >= granted_at),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- As for the other tables: only the module (system actor) writes, students read their own rows.
do $$
declare
  t text;
begin
  foreach t in array array['presence', 'campus_sharing'] loop
    execute format('alter table gamification.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on gamification.%1$I for each row execute function gamification.set_updated_at()', t);
    execute format($p$create policy %1$s_system on gamification.%1$I for all to qm_gamification
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
    execute format($p$create policy %1$s_own_read on gamification.%1$I for select to qm_gamification
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

-- Hourly, so a row lives at most two hours.
select cron.schedule('gamification-presence-purge', '20 * * * *', $$delete from gamification.presence where seen_at < now() - interval '1 hour'$$);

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
  delete from gamification.presence p using gamification.tombstones t where p.user_id = t.user_id;
  delete from gamification.campus_sharing s using gamification.tombstones t where s.user_id = t.user_id;
end
$$;
