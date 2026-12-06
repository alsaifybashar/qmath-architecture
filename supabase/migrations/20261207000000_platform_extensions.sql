-- Platform extensions used by every module (README §4.3, §4.4):
-- pgmq for per-consumer queues, pg_cron for scheduled jobs, pg_net for calls to consumer routes,
-- pgtap for the database tests in supabase/tests.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists pgmq;
create extension if not exists pgtap with schema extensions;
