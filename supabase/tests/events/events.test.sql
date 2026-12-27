begin;
select plan(58);

create function pg_temp.env(p_module text, p_type text, p_id text, p_data jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'source', 'qmath.' || p_module,
    'detail-type', p_type,
    'meta', jsonb_build_object('eventId', p_id, 'schemaVersion', 1, 'occurredAt', '2026-12-01T10:00:00Z',
                               'correlationId', '01JTESTCORR000000000000000', 'producer', p_module, 'tenantId', 'b2c'),
    'data', p_data
  )
$$;
create function pg_temp.graded(p_id text, p_final boolean) returns jsonb language sql as $$
  select pg_temp.env('exams', 'exam.graded', p_id,
    jsonb_build_object('attemptId', '01JTESTATTEMPT0000000000' || right(p_id, 2), 'userId', '01JTESTUSER00000000000000A', 'final', p_final))
$$;
create function pg_temp.depth(p_queue text) returns integer language sql as $$
  select queue_length::int from pgmq.metrics(p_queue)
$$;

-- Platform objects from the migration.
select has_table('platform', 'subscriptions', 'platform.subscriptions exists');
select has_table('platform', 'event_producers', 'platform.event_producers exists');
select is(
  (select filter from platform.subscriptions where detail_type = 'exam.graded' and queue = 'notifications_events'),
  '{"data": {"final": true}}'::jsonb,
  'notifications receives exam.graded only when final (events.md §3)'
);
select is((select count(distinct queue)::int from platform.subscriptions), 12, 'subscriptions cover the 12 consumer queues');
select is(
  (select count(*)::int from platform.subscriptions s
   where not exists (select 1 from platform.event_producers p where p.detail_type = s.detail_type)),
  0,
  'every subscribed detail-type has a producer'
);
select is(
  (select count(*)::int from pgmq.list_queues() q
   where q.queue_name not like '%\_dlq'
     and not exists (select 1 from pgmq.list_queues() d where d.queue_name = q.queue_name || '_dlq')),
  0, 'every consumer queue has a dead-letter queue'
);
select is((select schedule from cron.job where jobname = 'outbox-dispatch'), '10 seconds', 'outbox-dispatch runs every 10 s');
select is((select schedule from cron.job where jobname = 'consumer-drain'), '30 seconds', 'consumer-drain runs every 30 s');

-- Queue privileges: a module role touches only its own queue, archive and dead-letter tables.
select is(
  (select count(*)::int
   from pg_roles r, pg_class c
   where r.rolname like 'qm\_%' and c.relnamespace = 'pgmq'::regnamespace and c.relkind = 'r'
     and c.relname ~ '^[qa]_'
     and split_part(substr(c.relname, 3), '_', 1) <> substr(r.rolname, 4)
     and not (r.rolname = 'qm_admin_consumer' and split_part(substr(c.relname, 3), '_', 1) = 'admin')
     and (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE'))),
  0,
  'no module role has any privilege on another module queue, archive or dead-letter table'
);
select is(
  (select count(*)::int from unnest(array['anon', 'authenticated', 'public']) g where has_schema_privilege(g, 'pgmq', 'USAGE')),
  0,
  'anon, authenticated and public cannot use the pgmq schema'
);

-- enable_events is idempotent and creates RLS-protected, source-checked tables.
select lives_ok(
  $$select platform.enable_events('exams'); select platform.enable_events('exams');
    select platform.enable_events('analytics'); select platform.enable_events('profile');
    select platform.enable_events('tutor')$$,
  'enable_events can run twice for a module'
);
select ok((select relrowsecurity from pg_class where oid = 'exams.outbox'::regclass), 'the outbox has RLS enabled');
select has_column('exams', 'tombstones', 'tenant_id', 'tombstones carry tenant_id');
select throws_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000X', 'qmath.profile', 'exam.graded',
            jsonb_set(pg_temp.graded('01JTESTEVENT0000000000000X', true), '{source}', '"qmath.profile"'))$$,
  '23514', null,
  'an outbox rejects events from another source'
);

grant usage on schema extensions to qm_exams, qm_profile, qm_analytics, qm_tutor;

