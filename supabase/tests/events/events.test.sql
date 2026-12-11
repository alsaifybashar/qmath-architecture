begin;
select plan(38);

create function pg_temp.envelope(p_id text, p_final boolean) returns jsonb language sql as $$
  select jsonb_build_object(
    'source', 'qmath.exams',
    'detail-type', 'exam.graded',
    'meta', jsonb_build_object('eventId', p_id, 'schemaVersion', 1, 'occurredAt', '2026-12-01T10:00:00Z',
                               'correlationId', '01JTESTCORR000000000000000', 'producer', 'exams', 'tenantId', 'b2c'),
    'data', jsonb_build_object('attemptId', '01JTESTATTEMPT0000000000' || right(p_id, 2),
                               'userId', '01JTESTUSER00000000000000A', 'final', p_final)
  )
$$;
create function pg_temp.depth(p_queue text) returns integer language sql as $$
  select queue_length::int from pgmq.metrics(p_queue)
$$;

-- Platform objects from the migration.
select has_table('platform', 'subscriptions', 'platform.subscriptions exists');
select has_table('platform', 'event_modules', 'platform.event_modules exists');
select is(
  (select filter from platform.subscriptions where detail_type = 'exam.graded' and queue = 'notifications_events'),
  '{"data": {"final": true}}'::jsonb,
  'notifications receives exam.graded only when final (events.md §3)'
);
select is((select count(distinct queue)::int from platform.subscriptions), 12, 'subscriptions cover the 12 consumer queues');
select is((select count(*)::int from pgmq.list_queues()), 24, 'every consumer queue has a dead-letter queue');
select is((select schedule from cron.job where jobname = 'outbox-dispatch'), '10 seconds', 'outbox-dispatch runs every 10 s');
select is((select schedule from cron.job where jobname = 'consumer-drain'), '30 seconds', 'consumer-drain runs every 30 s');

-- enable_events is idempotent and creates RLS-protected, source-checked tables.
select lives_ok(
  $$select platform.enable_events('exams'); select platform.enable_events('exams');
    select platform.enable_events('analytics'); select platform.enable_events('profile')$$,
  'enable_events can run twice for a module'
);
select ok((select relrowsecurity from pg_class where oid = 'exams.outbox'::regclass), 'the outbox has RLS enabled');
select throws_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000X', 'qmath.profile', 'exam.graded',
            jsonb_set(pg_temp.envelope('01JTESTEVENT0000000000000X', true), '{source}', '"qmath.profile"'))$$,
  '23514', null,
  'an outbox rejects events from another source'
);

grant usage on schema extensions to qm_exams, qm_profile, qm_analytics;

set local role qm_exams;
select lives_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000A', 'qmath.exams', 'exam.graded', pg_temp.envelope('01JTESTEVENT0000000000000A', false)),
           ('01JTESTEVENT0000000000000B', 'qmath.exams', 'exam.graded', pg_temp.envelope('01JTESTEVENT0000000000000B', true))$$,
  'the module role writes its own outbox'
);
select throws_ok($$update exams.outbox set published_at = now()$$, '42501', null, 'the module role cannot update the outbox');
reset role;

set local role qm_profile;
select throws_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000Y', 'qmath.exams', 'exam.graded', pg_temp.envelope('01JTESTEVENT0000000000000Y', true))$$,
  '42501', null,
  'another module role cannot write the outbox'
);
reset role;

-- Fan-out.
select is(platform.dispatch_outbox(), 2, 'the dispatcher publishes both rows');
select is(pg_temp.depth('analytics_events'), 2, 'analytics receives every exam.graded');
select is(pg_temp.depth('notifications_events'), 1, 'notifications receives only the final exam.graded');
select is(pg_temp.depth('tutor_events'), 0, 'an unsubscribed queue receives nothing');
select is((select count(*)::int from exams.outbox where published_at is null), 0, 'published rows are marked');
select is(platform.dispatch_outbox(), 0, 'a second run publishes nothing');
select is(pg_temp.depth('analytics_events'), 2, 'no duplicate on a second run');

-- A failing dispatch loses nothing: the transaction rolls back and the row is published by the next run.
insert into exams.outbox (event_id, source, detail_type, envelope)
values ('01JTESTEVENT0000000000000C', 'qmath.exams', 'exam.graded', pg_temp.envelope('01JTESTEVENT0000000000000C', false));
insert into platform.subscriptions (detail_type, queue) values ('exam.graded', 'missing_events');
select throws_ok($$select platform.dispatch_outbox()$$, null, null, 'the dispatcher fails when a queue is missing');
select is((select count(*)::int from exams.outbox where published_at is null), 1, 'the row stays unpublished after a failed run');
delete from platform.subscriptions where queue = 'missing_events';
select is(platform.dispatch_outbox(), 1, 'the next run publishes it');
select is(pg_temp.depth('analytics_events'), 3, 'the event arrives once');

-- Consumers: idempotency table, then reads, dead-lettering and isolation.
set local role qm_analytics;
select lives_ok(
  $$insert into analytics.processed_events (event_id) values ('01JTESTEVENT0000000000000A') on conflict do nothing;
    insert into analytics.processed_events (event_id) values ('01JTESTEVENT0000000000000A') on conflict do nothing$$,
  'recording a processed event twice is a no-op'
);
select is((select count(*)::int from analytics.processed_events), 1, 'a duplicate delivery is suppressed by event id');

do $$ begin for i in 1..4 loop perform analytics.read_events(10, 0); end loop; end $$;
select is((select count(*)::int from analytics.read_events(10, 0)), 3, 'the fifth read still delivers');
select is((select count(*)::int from analytics.read_events(10, 0)), 0, 'the sixth read delivers nothing');
reset role;
select is(pg_temp.depth('analytics_events_dlq'), 3, 'messages read more than five times move to the dead-letter queue');
select is(pg_temp.depth('analytics_events'), 0, 'and leave the consumer queue');
select is(
  (select count(*)::int from pgmq.q_analytics_events_dlq where (headers ->> 'dlq-read-ct')::int = 6),
  3,
  'dead letters record the read count'
);

set local role qm_analytics;
select throws_ok($$select * from pgmq.read('profile_events', 30, 1)$$, '42501', null, 'a module cannot read another module queue');
select throws_ok($$select platform.dispatch_outbox()$$, '42501', null, 'a module cannot run the dispatcher');
reset role;

-- Replay.
select is(
  platform.replay_outbox('exams', array['planner_events'], '-infinity', 'infinity', 'rb07-test'),
  3,
  'replay re-enqueues the published rows to the chosen queue'
);
select is(
  (select count(*)::int from pgmq.q_planner_events where headers ->> 'replay-name' = 'rb07-test'),
  3,
  'replayed messages carry replay-name'
);
select throws_ok(
  $$select platform.replay_outbox('exams', array['planner_events'], '-infinity', 'infinity', '')$$,
  'P0001', null, 'a replay needs a name'
);
select throws_ok(
  $$select platform.replay_outbox('billing', array['planner_events'], '-infinity', 'infinity', 'x')$$,
  'P0001', null, 'a replay needs the module outbox'
);

select is(platform.trigger_consumers(), 0, 'without the Vault secrets no consumer is called');

select * from finish();
rollback;
