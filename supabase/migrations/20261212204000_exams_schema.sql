-- Exams module schema (README §5.3, ADR-0017, ADR-0032, ADR-0036). Retention (README §11.5): attempts and feedback
-- live for the account's lifetime; erasure deletes them, and the nightly purge is the backstop for tombstoned users.
-- Event tables (outbox, processed_events, tombstones) come from the platform helper; it is idempotent.
select platform.enable_events('exams');

-- The helper lets any qm_exams transaction write tombstones and processed-event keys. Here they drive deletes (the
-- purge) and event skipping, so a student transaction must not touch them: system actor only.
drop policy tombstones_module on exams.tombstones;
drop policy processed_events_module on exams.processed_events;
create policy tombstones_system on exams.tombstones for all to qm_exams
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy processed_events_system on exams.processed_events for all to qm_exams
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

create or replace function exams.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- The module (graders, consumers, jobs, admin port) writes as the system actor. A student transaction may only:
-- submit its own ACTIVE attempt (status -> SUBMITTED), autosave answers while the attempt is open (deadline + 15 s
-- grace, README §5.3), and file a review request. Seeds, deadlines, questions and grades are the server's.
create or replace function exams.guard_student_writes()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  changed text[];
  open_until timestamptz;
begin
  if current_setting('qm.actor', true) = 'system' then
    return new;
  end if;
  if tg_table_name = 'review_requests' then
    if tg_op <> 'INSERT' or new.decided_by is not null or new.decided_at is not null or new.final_score is not null
       or new.feedback is not null then
      raise exception 'exams: a review request is decided by a grader' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_op <> 'UPDATE' then
    raise exception 'exams: % rows are created by the module', tg_table_name using errcode = '42501';
  end if;
  select coalesce(array_agg(n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n where n.value is distinct from to_jsonb(old) -> n.key;
  if tg_table_name = 'attempts' then
    if old.status <> 'ACTIVE' or new.status <> 'SUBMITTED' or not changed <@ array['status', 'submitted_at', 'updated_at'] then
      raise exception 'exams: a student may only submit an active attempt' using errcode = '42501';
    end if;
  elsif tg_table_name = 'attempt_items' then
    if not changed <@ array['answer', 'answered_at', 'updated_at'] then
      raise exception 'exams: a student may only save answers' using errcode = '42501';
    end if;
    select a.deadline + interval '15 seconds' into open_until
    from exams.attempts a where a.attempt_id = new.attempt_id and a.status = 'ACTIVE';
    if open_until is null or now() > open_until then
      raise exception 'exams: the attempt is closed' using errcode = '42501';
    end if;
  else
    raise exception 'exams: % is written by the module', tg_table_name using errcode = '42501';
  end if;
  return new;
end
$$;

-- Projection of published questions from content.published (answer keys never leave the module).
create table exams.question_bank (
  question_id text primary key check (question_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  version integer not null check (version > 0),
  course_id text check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  type text not null check (type in ('mc', 'tf', 'numeric', 'symbolic', 'aiGraded')),
  stem jsonb not null,
  answer_key jsonb not null,
  tolerance numeric check (tolerance >= 0),
  units text,
  symbolic_form text,
  rubric jsonb check (rubric is null or jsonb_typeof(rubric) = 'array'),
  topic_ids text[] not null default '{}',
  premium boolean not null default false,
  published_at timestamptz not null,
  unpublished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index question_bank_course on exams.question_bank (course_id) where unpublished_at is null;

create table exams.templates (
  template_id text primary key check (template_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  course_id text not null check (course_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  version integer not null check (version > 0),
  title jsonb not null,
  duration_sec integer not null check (duration_sec between 60 and 4 * 3600),
  question_count integer not null check (question_count between 1 and 200),
  selection jsonb not null default '{}'::jsonb,
  premium boolean not null default false,
  unpublished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index templates_course on exams.templates (course_id) where unpublished_at is null;

create table exams.attempts (
  attempt_id text primary key check (attempt_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  template_id text references exams.templates (template_id),
  mode text not null check (mode in ('timed', 'adaptive')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUBMITTED')),
  seed bigint not null,
  deadline timestamptz not null,
  submitted_at timestamptz,
  grading_status text check (grading_status in ('COMPLETE', 'PARTIAL', 'GRADING_AI', 'PENDING_AI')),
  score numeric check (score >= 0),
  max_score numeric check (max_score >= 0),
  passed boolean,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'SUBMITTED' or submitted_at is not null),
  unique (attempt_id, user_id)
);
create index attempts_user on exams.attempts (user_id, created_at desc);
-- The exam-autosubmit job scans only open attempts.
create index attempts_open on exams.attempts (deadline) where status = 'ACTIVE';

create table exams.attempt_items (
  attempt_id text not null,
  question_id text not null check (question_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  question_version integer not null check (question_version > 0),
  position integer not null check (position >= 0),
  params jsonb not null default '{}'::jsonb,
  answer jsonb,
  answered_at timestamptz,
  status text check (status in ('GRADED', 'PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI', 'NEEDS_REVIEW', 'UNDETERMINED')),
  score numeric check (score >= 0),
  max_score numeric check (max_score >= 0),
  feedback jsonb,
  provisional boolean,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (attempt_id, question_id),
  -- An item belongs to the same student as its attempt.
  unique (attempt_id, question_id, user_id),
  foreign key (attempt_id, user_id) references exams.attempts (attempt_id, user_id) on delete cascade
);
create index attempt_items_user on exams.attempt_items (user_id);
create index attempt_items_pending on exams.attempt_items (status) where status in ('PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI', 'NEEDS_REVIEW');

create table exams.exercise_attempts (
  attempt_id text primary key check (attempt_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  exercise_id text not null check (exercise_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  question_version integer not null check (question_version > 0),
  answer jsonb not null,
  status text check (status in ('GRADED', 'GRADING_DEFERRED', 'GRADING_AI', 'NEEDS_REVIEW', 'UNDETERMINED')),
  correct boolean,
  score numeric check (score >= 0),
  max_score numeric check (max_score >= 0),
  feedback jsonb,
  provisional boolean,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index exercise_attempts_user on exams.exercise_attempts (user_id, exercise_id, created_at desc);

-- Art. 22 review requests (ADR-0036). `reason` is the student's own text; it never leaves the module in an event.
create table exams.review_requests (
  request_id text primary key check (request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  attempt_id text not null,
  question_id text not null check (question_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  reason text not null check (char_length(reason) between 1 and 2000),
  decided_by text check (decided_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  decided_at timestamptz,
  final_score numeric check (final_score >= 0),
  feedback jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (attempt_id, question_id),
  -- A review request is about the student's own item.
  foreign key (attempt_id, question_id, user_id) references exams.attempt_items (attempt_id, question_id, user_id) on delete cascade
);
create index review_requests_open on exams.review_requests (created_at) where decided_at is null;

do $$
declare
  t text;
begin
  foreach t in array array['question_bank', 'templates', 'attempts', 'attempt_items', 'exercise_attempts', 'review_requests'] loop
    execute format('alter table exams.%I enable row level security', t);
    execute format('create trigger %1$s_updated_at before update on exams.%1$I for each row execute function exams.set_updated_at()', t);
    -- The module's own work (consumers, graders, jobs, admin port) opts in with qm.actor = system.
    execute format($p$create policy %1$s_system on exams.%1$I for all to qm_exams
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  -- Students browse templates and the module builds exams from published questions; writes stay with the system actor.
  foreach t in array array['question_bank', 'templates'] loop
    execute format('create policy %1$s_read on exams.%1$I for select to qm_exams using (true)', t);
  end loop;
  foreach t in array array['attempts', 'attempt_items', 'exercise_attempts', 'review_requests'] loop
    execute format($p$create policy %1$s_own_read on exams.%1$I for select to qm_exams
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  create policy review_requests_own_insert on exams.review_requests for insert to qm_exams
    with check (user_id = (auth.jwt() ->> 'qm:uid'));
  -- Students submit their own attempt and autosave their own answers (exams.guard_student_writes narrows both).
  foreach t in array array['attempts', 'attempt_items'] loop
    execute format($p$create policy %1$s_own_update on exams.%1$I for update to qm_exams
      using (user_id = (auth.jwt() ->> 'qm:uid')) with check (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
end
$$;

create trigger attempts_guard before insert or update on exams.attempts
  for each row execute function exams.guard_student_writes();
create trigger attempt_items_guard before insert or update on exams.attempt_items
  for each row execute function exams.guard_student_writes();
create trigger exercise_attempts_guard before insert or update on exams.exercise_attempts
  for each row execute function exams.guard_student_writes();
create trigger review_requests_guard before insert or update on exams.review_requests
  for each row execute function exams.guard_student_writes();

-- Symbolic grading queue (ADR-0032): exam submits and deferred exercise checks; the module sends and reads it.
select pgmq.create('exams_symbolic');
select pgmq.create('exams_symbolic_dlq');
grant select, insert, update, delete on pgmq.q_exams_symbolic to qm_exams;
grant insert, select (msg_id) on pgmq.a_exams_symbolic to qm_exams;
grant insert, select (msg_id) on pgmq.q_exams_symbolic_dlq to qm_exams;

-- Backstop for erasure (events.md §6): the user.deleted handler deletes a user's rows and tombstones them; anything
-- left behind for a tombstoned user goes here. Attempt items and review requests cascade from attempts.
create or replace function exams.purge_retention()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
  m integer;
begin
  delete from exams.attempts a using exams.tombstones t where a.user_id = t.user_id;
  get diagnostics n = row_count;
  delete from exams.exercise_attempts e using exams.tombstones t where e.user_id = t.user_id;
  get diagnostics m = row_count;
  return n + m;
end
$$;
revoke all on function exams.purge_retention() from public, anon, authenticated, service_role, qm_exams;

select cron.schedule('exams-retention', '0 4 * * *', 'select exams.purge_retention()');
