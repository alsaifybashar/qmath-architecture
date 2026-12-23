begin;
select plan(4);

select is(
  (select array_agg(queue order by queue) from platform.subscriptions where detail_type = 'content.unpublished'),
  array['adaptive_events', 'exams_events'],
  'the dispatcher delivers content.unpublished to every consumer in events.md §3');

-- The running version inserts without the new columns until the new one is deployed.
insert into adaptive.topic_items (item_id, item_type, course_id, version)
values ('01JTESTADPVNPVB00000000001', 'lesson', '01JTESTADPVNPVB0000000000C', 3);
select is((select unpublished_at from adaptive.topic_items where item_id = '01JTESTADPVNPVB00000000001'), null, 'an item starts published');
select ok((select source_event_at < '2000-01-01' from adaptive.topic_items where item_id = '01JTESTADPVNPVB00000000001'),
  'the next content event applies to a row from before the migration');

select set_config('qm.actor', 'system', true);
set local role qm_adaptive;
update adaptive.topic_items set unpublished_at = now(), source_event_at = now() where item_id = '01JTESTADPVNPVB00000000001';
reset role;
select isnt((select unpublished_at from adaptive.topic_items where item_id = '01JTESTADPVNPVB00000000001'), null, 'qm_adaptive marks an item unpublished');

select * from finish();
rollback;
