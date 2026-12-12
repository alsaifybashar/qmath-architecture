begin;
select plan(4);

grant usage on schema extensions to qm_content, qm_profile;

select ok(exists (select 1 from pgmq.list_queues() where queue_name = 'content_publish')
      and exists (select 1 from pgmq.list_queues() where queue_name = 'content_publish_dlq'),
  'the publish queue and its dead-letter queue exist');

set local role qm_content;
select set_config('qm.actor', 'system', true);
select lives_ok($$select pgmq.send('content_publish', '{"jobId": "01JTESTJ0B0000000000000000"}'::jsonb)$$,
  'the content module can queue a publish job');
select is((select count(*)::int from pgmq.read('content_publish', 30, 10)), 1, 'and the publisher can read it');
reset role;

set local role qm_profile;
select throws_ok($$select pgmq.send('content_publish', '{"jobId": "01JTESTJ0B0000000000000001"}'::jsonb)$$,
  '42501', null, 'another module cannot queue a publish job');
reset role;

select * from finish();
rollback;
