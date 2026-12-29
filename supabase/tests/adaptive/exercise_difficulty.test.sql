begin;
select plan(8);

select col_type_is('adaptive', 'topic_items', 'difficulty', 'text', 'an exercise can have a level');
select col_is_null('adaptive', 'topic_items', 'difficulty', 'which is empty until a publish gives one');
select col_not_null('adaptive', 'mastery', 'misses', 'a topic always has a run of misses');
select col_default_is('adaptive', 'mastery', 'misses', '0', 'which starts at 0');

grant usage on schema extensions to qm_adaptive;
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version, source_event_at, difficulty)
    values ('01J7AD0Y00000000000000000A', 'exercise', '01J7AD0C00000000000000000A', array['01J7AD0T00000000000000000A'], 1, now(), 'hard')$$,
  'a level of easy, medium or hard is stored'
);
select throws_ok(
  $$insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version, source_event_at, difficulty)
    values ('01J7AD0Y00000000000000000B', 'exercise', '01J7AD0C00000000000000000A', array['01J7AD0T00000000000000000A'], 1, now(), 'impossible')$$,
  '23514', null, 'any other level is refused'
);
select lives_ok(
  $$insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
    values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', '01J7AD0C00000000000000000A', 0.3, now())$$,
  'a mastery row starts with no misses'
);
select throws_ok(
  $$update adaptive.mastery set misses = -1$$, '23514', null, 'a run of misses cannot be negative'
);
reset role;

select * from finish();
rollback;
