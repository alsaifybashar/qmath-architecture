-- Retention of the queues' dead letters and archives (events.md §2: dead-letter queues are kept 14 days). Their
-- messages carry a qmathUserId (CLAUDE.md §2.7). Each covered queue's DLQ loses messages older than 14 days and its
-- archive loses rows archived over 7 days ago, like the notifications archives (README §11.5 names no archive period).
-- Covered: every `<module>_events` / `<module>_config` queue pgmq lists, so a new one is covered, and the internal
-- queues named below. Notifications purges its own internal queues (email DLQ 30 days, D-08); a new internal queue must
-- be added here or get its own purge.
create or replace function platform.purge_event_queues()
returns table (queue text, dead_letters integer, archived integer)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  q text;
begin
  for q in select l.queue_name from pgmq.list_queues() l where l.queue_name ~ '^[a-z]+_(events|config)$'
                 or l.queue_name in ('exams_symbolic', 'exams_ai_requests', 'content_publish', 'billing_stripe')
               order by 1 loop
    queue := q;
    dead_letters := 0;
    if exists (select 1 from pgmq.list_queues() d where d.queue_name = q || '_dlq') then
      execute format('delete from pgmq.%I where enqueued_at < now() - interval ''14 days''', 'q_' || q || '_dlq');
      get diagnostics dead_letters = row_count;
    end if;
    execute format('delete from pgmq.%I where archived_at < now() - interval ''7 days''', 'a_' || q);
    get diagnostics archived = row_count;
    return next;
  end loop;
end
$$;
revoke all on function platform.purge_event_queues() from public, anon, authenticated, service_role;

select cron.schedule('event-queues-purge', '20 3 * * *', 'select platform.purge_event_queues()');
