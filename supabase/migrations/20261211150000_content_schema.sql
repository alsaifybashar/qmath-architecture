-- Content / CMS schema (README §5.2, §4.3, §11.5; ADR-0012, ADR-0010, ADR-0043).
--
-- Expand-only: new tables, no existing object changes. Tables are owned by `postgres`; the RLS-by-default event
-- trigger enables RLS on creation and each table below also says so explicitly.
--
-- Access model. The app connects as `qm_content` and never as `authenticated` or `service_role`, which have no
-- access to module schemas. For a student request it sets `request.jwt.claims` from the verified token, so the
-- student policies on `progress` and `entitlements` match `qm:uid`. Event consumers, the publisher and erasure
-- have no student JWT; they run with `qm.actor = 'system'` (`set_config('qm.actor', 'system', true)`) and may
-- touch every row. Content tables hold no personal data and are open to the module role only.

select platform.enable_events('content');

create or replace function content.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create table content.courses (
  id text primary key check (id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  topic_ids text[] not null default '{}',
  archived_at timestamptz,
  created_by text not null check (created_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A CMS item is a lesson, exercise, visualization, exam question or exam template. `item_type` uses the
-- `content.published` spellings (events.md §4). `published_version` points at the live version, null when unpublished.
create table content.items (
  id text primary key check (id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  course_id text references content.courses (id),
  item_type text not null check (item_type in ('lesson', 'exercise', 'visualization', 'examQuestion', 'examTemplate')),
  position integer not null default 0 check (position >= 0),
  premium boolean not null default false,
  topic_ids text[] not null default '{}',
  published_version integer check (published_version > 0),
  unpublished_at timestamptz,
  created_by text not null check (created_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index items_course on content.items (course_id, item_type, position);

-- One row per item, version and locale: each locale moves draft -> review -> approved -> published on its own, and
-- the reviewer is never the author.
create table content.item_versions (
  item_id text not null references content.items (id),
  version integer not null check (version > 0),
  locale text not null check (locale in ('en', 'sv')),
  tenant_id text not null default 'b2c',
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'published', 'superseded')),
  body jsonb not null default '{}'::jsonb,
  content_hash text check (content_hash ~ '^[0-9a-f]{64}$'),
  context_pack_key text,
  author_id text not null check (author_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  reviewer_id text check (reviewer_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  reviewed_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (item_id, version, locale),
  check (reviewer_id is null or reviewer_id <> author_id),
  check (status not in ('approved', 'published', 'superseded') or reviewer_id is not null),
  check (status not in ('published', 'superseded') or (published_at is not null and content_hash is not null))
);

-- `expires_at` is the retention column: finished jobs are purged by `content-publish-jobs-purge`.
create table content.publish_jobs (
  id text primary key check (id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  item_id text not null references content.items (id),
  version integer not null check (version > 0),
  action text not null default 'publish' check (action in ('publish', 'unpublish')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  requested_by text not null check (requested_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  error_code text,
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz not null default now() + interval '90 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index publish_jobs_status on content.publish_jobs (status, created_at);
create index publish_jobs_expiry on content.publish_jobs (expires_at);

-- Lesson progress (api.md §4.2). `first_completed_at` is set once, so only the first completion emits
-- `lesson.completed`. Kept for the account lifetime and erased on `user.deleted`.
create table content.progress (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  lesson_id text not null references content.items (id),
  tenant_id text not null default 'b2c',
  course_id text not null check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  status text not null check (status in ('started', 'completed')),
  time_spent_sec integer not null default 0 check (time_spent_sec >= 0),
  last_section text check (length(last_section) <= 128),
  first_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id),
  check (status <> 'completed' or first_completed_at is not null)
);
create index progress_course on content.progress (user_id, course_id);

-- The module's copy of the premium entitlement, from `subscription.changed`. `stripe_event_created` is the version
-- guard: an older event never overwrites a newer one (events.md §2). Never trusted from the JWT `qm:tier`.
create table content.entitlements (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  tier text not null default 'free' check (tier in ('free', 'premium')),
  status text not null default 'active' check (status in ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  current_period_end timestamptz,
  stripe_event_created timestamptz,
  last_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table content.courses enable row level security;
alter table content.items enable row level security;
alter table content.item_versions enable row level security;
alter table content.publish_jobs enable row level security;
alter table content.progress enable row level security;
alter table content.entitlements enable row level security;

create trigger courses_updated_at before update on content.courses
  for each row execute function content.set_updated_at();
create trigger items_updated_at before update on content.items
  for each row execute function content.set_updated_at();
create trigger item_versions_updated_at before update on content.item_versions
  for each row execute function content.set_updated_at();
create trigger publish_jobs_updated_at before update on content.publish_jobs
  for each row execute function content.set_updated_at();
create trigger progress_updated_at before update on content.progress
  for each row execute function content.set_updated_at();

-- The database, not the caller, decides course_id and first_completed_at: lesson.completed is emitted once, on the
-- first completion, with the lesson's real course.
create or replace function content.progress_guard()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  select i.course_id into new.course_id from content.items i where i.id = new.lesson_id and i.item_type = 'lesson';
  if new.course_id is null then
    raise exception 'progress: % is not a lesson of a course', new.lesson_id using errcode = '23503';
  end if;
  if tg_op = 'UPDATE' and old.first_completed_at is not null then
    new.first_completed_at := old.first_completed_at;
  elsif new.status = 'completed' then
    new.first_completed_at := now();
  else
    new.first_completed_at := null;
  end if;
  return new;
end
$$;
create trigger progress_guard before insert or update on content.progress
  for each row execute function content.progress_guard();
create trigger entitlements_updated_at before update on content.entitlements
  for each row execute function content.set_updated_at();

create policy courses_module on content.courses for all to qm_content using (true) with check (true);
create policy items_module on content.items for all to qm_content using (true) with check (true);
create policy item_versions_module on content.item_versions for all to qm_content using (true) with check (true);
create policy publish_jobs_module on content.publish_jobs for all to qm_content using (true) with check (true);

-- No student delete: deleting and completing again would emit a second lesson.completed.
create policy progress_own_read on content.progress for select to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'));
create policy progress_own_insert on content.progress for insert to qm_content
  with check (user_id = (auth.jwt() ->> 'qm:uid'));
create policy progress_own_update on content.progress for update to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'))
  with check (user_id = (auth.jwt() ->> 'qm:uid'));
create policy progress_system on content.progress for all to qm_content
  using (current_setting('qm.actor', true) = 'system')
  with check (current_setting('qm.actor', true) = 'system');

create policy entitlements_own on content.entitlements for select to qm_content
  using (user_id = (auth.jwt() ->> 'qm:uid'));
create policy entitlements_system on content.entitlements for all to qm_content
  using (current_setting('qm.actor', true) = 'system')
  with check (current_setting('qm.actor', true) = 'system');

-- Retention of the module's own rows (README §11.5). Event tables are purged by `platform.purge_event_tables()`.
-- Only finished jobs go; a queued or running job is never deleted. Idempotent: a re-run finds nothing more.
create or replace function content.purge_expired()
returns integer
language plpgsql
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  delete from content.publish_jobs
  where expires_at < now() and status in ('succeeded', 'failed');
  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function content.purge_expired() from public, qm_content;

select cron.schedule('content-publish-jobs-purge', '30 3 * * *', 'select content.purge_expired()');
