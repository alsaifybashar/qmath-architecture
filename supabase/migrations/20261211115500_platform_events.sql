-- Retention of the event tables `platform.enable_events()` creates (events.md §2, §3, §6.1):
-- `processed_events` 7 days, published `outbox` rows 30 days, `tombstones` 35 days. Unpublished outbox rows are never
-- purged, so a dispatcher outage loses nothing.
create or replace function platform.purge_event_tables(
  p_processed interval default interval '7 days',
  p_outbox interval default interval '30 days',
  p_tombstones interval default interval '35 days'
)
returns table (module text, processed_events integer, outbox integer, tombstones integer)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  m text;
begin
  if p_processed < interval '7 days' or p_outbox < interval '30 days' or p_tombstones < interval '35 days' then
    raise exception 'purge_event_tables: windows below 7, 30 and 35 days are not allowed' using errcode = '22023';
  end if;
  for m in select e.module from platform.event_modules e order by e.module loop
    module := m;
    execute format('delete from %I.processed_events where processed_at < now() - $1', m) using p_processed;
    get diagnostics processed_events = row_count;
    execute format('delete from %I.outbox where published_at is not null and published_at < now() - $1', m) using p_outbox;
    get diagnostics outbox = row_count;
    execute format('delete from %I.tombstones where erased_at < now() - $1', m) using p_tombstones;
    get diagnostics tombstones = row_count;
    return next;
  end loop;
end
$$;

revoke all on function platform.purge_event_tables(interval, interval, interval) from public;

select cron.schedule('event-tables-purge', '15 3 * * *', 'select platform.purge_event_tables()');
