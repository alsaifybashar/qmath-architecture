-- Internal job routes (api.md §1, README §7). pg_cron calls POST /api/internal/jobs/{job} on the student app through
-- one pg_net helper, signed like platform.trigger_consumers: `v1.<unix seconds>.<hex HMAC-SHA256(secret, "<job>.<unix
-- seconds>")>`, valid for 60 s, so the long-lived secret never lands in pg_net's request table. Without the Vault
-- secrets (`qmath_app_base_url`, `qmath_consumer_secret`) nothing is called. Admin-app jobs use Vercel Cron instead
-- (apps/admin/vercel.json), because the admin app is behind the IP allowlist.
create or replace function platform.call_job(p_job text)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  base_url text;
  secret text;
  ts text := extract(epoch from now())::bigint::text;
begin
  if p_job is null or p_job !~ '^[a-z][a-z0-9-]{0,62}$' then
    raise exception 'call_job: invalid job name %', p_job using errcode = '22023';
  end if;
  select decrypted_secret into base_url from vault.decrypted_secrets where name = 'qmath_app_base_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'qmath_consumer_secret';
  if base_url is null or secret is null then
    return null;
  end if;
  -- The route's maxDuration (60 s), so pg_net records the job's real status instead of a client timeout.
  return net.http_post(
    url := rtrim(base_url, '/') || '/api/internal/jobs/' || p_job,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer v1.' || ts || '.' || encode(extensions.hmac(p_job || '.' || ts, secret, 'sha256'), 'hex')
    ),
    timeout_milliseconds := 60000
  );
end
$$;

revoke all on function platform.call_job(text) from public;

-- content-publish also runs right after an enqueue (README §5.2): pg_net sends after the publishing transaction
-- commits, and sends nothing if it rolls back. A failed nudge never fails the publish: the 30 s schedule picks it up.
create or replace function platform.content_publish_enqueued()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform platform.call_job('content-publish');
  return null;
exception when others then
  raise warning 'content-publish nudge failed: %', sqlstate;
  return null;
end
$$;

revoke all on function platform.content_publish_enqueued() from public;

create trigger content_publish_call_job
  after insert on pgmq.q_content_publish
  for each statement execute function platform.content_publish_enqueued();

-- Queue drainers run only while their queue holds messages; the rest run on their README §7 schedule (UTC).
select cron.schedule('content-publish', '30 seconds',
  $$select platform.call_job('content-publish') where exists (select 1 from pgmq.q_content_publish)$$);
select cron.schedule('billing-stripe', '30 seconds',
  $$select platform.call_job('billing-stripe') where exists (select 1 from pgmq.q_billing_stripe)$$);
select cron.schedule('exam-autosubmit', '* * * * *', $$select platform.call_job('exam-autosubmit')$$);
select cron.schedule('queue-metrics', '*/5 * * * *', $$select platform.call_job('queue-metrics')$$);
-- After erasure-execute (:05), so an erasure every participant acknowledged is finalised within the hour.
select cron.schedule('gdpr-tracker-check', '15 * * * *', $$select platform.call_job('gdpr-tracker-check')$$);
select cron.schedule('analytics-daily-aggregate', '15 2 * * *', $$select platform.call_job('analytics-daily-aggregate')$$);
-- Hourly through the night: each run rebuilds up to 500 stale dashboards, stalest first (README §5.6).
select cron.schedule('adaptive-reconcile', '40 0-4 * * *', $$select platform.call_job('adaptive-reconcile')$$);
