-- Platform extensions used by every module (README §4.3, §4.4):
-- pgmq for per-consumer queues, pg_cron for scheduled jobs, pg_net for calls to consumer routes.
-- pgTAP is not installed here: `supabase test db` installs it for the test run and removes it afterwards,
-- so test-only functions never reach the hosted projects and `supabase db lint` checks only our code.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists pgmq;
