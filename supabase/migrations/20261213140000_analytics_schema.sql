-- Analytics module schema (README §5.5, §11.3, ADR-0013). Analytics stores pseudonymous IDs only: qmathUserId appears
-- solely in the pseudonym mapping and in the module's consent copy.
-- Retention (README §11.5): raw events and device signals 30 days, curated tables 24 months, anonymous aggregates
-- (k >= 10) indefinitely. Erasure deletes curated rows by pseudo_id, then the mapping; the nightly purge is the
-- backstop for tombstoned users. Queues analytics_events and analytics_events_dlq already exist (platform events).
select platform.enable_events('analytics');

create or replace function analytics.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- qmathUserId -> pseudo_id (§11.3). A random UUIDv4, so neither ID can be derived from the other. pseudo_id has no
-- index, not even a unique one: nothing can look a user up by pseudonym. Deleting the row unlinks every curated row.
create table analytics.pseudonyms (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  pseudo_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

-- The module's copy of the consent ledger, from user.consent.changed. The ingest route reads it (cached 60 s).
create table analytics.consent (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  analytics boolean not null,
  device_signals boolean not null,
  policy_version text not null check (char_length(policy_version) between 1 and 64),
  source_event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Beacon batches (api.md §4.5) and pseudonymised learning events from the analytics_events queue. Partitioned by
-- month on the server-set created_at, so a client timestamp cannot pick the partition.
create table analytics.events_raw (
  event_id text not null check (event_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  pseudo_id uuid not null,
  tenant_id text not null default 'b2c',
  category text not null check (category in ('essential', 'analytics', 'deviceSignals', 'learning')),
  name text not null check (name ~ '^[A-Za-z0-9._-]{1,100}$'),
  session_id text check (char_length(session_id) <= 64),
  course_id text check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  lesson_id text check (lesson_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  props jsonb not null default '{}'::jsonb check (pg_column_size(props) <= 8192),
  device jsonb check (pg_column_size(device) <= 4096),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (event_id, created_at)
) partition by range (created_at);
create index events_raw_pseudo on analytics.events_raw (pseudo_id);

-- Curated tables (24 months), built by the nightly analytics-daily-aggregate job.
create table analytics.daily_activity (
  pseudo_id uuid not null,
  day date not null,
  tenant_id text not null default 'b2c',
  lessons_completed integer not null default 0 check (lessons_completed >= 0),
  exercises_attempted integer not null default 0 check (exercises_attempted >= 0),
  exams_graded integer not null default 0 check (exams_graded >= 0),
  tutor_questions integer not null default 0 check (tutor_questions >= 0),
  active_seconds integer not null default 0 check (active_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pseudo_id, day)
);

create table analytics.ux_funnel (
  pseudo_id uuid not null,
  day date not null,
  funnel text not null check (funnel ~ '^[a-z0-9._-]{1,64}$'),
  step text not null check (step ~ '^[a-z0-9._-]{1,64}$'),
  tenant_id text not null default 'b2c',
  reached integer not null default 0 check (reached >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pseudo_id, day, funnel, step)
);

create table analytics.tutor_topics (
  pseudo_id uuid not null,
  day date not null,
  topic_id text not null check (topic_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  questions integer not null default 0 check (questions >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pseudo_id, day, topic_id)
);

-- Anonymous aggregates, kept indefinitely: only cells with at least 10 distinct learners (k-anonymity).
create table analytics.daily_aggregates (
  day date not null,
  metric text not null check (metric ~ '^[a-z0-9._-]{1,64}$'),
  dimension text not null default '' check (char_length(dimension) <= 128),
  tenant_id text not null default 'b2c',
  value numeric not null,
  subjects integer not null check (subjects >= 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (day, metric, dimension)
);

-- Every table is written and read by the module's system actor only (ingest, consumer, jobs). A student transaction
-- reads nothing but its own consent copy.
do $$
declare
  t text;
begin
  foreach t in array array['pseudonyms', 'consent', 'events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics',
                           'daily_aggregates'] loop
    execute format('alter table analytics.%I enable row level security', t);
    if t not in ('pseudonyms', 'events_raw') then
      execute format('create trigger %1$s_updated_at before update on analytics.%1$I for each row execute function analytics.set_updated_at()', t);
    end if;
    execute format($p$create policy %1$s_system on analytics.%1$I for all to qm_analytics
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
end
$$;
create policy consent_own_read on analytics.consent for select to qm_analytics
  using (user_id = (auth.jwt() ->> 'qm:uid'));

-- A pseudonym never changes, and raw events are append-only.
revoke update on analytics.pseudonyms, analytics.events_raw from qm_analytics;

-- Creates this month's partition and the next p_ahead months'. Bounds are UTC month starts. Idempotent.
create or replace function analytics.create_partitions(p_ahead integer default 2)
returns void
language plpgsql
set search_path = pg_catalog
as $$
declare
  m timestamp;
begin
  for i in 0..p_ahead loop
    m := date_trunc('month', now() at time zone 'UTC') + make_interval(months => i);
    execute format('create table if not exists analytics.%I partition of analytics.events_raw for values from (%L) to (%L)',
      'events_raw_' || to_char(m, 'YYYYMM'), m at time zone 'UTC', (m + interval '1 month') at time zone 'UTC');
  end loop;
end
$$;

-- shortcut: expired months stay behind as empty partitions (12 a year); removing them needs a destructive-migration.
create or replace function analytics.purge_retention()
returns void
language plpgsql
set search_path = pg_catalog
as $$
begin
  delete from analytics.events_raw where created_at < now() - interval '30 days';
  delete from analytics.daily_activity where day < current_date - interval '24 months';
  delete from analytics.ux_funnel where day < current_date - interval '24 months';
  delete from analytics.tutor_topics where day < current_date - interval '24 months';
  -- Backstop for erasure (README §11.4): a tombstoned user's rows by pseudo_id, then the mapping and consent copy.
  delete from analytics.events_raw e using analytics.pseudonyms p, analytics.tombstones t
    where e.pseudo_id = p.pseudo_id and p.user_id = t.user_id;
  delete from analytics.daily_activity d using analytics.pseudonyms p, analytics.tombstones t
    where d.pseudo_id = p.pseudo_id and p.user_id = t.user_id;
  delete from analytics.ux_funnel f using analytics.pseudonyms p, analytics.tombstones t
    where f.pseudo_id = p.pseudo_id and p.user_id = t.user_id;
  delete from analytics.tutor_topics x using analytics.pseudonyms p, analytics.tombstones t
    where x.pseudo_id = p.pseudo_id and p.user_id = t.user_id;
  delete from analytics.pseudonyms p using analytics.tombstones t where p.user_id = t.user_id;
  delete from analytics.consent c using analytics.tombstones t where c.user_id = t.user_id;
end
$$;
revoke all on function analytics.create_partitions(integer), analytics.purge_retention()
  from public, anon, authenticated, service_role, qm_analytics;

select analytics.create_partitions();
select cron.schedule('analytics-partitions', '5 0 * * *', 'select analytics.create_partitions()');
select cron.schedule('analytics-retention', '45 3 * * *', 'select analytics.purge_retention()');
