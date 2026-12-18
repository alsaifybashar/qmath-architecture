-- ADR-0047 retry window for AI grading. A request is parked as PENDING_AI for one of two reasons: `budget` (the cap
-- cut-off or the student's grading quota) or `error` (still failing on its 5th read of tutor_ai_grading). The daily
-- re-drive counts per request in daily_redrives; after the 7th the grader reports QUOTA_EXCEEDED (budget) or FAILED
-- (error). Re-drives on ai.cap.changed (tutor.redrive_pending_ai) keep counting only in `attempts`. Expand-safe: new
-- columns have defaults, and the old re-drive function keeps its signature.
alter table tutor.pending_ai_grading
  add column reason text not null default 'budget' check (reason in ('budget', 'error')),
  add column daily_redrives integer not null default 0 check (daily_redrives >= 0);

-- Answers a grading reservation counts against the monthly grading quota, so the sweep can give them back.
alter table tutor.reservations add column units integer not null default 0 check (units >= 0);

-- The daily re-drive sends every parked request back, with or without pool headroom: a request still without budget
-- parks again and uses up one of its 7 days, so the window ends. Rows re-sent in the last hour are skipped (their
-- message may still be in flight). Tombstoned users are never re-sent.
create or replace function tutor.redrive_pending_ai_daily()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  n integer;
begin
  if current_setting('qm.actor', true) is distinct from 'system' then
    raise exception 'redrive_pending_ai_daily: system actor only' using errcode = '42501';
  end if;
  with ready as (
    select p.pending_id
    from tutor.pending_ai_grading p
    where (p.last_redriven_at is null or p.last_redriven_at < now() - interval '1 hour')
      and not exists (select 1 from tutor.tombstones t where t.user_id = p.user_id)
    for update of p skip locked
  ), sent as (
    update tutor.pending_ai_grading p
    set attempts = p.attempts + 1, daily_redrives = p.daily_redrives + 1, last_redriven_at = now()
    from ready r where p.pending_id = r.pending_id
    returning p.envelope
  ), forgotten as (
    delete from tutor.processed_events e using sent where e.event_id = sent.envelope -> 'meta' ->> 'eventId'
  )
  select count(*)::int into n from sent, lateral pgmq.send('tutor_ai_grading', sent.envelope);
  return n;
end
$$;
revoke all on function tutor.redrive_pending_ai_daily() from public, anon, authenticated, service_role;
grant execute on function tutor.redrive_pending_ai_daily() to qm_tutor;

select cron.schedule('ai-pending-redrive', '0 5 * * *',
  $$select set_config('qm.actor', 'system', true); select tutor.redrive_pending_ai_daily()$$);

-- The grader calls Bedrock outside any transaction (ADR-0047), so a crash after a grading call leaves its reservation
-- open. Bedrock may have charged it: the sweep settles a grading reservation at its reserved worst case, so the cap
-- stays true, and gives its answers back to the student's quota, because the retried request counts them again.
-- A question reservation is released as before.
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
  perform set_config('qm.actor', 'system', true);
  for r in select reservation_id, user_id, month, kind, units, amount_micros from tutor.reservations
           where status = 'reserved' and created_at < now() - interval '10 minutes' for update skip locked loop
    if r.kind = 'grading' then
      update tutor.usage_counters set spend_micros = spend_micros + r.amount_micros, graded = greatest(graded - r.units, 0)
      where user_id = r.user_id and period = 'month' and period_start = r.month;
      perform tutor.settle_spend(r.reservation_id, r.amount_micros);
    else
      perform tutor.release_spend(r.reservation_id);
    end if;
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function tutor.sweep_reservations() from public, anon, authenticated, service_role, qm_tutor;
