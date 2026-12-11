-- Event backbone (README §4.4, §7; events.md §1-§3; ADR-0010).
--
-- Producers write the full envelope to `<module>.outbox`; a trigger rejects detail-types the module does not publish.
-- `platform.dispatch_outbox()` (job `outbox-dispatch`, every 10 s) copies unpublished rows into one pgmq queue per
-- subscribing consumer and sets `published_at`, in one transaction. `platform.trigger_consumers()` (job
-- `consumer-drain`, every 30 s, and right after a dispatch fills an empty queue) calls each consumer route. Consumers
-- read through `<module>.read_events()`, which moves a message read more than five times to the dead-letter queue.

create table platform.event_modules (
  module text primary key
    check (module in ('profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications',
                      'gamification', 'billing', 'admin')),
  created_at timestamptz not null default now()
);

-- Who may publish what (MODULE_EVENT_MATRIX in @qmath/contracts, events.md §4).
create table platform.event_producers (
  detail_type text not null,
  module text not null,
  primary key (detail_type, module)
);

insert into platform.event_producers (module, detail_type)
select m, d
from (values
  ('profile', array['user.created', 'user.updated', 'user.consent.changed', 'user.suspended', 'user.reinstated',
                    'user.deletion.requested', 'user.deletion.cancelled', 'user.deleted', 'user.erasure.finalized',
                    'user.export.requested', 'user.export.ready']),
  ('content', array['content.published', 'content.unpublished', 'lesson.completed', 'gdpr.erasure.completed',
                    'gdpr.export.part.ready']),
  ('exams', array['exercise.attempted', 'exam.started', 'exam.submitted', 'ai.grading.requested', 'exam.graded',
                  'gdpr.erasure.completed', 'gdpr.export.part.ready']),
  ('tutor', array['ai.grading.completed', 'tutor.question.answered', 'tutor.feedback.given', 'ai.quota.exceeded',
                  'ai.spend.threshold.crossed', 'ai.circuit.changed', 'ai.cap.changed', 'gdpr.erasure.completed',
                  'gdpr.export.part.ready']),
  ('analytics', array['gdpr.erasure.completed', 'gdpr.export.part.ready']),
  ('adaptive', array['profile.mastery.updated', 'recommendation.updated', 'gdpr.erasure.completed',
                     'gdpr.export.part.ready']),
  ('planner', array['planner.item.completed', 'planner.reminder.due', 'study.streak.updated', 'study.streak.at-risk',
                    'gdpr.erasure.completed', 'gdpr.export.part.ready']),
  ('notifications', array['gdpr.erasure.completed', 'gdpr.export.part.ready']),
  ('gamification', array['achievement.unlocked', 'city.level.changed', 'gdpr.erasure.completed',
                         'gdpr.export.part.ready']),
  ('billing', array['subscription.changed', 'payment.failed', 'refund.issued', 'gdpr.erasure.completed',
                    'gdpr.export.part.ready']),
  ('admin', array['config.deployed'])
) as p(m, ds), unnest(ds) as d;

-- events.md §3. `filter` is matched with jsonb containment against the whole envelope.
create table platform.subscriptions (
  detail_type text not null,
  queue text not null,
  filter jsonb,
  created_at timestamptz not null default now(),
  primary key (detail_type, queue)
);

