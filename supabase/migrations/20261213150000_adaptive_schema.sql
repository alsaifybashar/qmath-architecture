-- Adaptive module schema (README §5.6, api.md §4.6). Retention (README §11.5): the learning profile lives for the
-- account's lifetime; erasure deletes a user's rows, and the nightly purge is the backstop for tombstoned users.
-- Queues adaptive_events and adaptive_events_dlq already exist (platform events migration). class_id is reserved for
-- future teacher views (C-01) and stays null at launch.
select platform.enable_events('adaptive');

create or replace function adaptive.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Per-topic knowledge tracing state. Attempts accumulate, so a late event still counts; source_event_at records the
-- newest event applied (the time guard for mastery itself, which profile.mastery.updated reports).
create table adaptive.mastery (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  topic_id text not null check (topic_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  course_id text not null check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  mastery numeric(5, 4) not null check (mastery between 0 and 1),
  attempts integer not null default 0 check (attempts >= 0),
  correct integer not null default 0 check (correct between 0 and attempts),
  source_event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic_id)
);
create index mastery_course on adaptive.mastery (user_id, course_id);

create table adaptive.exam_summaries (
  attempt_id text primary key check (attempt_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  course_id text not null check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  template_id text not null check (template_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  score numeric not null check (score >= 0),
  max_score numeric not null check (max_score > 0 and score <= max_score),
  passed boolean not null,
  final boolean not null,
  graded_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index exam_summaries_user on adaptive.exam_summaries (user_id, graded_at desc);

-- One row per active day, for activeDaysLast30 and avgSessionMin.
create table adaptive.habits (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  day date not null,
  tenant_id text not null default 'b2c',
  class_id text,
  sessions integer not null default 0 check (sessions >= 0),
  active_seconds integer not null default 0 check (active_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table adaptive.recommendations (
  recommendation_id text primary key check (recommendation_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  item_type text not null check (item_type ~ '^[a-z][a-zA-Z]{1,31}$'),
  item_id text not null check (item_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  reason_code text not null check (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  rank integer not null check (rank >= 0),
  dismissed_at timestamptz,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index recommendations_user on adaptive.recommendations (user_id, rank) where dismissed_at is null;

-- Dashboard read model, rebuilt nightly by reconciliation. streak_date guards study.streak.updated.
create table adaptive.dashboard_summary (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  class_id text,
  summary jsonb not null default '{}'::jsonb,
  current_streak integer not null default 0 check (current_streak >= 0),
  longest_streak integer not null default 0 check (longest_streak >= current_streak),
  streak_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The module's own copy of the tier for POST /practice-sets (api.md §2.1: qm:tier is never trusted).
create table adaptive.tier_projection (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  tier text not null check (tier in ('free', 'premium')),
  status text not null check (status in ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  source_event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Topic graph from content.published: which published items cover which topics, for practice sets. No user data.
create table adaptive.topic_items (
  item_id text primary key check (item_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  item_type text not null check (item_type in ('course', 'lesson', 'exercise', 'visualization', 'examQuestion', 'examTemplate')),
  course_id text not null check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  topic_ids text[] not null default '{}',
  version integer not null check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index topic_items_course on adaptive.topic_items (course_id, item_type);
create index topic_items_topics on adaptive.topic_items using gin (topic_ids);

do $$
declare
  t text;
begin
  foreach t in array array['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary',
                           'tier_projection', 'topic_items'] loop
    execute format('alter table adaptive.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on adaptive.%1$I for each row execute function adaptive.set_updated_at()', t);
    -- Consumers, the reconciliation job and practice-set building run as the system actor.
    execute format($p$create policy %1$s_system on adaptive.%1$I for all to qm_adaptive
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  -- A student reads their own learner model and dismisses their own recommendations. Everything else is the module's.
  foreach t in array array['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary'] loop
    execute format($p$create policy %1$s_own_read on adaptive.%1$I for select to qm_adaptive
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  create policy recommendations_own_update on adaptive.recommendations for update to qm_adaptive
    using (user_id = (auth.jwt() ->> 'qm:uid')) with check (user_id = (auth.jwt() ->> 'qm:uid'));
end
$$;

-- POST /recommendations/{id}/dismiss is the only student write: it may set dismissed_at and snoozed_until, nothing else.
create or replace function adaptive.guard_student_dismiss()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  changed text[];
begin
  if current_setting('qm.actor', true) = 'system' then
    return new;
  end if;
  select coalesce(array_agg(n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n where n.value is distinct from to_jsonb(old) -> n.key;
  if not changed <@ array['dismissed_at', 'snoozed_until', 'updated_at'] then
    raise exception 'adaptive: a student may only dismiss a recommendation' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger recommendations_student_dismiss before update on adaptive.recommendations
  for each row execute function adaptive.guard_student_dismiss();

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
end
$$;
revoke all on function adaptive.purge_retention() from public, anon, authenticated, service_role, qm_adaptive;

select cron.schedule('adaptive-retention', '15 5 * * *', 'select adaptive.purge_retention()');
