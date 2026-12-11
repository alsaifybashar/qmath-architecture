-- Event backbone (README §4.4, events.md §1-§3, ADR-0010).
--
-- Producers write the full envelope to `<module>.outbox`. `platform.dispatch_outbox()` (job `outbox-dispatch`, every
-- 10 s) copies each unpublished row into one pgmq queue per subscribing consumer and sets `published_at`, in one
-- transaction. `platform.trigger_consumers()` (job `consumer-drain`, every 30 s) calls the consumer route of every
-- module whose queue has messages. Consumers read through `<module>.read_events()`, which moves a message read more
-- than five times to `<module>_events_dlq`.

create table platform.event_modules (
  module text primary key
    check (module in ('profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications',
                      'gamification', 'billing', 'admin')),
  created_at timestamptz not null default now()
);

-- events.md §3. `filter` is matched with jsonb containment against the whole envelope.
create table platform.subscriptions (
  detail_type text not null,
  queue text not null,
  filter jsonb,
  created_at timestamptz not null default now(),
  primary key (detail_type, queue)
);

insert into platform.subscriptions (detail_type, queue, filter)
select d, q, null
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

-- One consumer queue and dead-letter queue per module (plus the tutor's AI-grading queue). Each module role may read,
-- archive and dead-letter its own messages and nothing else.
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

-- Called by a module's first event migration: `select platform.enable_events('<module>');`.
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
  execute format('revoke update, delete, truncate on %I.outbox from %I', p_module, r);

  execute format('create table if not exists %I.processed_events (event_id text primary key, processed_at timestamptz not null default now())', p_module);

  execute format('create table if not exists %I.tombstones (user_id text primary key, erased_at timestamptz not null default now())', p_module);

  -- These tables are the module's own system state, used only by its role; the role is the boundary.
  for pol in
    select * from (values
      ('outbox', 'outbox_insert', 'for insert to %2$I with check (true)'),
      ('outbox', 'outbox_select', 'for select to %2$I using (true)'),
      ('processed_events', 'processed_events_module', 'for all to %2$I using (true) with check (true)'),
      ('tombstones', 'tombstones_module', 'for all to %2$I using (true) with check (true)')
    ) as v(tbl, name, body)
  loop
    if not exists (select 1 from pg_policies where schemaname = p_module and tablename = pol.tbl and policyname = pol.name) then
      execute format('create policy %3$I on %1$I.%4$I ' || pol.body, p_module, r, pol.name, pol.tbl);
    end if;
  end loop;

  execute format($sql$
    create or replace function %1$I.read_events(p_qty integer default 10, p_vt integer default 60, p_max_reads integer default 5)
    returns setof pgmq.message_record
    language plpgsql
    security invoker
    set search_path = pg_catalog
    as $fn$
    declare
      msg pgmq.message_record;
    begin
      for msg in select * from pgmq.read(%2$L, p_vt, p_qty) loop
        if msg.read_ct > p_max_reads then
          perform pgmq.send(%3$L, msg.message, coalesce(msg.headers, '{}'::jsonb) || jsonb_build_object('dlq-read-ct', msg.read_ct));
          perform pgmq.archive(%2$L, msg.msg_id);
        else
          return next msg;
        end if;
      end loop;
    end
    $fn$
    $sql$, p_module, p_module || '_events', p_module || '_events_dlq');
end
$$;

revoke all on function platform.enable_events(text) from public;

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
  sent integer := 0;
begin
  for m in select module from platform.event_modules order by module loop
    exit when sent >= p_limit;
    for v_event_id, v_detail_type, v_envelope in execute format(
      'select event_id, detail_type, envelope from %I.outbox where published_at is null
       order by created_at, event_id limit %s for update skip locked', m, p_limit - sent)
    loop
      perform pgmq.send(s.queue, v_envelope)
      from platform.subscriptions s
      where s.detail_type = v_detail_type and (s.filter is null or v_envelope @> s.filter);
      execute format('update %I.outbox set published_at = now() where event_id = $1', m) using v_event_id;
      sent := sent + 1;
    end loop;
  end loop;
  return sent;
end
$$;

revoke all on function platform.dispatch_outbox(integer) from public;

-- RB-07: re-enqueue a module's outbox rows to chosen subscribing queues, marked with `replay-name` so consumers skip
-- external side effects (events.md §2).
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
       where o.published_at is not null and o.created_at >= $2 and o.created_at < $3 and s.queue = any($4)
     ) sent', p_module)
  into sent
  using p_replay_name, p_from, p_to, p_queues;
  return sent;
end
$$;

revoke all on function platform.replay_outbox(text, text[], timestamptz, timestamptz, text) from public;

-- Calls POST /api/internal/consumers/{module} for every module whose queue has messages. The app URL and the shared
-- consumer secret come from Supabase Vault (`qmath_app_base_url`, `qmath_consumer_secret`); without them it does nothing.
create or replace function platform.trigger_consumers()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  base_url text;
  secret text;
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
    where q.queue_name not like '%\_dlq' and (select queue_length from pgmq.metrics(q.queue_name)) > 0
  loop
    perform net.http_post(
      url := rtrim(base_url, '/') || '/api/internal/consumers/' || m,
      body := '{}'::jsonb,
      headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || secret),
      timeout_milliseconds := 5000
    );
    called := called + 1;
  end loop;
  return called;
end
$$;

revoke all on function platform.trigger_consumers() from public;

select cron.schedule('outbox-dispatch', '10 seconds', 'select platform.dispatch_outbox()');
select cron.schedule('consumer-drain', '30 seconds', 'select platform.trigger_consumers()');