set local role qm_exams;
select lives_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000A', 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTEVENT0000000000000A', false)),
           ('01JTESTEVENT0000000000000B', 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTEVENT0000000000000B', true))$$,
  'the module role writes its own outbox'
);
select throws_ok($$update exams.outbox set published_at = now()$$, '42501', null, 'the module role cannot update the outbox');
select throws_ok($$select * from exams.outbox$$, '42501', null, 'the module role cannot read the outbox back');
reset role;

set local role qm_tutor;
select throws_ok(
  $$insert into tutor.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000F', 'qmath.tutor', 'subscription.changed',
            pg_temp.env('tutor', 'subscription.changed', '01JTESTEVENT0000000000000F', '{}'))$$,
  '42501', null,
  'a module cannot publish a detail-type it does not own (no forged subscription.changed)'
);
reset role;

set local role qm_profile;
select throws_ok(
  $$insert into exams.outbox (event_id, source, detail_type, envelope)
    values ('01JTESTEVENT0000000000000Y', 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTEVENT0000000000000Y', true))$$,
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

-- Only the finished island is a notification; analytics gets every level (ADR-0059).
select platform.enable_events('gamification');
insert into gamification.outbox (event_id, source, detail_type, envelope)
select '01JTESTLEVE' || level || '0000000000000A', 'qmath.gamification', 'city.level.changed',
       pg_temp.env('gamification', 'city.level.changed', '01JTESTLEVE' || level || '0000000000000A',
                   jsonb_build_object('userId', '01JTESTUSER00000000000000C', 'previousLevel', level - 1, 'level', level))
from generate_series(2, 7) as level;
do $$ begin perform platform.dispatch_outbox(); end $$;
select is(
  (select array_agg(message -> 'data' ->> 'level') from pgmq.q_notifications_events where message ->> 'detail-type' = 'city.level.changed'),
  array['7'], 'notifications hears of level 7 and of no other level');
select is(
  (select count(*)::int from pgmq.q_analytics_events where message ->> 'detail-type' = 'city.level.changed'), 6, 'analytics hears of every level');
delete from pgmq.q_analytics_events where message ->> 'detail-type' = 'city.level.changed';

-- A failing dispatch loses nothing: the transaction rolls back and the row is published by the next run.
insert into exams.outbox (event_id, source, detail_type, envelope)
values ('01JTESTEVENT0000000000000C', 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTEVENT0000000000000C', false));
insert into platform.subscriptions (detail_type, queue) values ('exam.graded', 'missing_events');
select throws_ok($$select platform.dispatch_outbox()$$, null, null, 'the dispatcher fails when a queue is missing');
select is((select count(*)::int from exams.outbox where published_at is null), 1, 'the row stays unpublished after a failed run');
delete from platform.subscriptions where queue = 'missing_events';
select is(platform.dispatch_outbox(), 1, 'the next run publishes it');
select is(pg_temp.depth('analytics_events'), 3, 'the event arrives once');

-- Consumers: idempotency table, then reads, dead-lettering and isolation. Consumers run as the system actor.
set local role qm_analytics;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTVSER00000000000000S"}', true);
select throws_ok($$insert into analytics.processed_events (event_id) values ('01JTESTEVENT0000000000000Z')$$, '42501', null,
  'a request with student claims cannot mark an event as processed');
select throws_ok($$insert into analytics.tombstones (user_id) values ('01JTESTVSER00000000000000T')$$, '42501', null,
  'or tombstone a user');
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into analytics.processed_events (event_id) values ('01JTESTEVENT0000000000000A') on conflict do nothing;
    insert into analytics.processed_events (event_id) values ('01JTESTEVENT0000000000000A') on conflict do nothing$$,
  'recording a processed event twice is a no-op'
);
select is((select count(*)::int from analytics.processed_events), 1, 'a duplicate delivery is suppressed by event id');
select set_config('qm.actor', '', true);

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
select throws_ok($$select pgmq.send('profile_events', '{}'::jsonb)$$, '42501', null, 'a module cannot send to another module queue');
select throws_ok($$select platform.dispatch_outbox()$$, '42501', null, 'a module cannot run the dispatcher');
reset role;

-- The tutor's AI-grading queue dead-letters too, and read_events stays inside its module.
do $$ begin perform pgmq.send('tutor_ai_grading', '{"x": 1}'::jsonb); end $$;
set local role qm_tutor;
do $$ begin for i in 1..5 loop perform tutor.read_events(10, 0, 5, 'tutor_ai_grading'); end loop; end $$;
select is((select count(*)::int from tutor.read_events(10, 0, 5, 'tutor_ai_grading')), 0, 'the sixth read of tutor_ai_grading delivers nothing');
select throws_ok($$select * from tutor.read_events(10, 0, 5, 'exams_events')$$, '42501', null, 'read_events refuses another module queue');
reset role;
select is(pg_temp.depth('tutor_ai_grading_dlq'), 1, 'tutor_ai_grading dead-letters after five reads');

-- Erasure of outbox rows.
set local role qm_profile;
select throws_ok($$select exams.erase_outbox('01JTESTUSER00000000000000A')$$, '42501', null, 'another module cannot erase the exams outbox');
reset role;
set local role qm_exams;
select is(exams.erase_outbox('01JTESTUSER00000000000000A'), 3, 'a module erases its own outbox rows for a user');
reset role;

-- Replay (re-insert one published row; the erase above removed them).
insert into exams.outbox (event_id, source, detail_type, envelope, published_at)
values ('01JTESTEVENT0000000000000R', 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTEVENT0000000000000R', true), now());
select is(
  platform.replay_outbox('exams', array['planner_events'], '-infinity', 'infinity', 'rb07-test'),
  1,
  'replay re-enqueues the published rows to the chosen queue'
);
select is(
  (select count(*)::int from pgmq.q_planner_events where headers ->> 'replay-name' = 'rb07-test'),
  1,
  'replayed messages carry replay-name'
);
select throws_ok(
  $$select platform.replay_outbox('exams', array['planner_events'], '-infinity', 'infinity', '')$$,
  'P0001', null, 'a replay needs a name'
);
select throws_ok(
  $$select platform.replay_outbox('no_such_module', array['planner_events'], '-infinity', 'infinity', 'x')$$,
  'P0001', null, 'a replay needs the module outbox'
);

-- Fair share: a backlog in one outbox does not starve another module.
insert into exams.outbox (event_id, source, detail_type, envelope)
select '01JTESTBACKLOG00000000000' || g, 'qmath.exams', 'exam.graded', pg_temp.graded('01JTESTBACKLOG00000000000' || g, false)
from generate_series(1, 6) g;
insert into profile.outbox (event_id, source, detail_type, envelope)
values ('01JTESTEVENT0000000000000P', 'qmath.profile', 'user.created',
        pg_temp.env('profile', 'user.created', '01JTESTEVENT0000000000000P', '{"userId": "01JTESTUSER00000000000000B"}'));
do $$ begin perform platform.dispatch_outbox(4); end $$;
select isnt(
  (select published_at from profile.outbox where event_id = '01JTESTEVENT0000000000000P'),
  null,
  'a profile event is dispatched while exams has a backlog larger than the run budget'
);

-- Consumer trigger: nothing without Vault secrets, and the secret never reaches pg_net's request table.
select is(platform.trigger_consumers(), 0, 'without the Vault secrets no consumer is called');
do $$ begin
  perform vault.create_secret('https://app.example', 'qmath_app_base_url');
  perform vault.create_secret('test-consumer-secret-0123456789', 'qmath_consumer_secret');
end $$;
select cmp_ok(platform.trigger_consumers(), '>', 0, 'with the secrets, modules with messages are called');
select is(
  (select count(*)::int from net.http_request_queue where headers::text like '%test-consumer-secret-0123456789%'),
  0,
  'the consumer secret is never written to pg_net requests'
);
select ok(
  (select bool_and(headers ->> 'authorization' ~ '^Bearer v1\.[0-9]+\.[0-9a-f]{64}$')
   from net.http_request_queue where url like 'https://app.example/api/internal/consumers/%'),
  'consumer calls carry a timestamped HMAC bearer'
);

select * from finish();
rollback;
