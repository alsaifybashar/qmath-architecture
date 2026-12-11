begin;
select plan(12);

grant usage on schema extensions to qm_exams;
select platform.enable_events('exams');
select platform.enable_events('analytics');

insert into exams.processed_events (event_id, processed_at) values
  ('01JTESTOLD0000000000000001', now() - interval '8 days'),
  ('01JTESTNEW0000000000000001', now() - interval '6 days');
insert into analytics.processed_events (event_id, processed_at) values
  ('01JTESTOLD0000000000000002', now() - interval '30 days');
insert into exams.tombstones (user_id, erased_at) values
  ('01JTESTUSEROLD000000000001', now() - interval '36 days'),
  ('01JTESTUSERNEW000000000001', now() - interval '34 days');

-- Outbox rows go in through the producer check; ages are set afterwards.
create function pg_temp.env(p_id text) returns jsonb language sql as $$
  select jsonb_build_object('source', 'qmath.exams', 'detail-type', 'exam.graded',
    'meta', jsonb_build_object('eventId', p_id, 'schemaVersion', 1, 'occurredAt', '2026-12-01T10:00:00Z',
                               'correlationId', '01JTESTCORR000000000000000', 'tenantId', 'b2c'),
    'data', jsonb_build_object('userId', '01JTESTUSER00000000000000A', 'final', true))
$$;
insert into exams.outbox (event_id, source, detail_type, envelope)
select id, 'qmath.exams', 'exam.graded', pg_temp.env(id)
from unnest(array['01JTESTOBOLDPUB00000000001', '01JTESTOBNEWPUB00000000001', '01JTESTOBOLDUNP00000000001']) as id;
update exams.outbox set created_at = now() - interval '40 days', published_at = now() - interval '31 days' where event_id = '01JTESTOBOLDPUB00000000001';
update exams.outbox set created_at = now() - interval '20 days', published_at = now() - interval '20 days' where event_id = '01JTESTOBNEWPUB00000000001';
update exams.outbox set created_at = now() - interval '40 days' where event_id = '01JTESTOBOLDUNP00000000001';

select ok((select sum(processed_events) from platform.purge_event_tables()) >= 2, 'the purge runs over every module');
select is((select count(*)::int from exams.processed_events where event_id like '01JTEST%'), 1, 'processed events: only the 6-day-old row is kept');
select is((select count(*)::int from analytics.processed_events where event_id like '01JTEST%'), 0, 'processed events past 7 days are purged in every module');
select is((select array_agg(event_id order by event_id) from exams.outbox where event_id like '01JTESTOB%'),
          array['01JTESTOBNEWPUB00000000001', '01JTESTOBOLDUNP00000000001'], 'outbox: published rows past 30 days go, unpublished rows stay');
select is((select array_agg(user_id) from exams.tombstones where user_id like '01JTESTUSER%'), array['01JTESTUSERNEW000000000001'], 'tombstones past 35 days are purged');
select throws_ok($$select platform.purge_event_tables(interval '1 day')$$, '22023', null, 'a processed-events window under 7 days is refused');
select throws_ok($$select platform.purge_event_tables(interval '7 days', interval '1 day')$$, '22023', null, 'an outbox window under 30 days is refused');
select is((select schedule from cron.job where jobname = 'event-tables-purge'), '15 3 * * *', 'the purge runs nightly');

set local role qm_exams;
select throws_ok($$select platform.purge_event_tables()$$, '42501', null, 'module roles cannot run the purge');
reset role;
select ok(not has_function_privilege('authenticated', 'platform.purge_event_tables(interval, interval, interval)', 'execute'), 'authenticated cannot run the purge');
select ok(not has_function_privilege('anon', 'platform.purge_event_tables(interval, interval, interval)', 'execute'), 'anon cannot run the purge');
select ok(not has_function_privilege('service_role', 'platform.purge_event_tables(interval, interval, interval)', 'execute'), 'service_role cannot run the purge');

select * from finish();
rollback;