insert into platform.subscriptions (detail_type, queue)
select d, q
from (values
  ('profile_events', array['subscription.changed', 'gdpr.erasure.completed', 'gdpr.export.part.ready']),
  ('content_events', array['subscription.changed', 'user.deleted', 'user.export.requested']),
  ('exams_events', array['ai.grading.completed', 'content.published', 'content.unpublished', 'subscription.changed',
                         'user.deleted', 'user.export.requested']),
  ('tutor_ai_grading', array['ai.grading.requested']),
  ('tutor_events', array['exam.started', 'exam.submitted', 'subscription.changed', 'content.published',
                         'user.suspended', 'user.reinstated', 'user.deleted', 'user.export.requested']),
  ('analytics_events', array['user.consent.changed', 'user.deleted', 'user.export.requested', 'lesson.completed',
                             'exercise.attempted', 'exam.started', 'exam.submitted', 'exam.graded',
                             'tutor.question.answered', 'tutor.feedback.given', 'achievement.unlocked',
                             'city.level.changed', 'profile.mastery.updated', 'user.created', 'ai.quota.exceeded',
                             'config.deployed']),
  ('adaptive_events', array['user.created', 'lesson.completed', 'exercise.attempted', 'exam.graded',
                            'tutor.question.answered', 'achievement.unlocked', 'study.streak.updated',
                            'content.published', 'subscription.changed', 'user.deleted', 'user.export.requested']),
  ('planner_events', array['lesson.completed', 'exercise.attempted', 'exam.graded', 'user.updated',
                           'profile.mastery.updated', 'user.deletion.requested', 'user.deletion.cancelled',
                           'user.deleted', 'user.export.requested']),
  ('notifications_events', array['user.created', 'user.updated', 'user.consent.changed', 'user.suspended',
                                 'user.deletion.requested', 'user.export.ready', 'planner.reminder.due',
                                 'study.streak.at-risk', 'achievement.unlocked', 'city.level.changed',
                                 'recommendation.updated', 'ai.quota.exceeded', 'ai.spend.threshold.crossed',
                                 'subscription.changed', 'payment.failed', 'refund.issued', 'user.deleted',
                                 'user.export.requested']),
  ('gamification_events', array['user.created', 'lesson.completed', 'exercise.attempted', 'exam.graded',
                                'planner.item.completed', 'study.streak.updated', 'user.deleted',
                                'user.export.requested']),
  ('billing_events', array['user.suspended', 'user.deletion.requested', 'user.deletion.cancelled', 'user.deleted',
                           'user.export.requested']),
  ('admin_events', array['ai.spend.threshold.crossed', 'ai.circuit.changed', 'user.erasure.finalized',
                         'config.deployed'])
) as s(q, ds), unnest(ds) as d;

insert into platform.subscriptions (detail_type, queue, filter)
values ('exam.graded', 'notifications_events', '{"data": {"final": true}}');

-- One consumer queue and dead-letter queue per module, plus the tutor's AI-grading queue. A module role may read,
-- archive and dead-letter its own messages and nothing else. pgmq returns `msg_id` from its inserts, hence the
-- column grant.
do $$
declare
  m text;
  q text;
begin
  foreach m in array array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
                            'notifications', 'gamification', 'billing', 'admin']
  loop
    execute format('grant usage on schema pgmq to %I', 'qm_' || m);
    foreach q in array case when m = 'tutor' then array['tutor_events', 'tutor_ai_grading'] else array[m || '_events'] end
    loop
      perform pgmq.create(q);
      perform pgmq.create(q || '_dlq');
      execute format('grant select, update, delete on pgmq.%I to %I', 'q_' || q, 'qm_' || m);
      execute format('grant insert, select (msg_id) on pgmq.%I to %I', 'a_' || q, 'qm_' || m);
      execute format('grant insert, select (msg_id) on pgmq.%I to %I', 'q_' || q || '_dlq', 'qm_' || m);
    end loop;
  end loop;
end
$$;

-- Fires on every outbox insert; the owning module role never needs access to `platform`.
create or replace function platform.check_outbox_producer()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if not exists (
    select 1 from platform.event_producers where detail_type = new.detail_type and module = tg_table_schema
  ) then
    raise exception 'module % does not publish %', tg_table_schema, new.detail_type using errcode = '42501';
  end if;
  return new;
end
$$;

revoke all on function platform.check_outbox_producer() from public;

-- Called by a module's first event migration: `select platform.enable_events('<module>');`. Idempotent.
create or replace function platform.enable_events(p_module text)
returns void
language plpgsql
set search_path = pg_catalog
as $$
declare
  r text := 'qm_' || p_module;
  pol record;
