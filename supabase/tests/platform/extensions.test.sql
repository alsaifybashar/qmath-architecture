begin;
select plan(7);

select has_extension('pg_cron', 'pg_cron is installed');
select has_extension('pg_net', 'pg_net is installed');
select has_extension('pgmq', 'pgmq is installed');
select has_extension('pgtap', 'pgtap is installed');

select has_schema('cron', 'pg_cron schema exists');
select has_schema('pgmq', 'pgmq schema exists');

select is(
  (select setting from pg_settings where name = 'TimeZone'),
  'UTC',
  'the database runs in UTC, as pg_cron schedules assume (README §7)'
);

select * from finish();
rollback;
