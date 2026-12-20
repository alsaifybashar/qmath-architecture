-- D-05 (events.md §6.2, README §11.5): the gdpr-exports job zips finished exports (READY, +7 days) and, once the 7 days
-- have passed, deletes their Storage objects and marks them EXPIRED. Storage objects go through the Storage API, so
-- the job runs in the app; it is called only while there is work.
select cron.schedule('gdpr-exports', '* * * * *',
  $$select platform.call_job('gdpr-exports')
     where exists (select 1 from profile.dsr
                    where kind = 'export'
                      and ((status = 'PROCESSING' and participants <@ completed_participants)
                           or (status = 'READY' and expires_at <= now())))$$);

-- The nightly purge no longer marks exports EXPIRED: that is the job's, after it deleted the objects. Otherwise a
-- tracker marked here would keep its objects until the tracker itself is purged.
create or replace function profile.purge_retention()
returns void
language sql
security definer
set search_path = pg_catalog
as $$
  delete from profile.dsr where status in ('EXPIRED', 'FAILED', 'COMPLETED', 'CANCELLED')
    and updated_at < now() - interval '100 days';
  delete from profile.erased where erased_at < now() - interval '100 days';
$$;
revoke all on function profile.purge_retention() from public, anon, authenticated, service_role, qm_profile;