begin
  insert into platform.event_modules (module) values (p_module) on conflict do nothing;

  execute format($sql$
    create table if not exists %1$I.outbox (
      event_id text primary key,
      source text not null check (source = 'qmath.' || %2$L),
      detail_type text not null,
      envelope jsonb not null,
      created_at timestamptz not null default now(),
      published_at timestamptz,
      check (envelope ->> 'source' = source),
      check (envelope ->> 'detail-type' = detail_type),
      check (envelope -> 'meta' ->> 'eventId' = event_id)
    )$sql$, p_module, p_module);
  execute format('create index if not exists outbox_unpublished on %I.outbox (created_at, event_id) where published_at is null', p_module);
  execute format('revoke select, update, delete, truncate on %I.outbox from %I', p_module, r);
  if not exists (select 1 from pg_trigger where tgname = 'outbox_producer' and tgrelid = format('%I.outbox', p_module)::regclass) then
    execute format('create trigger outbox_producer before insert on %I.outbox for each row execute function platform.check_outbox_producer()', p_module);
  end if;

  execute format('create table if not exists %I.processed_events (event_id text primary key, processed_at timestamptz not null default now())', p_module);
  execute format($sql$
    create table if not exists %I.tombstones (
      user_id text primary key,
      tenant_id text not null default 'b2c',
      erased_at timestamptz not null default now()
    )$sql$, p_module);

  -- Producers only insert into the outbox. Consumers run without a student JWT, so the idempotency and tombstone
  -- tables are scoped to the module role itself; they hold event and user IDs only.
  for pol in
    select * from (values
      ('outbox', 'outbox_insert', 'for insert to %2$I with check (true)'),
      ('processed_events', 'processed_events_module', 'for all to %2$I using (true) with check (true)'),
      ('tombstones', 'tombstones_module', 'for all to %2$I using (true) with check (true)')
    ) as v(tbl, name, body)
  loop
    if not exists (select 1 from pg_policies where schemaname = p_module and tablename = pol.tbl and policyname = pol.name) then
      execute format('create policy %3$I on %1$I.%4$I ' || pol.body, p_module, r, pol.name, pol.tbl);
    end if;
  end loop;

  execute format($sql$
    create or replace function %1$I.read_events(
      p_qty integer default 10, p_vt integer default 60, p_max_reads integer default 5, p_queue text default %2$L
    )
    returns setof pgmq.message_record
    language plpgsql
    security invoker
    set search_path = pg_catalog
    as $fn$
    declare
      msg pgmq.message_record;
    begin
      if p_queue not like %3$L or p_queue like '%%\_dlq' then
        raise exception 'read_events: %% is not a queue of this module', p_queue using errcode = '42501';
      end if;
      for msg in select * from pgmq.read(p_queue, p_vt, p_qty) loop
        if msg.read_ct > p_max_reads then
          perform pgmq.send(p_queue || '_dlq', msg.message, coalesce(msg.headers, '{}'::jsonb) || jsonb_build_object('dlq-read-ct', msg.read_ct));
          perform pgmq.archive(p_queue, msg.msg_id);
        else
          return next msg;
        end if;
      end loop;
    end
    $fn$
    $sql$, p_module, p_module || '_events', replace(p_module, '_', '\_') || '\_%');

  -- Erasure (events.md §6): the module's handler deletes the user's outbox rows, which it cannot read or delete itself.
  execute format($sql$
    create or replace function %1$I.erase_outbox(p_user_id text)
    returns integer
    language sql
    security definer
    set search_path = pg_catalog
    as $fn$
      with gone as (delete from %1$I.outbox where envelope -> 'data' ->> 'userId' = p_user_id returning 1)
      select count(*)::integer from gone
    $fn$
    $sql$, p_module);
  execute format('revoke all on function %I.erase_outbox(text) from public', p_module);
  execute format('grant execute on function %I.erase_outbox(text) to %I', p_module, r);
end
$$;

revoke all on function platform.enable_events(text) from public;

-- Calls POST /api/internal/consumers/{module} for the given modules (default: every module whose queue has messages).
-- The bearer is `v1.<unix seconds>.<hex HMAC-SHA256(secret, "<module>.<unix seconds>")>`, valid for 60 s: pg_net keeps
-- request headers in a table other roles can read, so the long-lived secret itself never leaves the database. The app
-- URL and the secret come from Supabase Vault (`qmath_app_base_url`, `qmath_consumer_secret`); without them nothing
-- is called.
create or replace function platform.trigger_consumers(p_modules text[] default null)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  base_url text;
  secret text;
  ts text := extract(epoch from now())::bigint::text;
  m text;
  called integer := 0;
