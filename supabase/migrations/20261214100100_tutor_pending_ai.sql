-- PENDING_AI parking (README §5.4, §7; ADR-0035). After the cap cut-off the AI grader parks an ai.grading.requested
-- here instead of failing it, and ai-pending-redrive (05:00, and on ai.cap.changed) re-sends it to tutor_ai_grading
-- once its tier pool has headroom again. The row is the unchanged event envelope, which by contract holds IDs and
-- Storage keys only (events.md §1). The grader deletes the row when it grades the request, and re-parks with an upsert
-- on request_id. A re-send keeps meta.eventId, so the re-drive also forgets that ID in tutor.processed_events, where
-- the drain recorded it when the grader parked the request; otherwise the drain would drop the re-sent message.
create table tutor.pending_ai_grading (
  pending_id text primary key check (pending_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  envelope jsonb not null check (
    envelope ->> 'detail-type' = 'ai.grading.requested' and octet_length(envelope::text) <= 16384
  ),
  request_id text not null unique generated always as (envelope -> 'data' ->> 'requestId') stored
    check (request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  user_id text not null generated always as (envelope -> 'data' ->> 'userId') stored
    check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tier text not null generated always as (envelope -> 'data' ->> 'tier') stored check (tier in ('free', 'paid')),
  tenant_id text not null default 'b2c',
  attempts integer not null default 0 check (attempts >= 0),
  parked_at timestamptz not null default now(),
  last_redriven_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pending_ai_grading_user on tutor.pending_ai_grading (user_id);

alter table tutor.pending_ai_grading enable row level security;
create trigger pending_ai_grading_updated_at before update on tutor.pending_ai_grading
  for each row execute function tutor.set_updated_at();
-- Module only: a student never sees the queue of parked grading requests.
create policy pending_ai_grading_system on tutor.pending_ai_grading for all to qm_tutor
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

-- Re-sends parked requests whose tier pool has headroom this month. A pool with headroom means the global cap (the sum
-- of the pools) has headroom too. Rows re-sent in the last hour are skipped, so a cap change right after the daily
-- run does not flood the queue. Tombstoned users are never re-sent; the purge deletes their rows.
create or replace function tutor.redrive_pending_ai()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'redrive_pending_ai: system actor only' using errcode = '42501';
  end if;
  with ready as (
    select p.pending_id
    from tutor.pending_ai_grading p
    join tutor.spend_pools s on s.month = date_trunc('month', now())::date and s.tier = p.tier
    where s.spent_micros + s.reserved_micros < s.cap_micros
      and (p.last_redriven_at is null or p.last_redriven_at < now() - interval '1 hour')
      and not exists (select 1 from tutor.tombstones t where t.user_id = p.user_id)
    for update of p skip locked
  ), sent as (
    update tutor.pending_ai_grading p set attempts = p.attempts + 1, last_redriven_at = now()
    from ready r where p.pending_id = r.pending_id
    returning p.envelope
  ), forgotten as (
    delete from tutor.processed_events e using sent where e.event_id = sent.envelope -> 'meta' ->> 'eventId'
  )
  select count(*)::int into n from sent, lateral pgmq.send('tutor_ai_grading', sent.envelope);
  return n;
end
$$;
revoke all on function tutor.redrive_pending_ai() from public, anon, authenticated, service_role;
grant execute on function tutor.redrive_pending_ai() to qm_tutor;

select cron.schedule('ai-pending-redrive', '0 5 * * *',
  $$select set_config('qm.actor', 'system', true); select tutor.redrive_pending_ai()$$);

-- Same purge as before, plus parked grading requests: 60 days covers two monthly cap resets, after which the request
-- is stale; the grader has already reported PENDING_AI to exams.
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
  delete from tutor.pending_ai_grading where created_at < now() - interval '60 days';
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user.
  delete from tutor.conversations c using tutor.tombstones t where c.user_id = t.user_id;
  delete from tutor.usage_counters u using tutor.tombstones t where u.user_id = t.user_id;
  delete from tutor.exam_locks l using tutor.tombstones t where l.user_id = t.user_id;
  delete from tutor.tier_projection p using tutor.tombstones t where p.user_id = t.user_id;
  delete from tutor.reservations r using tutor.tombstones t where r.user_id = t.user_id and r.status <> 'reserved';
  delete from tutor.pending_ai_grading p using tutor.tombstones t where p.user_id = t.user_id;
end
$$;
