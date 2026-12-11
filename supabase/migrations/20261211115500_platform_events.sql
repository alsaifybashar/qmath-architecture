-- events.md §2: consumer idempotency rows (`<module>.processed_events`) are kept 7 days. Outbox, tombstone and
-- dead-letter retention belong to the nightly `retention-sweep` (README §11.5).
create or replace function platform.purge_processed_events(p_keep interval default interval '7 days')
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  m text;
  n integer;
  total integer := 0;
begin
  if p_keep < interval '7 days' then
    raise exception 'purge_processed_events: keep at least 7 days' using errcode = '22023';
  end if;
  for m in select module from platform.event_modules order by module loop
    execute format('delete from %I.processed_events where processed_at < now() - $1', m) using p_keep;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end
$$;

revoke all on function platform.purge_processed_events(interval) from public;

select cron.schedule('processed-events-purge', '15 3 * * *', 'select platform.purge_processed_events()');