begin
  select decrypted_secret into base_url from vault.decrypted_secrets where name = 'qmath_app_base_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'qmath_consumer_secret';
  if base_url is null or secret is null then
    return 0;
  end if;
  for m in
    select distinct split_part(q.queue_name, '_', 1)
    from pgmq.list_queues() q
    where q.queue_name not like '%\_dlq'
      and (p_modules is null or split_part(q.queue_name, '_', 1) = any (p_modules))
      and (select queue_length from pgmq.metrics(q.queue_name)) > 0
  loop
    perform net.http_post(
      url := rtrim(base_url, '/') || '/api/internal/consumers/' || m,
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'authorization', 'Bearer v1.' || ts || '.' || encode(extensions.hmac(m || '.' || ts, secret, 'sha256'), 'hex')
      ),
      timeout_milliseconds := 5000
    );
    called := called + 1;
  end loop;
  return called;
end
$$;

revoke all on function platform.trigger_consumers(text[]) from public;

-- Oldest first within each module, with an equal share of the run budget per module so a backlog in one outbox cannot
-- starve the others. Queues that were empty before the run and received messages are drained right away (events.md §2).
create or replace function platform.dispatch_outbox(p_limit integer default 500)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  m text;
  v_event_id text;
  v_detail_type text;
  v_envelope jsonb;
  share integer;
  sent integer := 0;
  empty_before text[];
  woken text[];
begin
  select greatest(1, ceil(p_limit::numeric / greatest(count(*), 1)))::integer into share from platform.event_modules;
  select coalesce(array_agg(q.queue_name), '{}') into empty_before
  from pgmq.list_queues() q
  where q.queue_name not like '%\_dlq' and (select queue_length from pgmq.metrics(q.queue_name)) = 0;

  for m in select module from platform.event_modules order by module loop
    for v_event_id, v_detail_type, v_envelope in execute format(
      'select event_id, detail_type, envelope from %I.outbox where published_at is null
       order by created_at, event_id limit %s for update skip locked', m, share)
    loop
      perform pgmq.send(s.queue, v_envelope)
      from platform.subscriptions s
      where s.detail_type = v_detail_type and (s.filter is null or v_envelope @> s.filter);
      execute format('update %I.outbox set published_at = now() where event_id = $1', m) using v_event_id;
      sent := sent + 1;
    end loop;
  end loop;

  select array_agg(distinct split_part(e, '_', 1)) into woken
  from unnest(empty_before) as e
  where (select queue_length from pgmq.metrics(e)) > 0;
  if woken is not null then
    perform platform.trigger_consumers(woken);
  end if;
  return sent;
end
$$;

revoke all on function platform.dispatch_outbox(integer) from public;

-- RB-07: re-enqueue a module's published outbox rows to chosen subscribing queues, marked with `replay-name` so
-- consumers skip external side effects (events.md §2).
create or replace function platform.replay_outbox(
  p_module text, p_queues text[], p_from timestamptz, p_to timestamptz, p_replay_name text
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  sent integer;
begin
  if p_replay_name is null or length(p_replay_name) = 0 then
    raise exception 'replay_outbox: replay name is required';
  end if;
  if not exists (select 1 from platform.event_modules where module = p_module) then
    raise exception 'replay_outbox: module % has no outbox', p_module;
  end if;
  execute format(
    'select count(*) from (
       select pgmq.send(s.queue, o.envelope, jsonb_build_object(''replay-name'', $1))
       from %I.outbox o
       join platform.subscriptions s on s.detail_type = o.detail_type and (s.filter is null or o.envelope @> s.filter)
       where o.published_at is not null and o.created_at >= $2 and o.created_at < $3 and s.queue = any ($4)
     ) sent', p_module)
  into sent
  using p_replay_name, p_from, p_to, p_queues;
  return sent;
end
$$;

revoke all on function platform.replay_outbox(text, text[], timestamptz, timestamptz, text) from public;

select cron.schedule('outbox-dispatch', '10 seconds', 'select platform.dispatch_outbox()');
select cron.schedule('consumer-drain', '30 seconds', 'select platform.trigger_consumers()');
