-- The event tables platform.enable_events() creates gave the module role `using (true)` on processed_events and
-- tombstones, so a request running with student claims could mark another student's event as processed or tombstone
-- another user, and the consumer would then drop their events. Only the system actor (consumers, erasure) may now
-- touch them. enable_events() creates the new policies for future modules; existing modules are switched here.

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

  -- Producers only insert into the outbox. Consumers run as the system actor (qm.actor = 'system'), so the idempotency
  -- and tombstone tables admit only that: a student request on the same module role cannot pre-mark an event as
  -- processed or tombstone another user. They hold event and user IDs only.
  for pol in
    select * from (values
      ('outbox', 'outbox_insert', 'for insert to %2$I with check (true)'),
      ('processed_events', 'processed_events_system', 'for all to %2$I using (current_setting(''qm.actor'', true) = ''system'') with check (current_setting(''qm.actor'', true) = ''system'')'),
      ('tombstones', 'tombstones_system', 'for all to %2$I using (current_setting(''qm.actor'', true) = ''system'') with check (current_setting(''qm.actor'', true) = ''system'')')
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

do $$
declare
  m text;
  t text;
  pol record;
begin
  for m in select module from platform.event_modules loop
    foreach t in array array['processed_events', 'tombstones'] loop
      for pol in select policyname from pg_policies where schemaname = m and tablename = t loop
        execute format('drop policy %I on %I.%I', pol.policyname, m, t);
      end loop;
    end loop;
    perform platform.enable_events(m);
  end loop;
end
$$;
