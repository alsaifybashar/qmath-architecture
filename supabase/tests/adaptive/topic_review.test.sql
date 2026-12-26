begin;
select plan(13);

select has_table('adaptive', 'topic_reviews', 'adaptive.topic_reviews exists');
select has_column('adaptive', 'topic_reviews', c, format('it has %s', c))
from unnest(array['tenant_id', 'class_id', 'created_at', 'updated_at']) as c;
select policies_are('adaptive', 'topic_reviews', array['topic_reviews_system', 'topic_reviews_own_read']);
select ok((select relrowsecurity from pg_class where oid = 'adaptive.topic_reviews'::regclass), 'RLS is on');

grant usage on schema extensions to qm_adaptive, qm_exams;
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
insert into adaptive.topic_reviews (user_id, topic_id, review_days, last_practice_at)
values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', 5, now()), ('01J7AD0S00000000000000000B', '01J7AD0T00000000000000000A', 14, now());
select throws_ok('update adaptive.topic_reviews set review_days = 61', '23514', null, 'an interval is at most 60 days');

select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000A"}', true);
update adaptive.topic_reviews set review_days = 60;
select results_eq('select user_id, review_days::int from adaptive.topic_reviews', $$values ('01J7AD0S00000000000000000A', 5)$$,
  'a student reads only their own review and cannot put it off');
select throws_ok(
  $$insert into adaptive.topic_reviews (user_id, topic_id) values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000B')$$,
  '42501', null, 'a student cannot write their own rows'
);
reset role;

set local role qm_exams;
select throws_ok('select 1 from adaptive.topic_reviews', '42501', null, 'another module role cannot read it');
reset role;

insert into adaptive.tombstones (user_id) values ('01J7AD0S00000000000000000B');
select adaptive.purge_retention();
select results_eq('select user_id from adaptive.topic_reviews', array['01J7AD0S00000000000000000A'], 'the purge deletes the rows of a tombstoned user only');
select ok(not has_function_privilege('qm_adaptive', 'adaptive.purge_retention()', 'execute'), 'still only cron runs the purge');

select * from finish();
rollback;
