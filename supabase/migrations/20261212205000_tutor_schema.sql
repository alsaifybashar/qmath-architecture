-- Tutor module schema (README §5.4, ADR-0015, ADR-0016, ADR-0035). Money is integer micro-USD.
-- Retention (README §11.5): scrubbed Q&A 180 days; counters and reservations only as long as the cap needs them;
-- erasure deletes a user's rows, and the nightly purge is the backstop for tombstoned users.
-- Queues tutor_events and tutor_ai_grading (with their DLQs) already exist (platform events migration).
select platform.enable_events('tutor');

-- The helper lets any qm_tutor transaction write tombstones and processed-event keys. Here they drive deletes (the
-- purge) and event skipping, so a student transaction must not touch them: system actor only.
drop policy tombstones_module on tutor.tombstones;
drop policy processed_events_module on tutor.processed_events;
create policy tombstones_system on tutor.tombstones for all to qm_tutor
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');
create policy processed_events_system on tutor.processed_events for all to qm_tutor
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

create or replace function tutor.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create table tutor.conversations (
  conversation_id text primary key check (conversation_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  lesson_id text check (lesson_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  locale text not null check (locale in ('en', 'sv')),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, user_id)
);
create index conversations_user on tutor.conversations (user_id, created_at desc);

-- Scrubbed Q&A (ADR-0016). Written by the module after settling; the student reads their own.
create table tutor.messages (
  message_id text primary key check (message_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  conversation_id text not null,
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  role text not null check (role in ('student', 'tutor')),
  text_scrubbed text not null check (char_length(text_scrubbed) <= 20000),
  route text check (route in ('R1', 'R2', 'R3', 'canned', 'off_topic')),
  model_id text check (model_id is null or model_id like 'eu.%'),
  prompt_version text,
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  cost_micros bigint check (cost_micros >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days',
  check (expires_at <= created_at + interval '180 days'),
  foreign key (conversation_id, user_id) references tutor.conversations (conversation_id, user_id) on delete cascade
);
create index messages_conversation on tutor.messages (conversation_id, created_at);
create index messages_expiry on tutor.messages (expires_at);

create table tutor.usage_counters (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  period text not null check (period in ('day', 'month')),
  period_start date not null,
  questions integer not null default 0 check (questions >= 0),
  deep integer not null default 0 check (deep >= 0),
  graded integer not null default 0 check (graded >= 0),
  spend_micros bigint not null default 0 check (spend_micros >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, period, period_start),
  check (period <> 'month' or extract(day from period_start) = 1)
);

-- Versioned limits (ADR-0030, ADR-0035): every change is a new row; the global cap is always the sum of the pools.
create table tutor.ai_limits (
  version integer primary key check (version > 0),
  tenant_id text not null default 'b2c',
  global_cap_micros bigint not null check (global_cap_micros >= 0),
  free_pool_micros bigint not null check (free_pool_micros >= 0),
  paid_pool_micros bigint not null check (paid_pool_micros >= 0),
  quotas jsonb not null default '{}'::jsonb,
  soft_caps jsonb not null default '{}'::jsonb,
  reason text not null check (char_length(reason) between 1 and 500),
  created_by text not null check (created_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$' or created_by = 'ai-cap-recompute'),
  created_at timestamptz not null default now(),
  check (global_cap_micros = free_pool_micros + paid_pool_micros)
);

-- One row per month and tier. `reserved` is in flight; `spent` is settled. reserve_spend keeps spent + reserved <= cap.
create table tutor.spend_pools (
  month date not null check (extract(day from month) = 1),
  tier text not null check (tier in ('free', 'paid')),
  tenant_id text not null default 'b2c',
  cap_micros bigint not null check (cap_micros >= 0),
  reserved_micros bigint not null default 0 check (reserved_micros >= 0),
  spent_micros bigint not null default 0 check (spent_micros >= 0),
  limits_version integer not null references tutor.ai_limits (version),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (month, tier)
);

create table tutor.reservations (
  reservation_id text primary key check (reservation_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  month date not null,
  tier text not null,
  amount_micros bigint not null check (amount_micros > 0),
  actual_micros bigint check (actual_micros >= 0),
  status text not null default 'reserved' check (status in ('reserved', 'settled', 'released')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (month, tier) references tutor.spend_pools (month, tier),
  check ((status = 'settled') = (actual_micros is not null))
);
create index reservations_open on tutor.reservations (created_at) where status = 'reserved';

-- From exam.started / exam.submitted: no tutor during an exam (README §5.4 pre-flight).
create table tutor.exam_locks (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  attempt_id text not null check (attempt_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  locked_until timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The module's own copy of the tier (api.md §2.1: qm:tier is never trusted), from subscription.changed.
create table tutor.tier_projection (
  user_id text primary key check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  tier text not null check (tier in ('free', 'paid')),
  suspended boolean not null default false,
  source_event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table tutor.breakers (
  name text primary key check (name ~ '^[a-z0-9:._-]{1,64}$'),
  tenant_id text not null default 'b2c',
  state text not null default 'closed' check (state in ('closed', 'open', 'half_open')),
  failures integer not null default 0 check (failures >= 0),
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['conversations', 'messages', 'usage_counters', 'ai_limits', 'spend_pools', 'reservations',
                           'exam_locks', 'tier_projection', 'breakers'] loop
    execute format('alter table tutor.%I enable row level security', t);
    if t <> 'messages' and t <> 'ai_limits' then
      execute format('create trigger %1$s_updated_at before update on tutor.%1$I for each row execute function tutor.set_updated_at()', t);
    end if;
    execute format($p$create policy %1$s_system on tutor.%1$I for all to qm_tutor
      using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system')$p$, t);
  end loop;
  -- A student reads their own conversations, Q&A and usage (GET /v1/quota) and opens conversations. Messages,
  -- counters, pools, reservations, limits, locks, tiers and breakers are written by the module only.
  foreach t in array array['conversations', 'messages', 'usage_counters'] loop
    execute format($p$create policy %1$s_own_read on tutor.%1$I for select to qm_tutor
      using (user_id = (auth.jwt() ->> 'qm:uid'))$p$, t);
  end loop;
  create policy conversations_own_insert on tutor.conversations for insert to qm_tutor
    with check (user_id = (auth.jwt() ->> 'qm:uid') and last_message_at is null);
end
$$;

-- Limits are history: a change is a new version, never an edit.
revoke update, delete, truncate on tutor.ai_limits from qm_tutor;

-- The hard cap (ADR-0015, ADR-0035), checked before every Bedrock call. Runs in the caller's transaction as the system
-- actor, after the caller has locked the user's counters; the pool row lock serialises reservations of one tier.
-- Returns false when the pool cannot take `p_amount`: the caller degrades the route or refuses, never calls Bedrock.
create or replace function tutor.reserve_spend(p_reservation_id text, p_user_id text, p_tier text, p_amount bigint)
returns boolean
language plpgsql
set search_path = pg_catalog
as $$
declare
  ok boolean;
  -- Always this month's pool: a caller cannot borrow next month's headroom.
  p_month date := date_trunc('month', now())::date;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'reserve_spend: system actor only' using errcode = '42501';
  end if;
  update tutor.spend_pools set reserved_micros = reserved_micros + p_amount
  where month = p_month and tier = p_tier and spent_micros + reserved_micros + p_amount <= cap_micros
  returning true into ok;
  if ok is null then
    -- No pool row for the month means no cap has been set: fail closed.
    return false;
  end if;
  insert into tutor.reservations (reservation_id, user_id, month, tier, amount_micros)
  values (p_reservation_id, p_user_id, p_month, p_tier, p_amount);
  return true;
end
$$;

-- Records the actual cost, always: Bedrock has been paid. A reservation the sweep already released still counts its
-- cost, so a late settle can never hand the same headroom out twice.
create or replace function tutor.settle_spend(p_reservation_id text, p_actual bigint)
returns void
language plpgsql
set search_path = pg_catalog
as $$
declare
  r tutor.reservations;
  was text;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'settle_spend: system actor only' using errcode = '42501';
  end if;
  select status into was from tutor.reservations where reservation_id = p_reservation_id for update;
  update tutor.reservations set status = 'settled', actual_micros = p_actual
  where reservation_id = p_reservation_id and status in ('reserved', 'released') returning * into r;
  if r.reservation_id is null then
    return; -- already settled: a retry must not count twice
  end if;
  update tutor.spend_pools
  set reserved_micros = reserved_micros - case when was = 'reserved' then r.amount_micros else 0 end,
      spent_micros = spent_micros + p_actual
  where month = r.month and tier = r.tier;
end
$$;

create or replace function tutor.release_spend(p_reservation_id text)
returns void
language plpgsql
set search_path = pg_catalog
as $$
declare
  r tutor.reservations;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'release_spend: system actor only' using errcode = '42501';
  end if;
  update tutor.reservations set status = 'released'
  where reservation_id = p_reservation_id and status = 'reserved' returning * into r;
  if r.reservation_id is not null then
    update tutor.spend_pools set reserved_micros = reserved_micros - r.amount_micros where month = r.month and tier = r.tier;
  end if;
end
$$;
revoke all on function tutor.reserve_spend(text, text, text, bigint), tutor.settle_spend(text, bigint),
  tutor.release_spend(text) from public, anon, authenticated, service_role;
grant execute on function tutor.reserve_spend(text, text, text, bigint), tutor.settle_spend(text, bigint),
  tutor.release_spend(text) to qm_tutor;

-- A request that dies after reserving (function timeout 120 s) would hold its reservation forever.
create or replace function tutor.sweep_reservations()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  r record;
  n integer := 0;
begin
  for r in select reservation_id from tutor.reservations
           where status = 'reserved' and created_at < now() - interval '10 minutes' for update skip locked loop
    perform set_config('qm.actor', 'system', true);
    perform tutor.release_spend(r.reservation_id);
    n := n + 1;
  end loop;
  return n;
end
$$;

create or replace function tutor.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from tutor.messages where expires_at < now();
  delete from tutor.conversations c where c.created_at < now() - interval '180 days'
    and not exists (select 1 from tutor.messages m where m.conversation_id = c.conversation_id);
  delete from tutor.usage_counters where (period = 'day' and period_start < current_date - 40)
    or (period = 'month' and period_start < (date_trunc('month', now()) - interval '13 months')::date);
  delete from tutor.reservations where status <> 'reserved' and updated_at < now() - interval '35 days';
  delete from tutor.exam_locks where locked_until < now() - interval '1 day';
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from tutor.conversations c using tutor.tombstones t where c.user_id = t.user_id;
  delete from tutor.usage_counters u using tutor.tombstones t where u.user_id = t.user_id;
  delete from tutor.exam_locks l using tutor.tombstones t where l.user_id = t.user_id;
  delete from tutor.tier_projection p using tutor.tombstones t where p.user_id = t.user_id;
  delete from tutor.reservations r using tutor.tombstones t where r.user_id = t.user_id and r.status <> 'reserved';
end
$$;
revoke all on function tutor.sweep_reservations(), tutor.purge_retention() from public, anon, authenticated, service_role, qm_tutor;

select cron.schedule('tutor-reservation-sweep', '*/5 * * * *', 'select tutor.sweep_reservations()');
select cron.schedule('tutor-retention', '15 4 * * *', 'select tutor.purge_retention()');
