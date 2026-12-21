-- D-05 (events.md §6.2, README §11.5): the gdpr-exports job zips finished exports (READY, +7 days) and, once the 7 days
-- have passed, deletes their Storage objects and marks them EXPIRED. An export still unfinished 7 days after the
-- request loses its parts and is FAILED. Storage objects go through the Storage API, so the job runs in the app; it
-- is called only while there is work. A user whose erasure has started gets no archive.
select cron.schedule('gdpr-exports', '* * * * *',
  $$select platform.call_job('gdpr-exports')
     where exists (select 1 from profile.dsr d
                    where kind = 'export'
                      and ((status = 'PROCESSING' and participants <@ completed_participants
                            and not exists (select 1 from profile.dsr e where e.user_id = d.user_id and e.kind = 'erasure'
                                              and e.status in ('IN_PROGRESS', 'COMPLETED')))
                           or (status = 'READY' and expires_at <= now())
                           or (status in ('PENDING', 'PROCESSING') and created_at < now() - interval '7 days')))$$);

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
