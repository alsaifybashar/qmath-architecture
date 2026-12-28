begin;
select plan(42);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_column('adaptive', 'exam_summaries', 'per_topic', 'an exam summary keeps its points per topic');
select has_table('adaptive', t, format('adaptive.%s exists', t))
from unnest(array['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary', 'tier_projection',
                  'topic_items', 'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'adaptive' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the adaptive schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary',
     'tier_projection', 'topic_items']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'adaptive' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'adaptive' and table_name = t and column_name = 'created_at')
      or not exists (select 1 from information_schema.columns where table_schema = 'adaptive' and table_name = t and column_name = 'updated_at')),
  0, 'every adaptive table carries tenant_id, created_at and updated_at'
);
select is(
  (select count(*)::int from unnest(array['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'adaptive' and table_name = t
                     and column_name = 'class_id' and is_nullable = 'YES')),
  0, 'learner tables reserve a nullable class_id (C-01)'
);

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['adaptive_events', 'adaptive_events_dlq']) as q;
select is((select schedule from cron.job where jobname = 'adaptive-retention'), '15 5 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_adaptive', 'adaptive.purge_retention()', 'execute'), 'only cron runs the purge');

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- Fixtures for student B, as the module's system actor through its own role.
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
insert into adaptive.mastery (user_id, topic_id, course_id, mastery, attempts, correct, source_event_at)
values ('01J7AD0S00000000000000000B', '01J7AD0T00000000000000000A', '01J7AD0C00000000000000000A', 0.62, 5, 3, now());
insert into adaptive.exam_summaries (attempt_id, user_id, course_id, template_id, score, max_score, passed, final, graded_at)
values ('01J7AD0A00000000000000000B', '01J7AD0S00000000000000000B', '01J7AD0C00000000000000000A', '01J7AD0X00000000000000000A',
        14, 20, true, true, now());
insert into adaptive.habits (user_id, day, sessions, active_seconds) values ('01J7AD0S00000000000000000B', current_date, 2, 1800);
insert into adaptive.recommendations (recommendation_id, user_id, item_type, item_id, reason_code, rank)
values ('01J7AD0R00000000000000000B', '01J7AD0S00000000000000000B', 'lesson', '01J7AD0Y00000000000000000A', 'WEAK_TOPIC', 0);
insert into adaptive.dashboard_summary (user_id, current_streak, longest_streak) values ('01J7AD0S00000000000000000B', 2, 5);
insert into adaptive.tier_projection (user_id, tier, status, source_event_at)
values ('01J7AD0S00000000000000000B', 'premium', 'active', now());
insert into adaptive.topic_items (item_id, item_type, course_id, topic_ids, version)
values ('01J7AD0Y00000000000000000B', 'exercise', '01J7AD0C00000000000000000A', '{01J7AD0T00000000000000000A}', 1);
select lives_ok($$select count(*) from adaptive.read_events(1, 30, 5)$$, 'qm_adaptive reads its event queue');

select throws_ok(
  $$insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
    values ('01J7AD0S00000000000000000B', '01J7AD0T00000000000000000Z', '01J7AD0C00000000000000000A', 1.5, now())$$,
  '23514', null, 'mastery is between 0 and 1'
);
select throws_ok(
  $$insert into adaptive.tier_projection (user_id, tier, status, source_event_at)
    values ('01J7AD0S00000000000000000C', 'paid', 'active', now())$$,
  '23514', null, 'the tier copy uses the subscription.changed values'
);
select set_config('qm.actor', '', true);
reset role;

-- No other module role can read or write the adaptive schema.
create function pg_temp.denied(p_role text, p_sql text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(
  bool_and(pg_temp.denied(r, 'select 1 from adaptive.mastery limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from adaptive.tier_projection limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into adaptive.habits (user_id, day) values ('01J7AD0S00000000000000000B', current_date - 1)$$))
    and bool_and(pg_temp.denied(r, 'delete from adaptive.recommendations')),
  'no other module role can read or write adaptive tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_planner', 'qm_notifications',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A, then B, through the adaptive module role.
set local role qm_adaptive;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000A"}', true);
select is((select count(*)::int from adaptive.mastery), 0, 'student A sees no mastery of student B');
select is((select count(*)::int from adaptive.exam_summaries), 0, 'student A sees no exam summary of student B');
select is((select count(*)::int from adaptive.habits), 0, 'student A sees no habits of student B');
select is((select count(*)::int from adaptive.recommendations), 0, 'student A sees no recommendation of student B');
select is((select count(*)::int from adaptive.dashboard_summary), 0, 'student A sees no dashboard of student B');
select is((select count(*)::int from adaptive.tier_projection), 0, 'a student transaction does not see the tier copy');
select is((select count(*)::int from adaptive.topic_items), 0, 'a student transaction does not see the topic graph');
select is(pg_temp.affected($$update adaptive.recommendations set dismissed_at = now()$$), 0,
  'student A cannot dismiss student B''s recommendation');
select throws_ok(
  $$insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
    values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', '01J7AD0C00000000000000000A', 1, now())$$,
  '42501', null, 'student A cannot write their own mastery'
);
select throws_ok(
  $$insert into adaptive.tier_projection (user_id, tier, status, source_event_at)
    values ('01J7AD0S00000000000000000A', 'premium', 'active', now())$$,
  '42501', null, 'student A cannot grant themselves premium'
);
select throws_ok($$insert into adaptive.tombstones (user_id) values ('01J7AD0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');

select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000B"}', true);
select is((select mastery from adaptive.mastery), 0.6200::numeric(5, 4), 'student B reads their own mastery');
select is(pg_temp.affected($$update adaptive.recommendations set dismissed_at = now(), snoozed_until = now() + interval '7 days'$$), 1,
  'student B dismisses their own recommendation');
select throws_ok($$update adaptive.recommendations set rank = 99, item_id = '01J7AD0Y00000000000000000Z'$$, '42501', null,
  'student B cannot rewrite their recommendation');
select is(pg_temp.affected($$update adaptive.mastery set mastery = 1$$), 0, 'student B cannot raise their own mastery');
select is(pg_temp.affected($$delete from adaptive.exam_summaries$$), 0, 'student B cannot delete their exam history');
reset role;

-- Retention purge.
insert into adaptive.dashboard_summary (user_id) values ('01J7AD0S00000000000000000A');
insert into adaptive.tombstones (user_id) values ('01J7AD0S00000000000000000B');
select lives_ok($$select adaptive.purge_retention()$$, 'the purge runs');
select is(
  (select count(*)::int from adaptive.mastery) + (select count(*)::int from adaptive.exam_summaries)
  + (select count(*)::int from adaptive.habits) + (select count(*)::int from adaptive.recommendations)
  + (select count(*)::int from adaptive.tier_projection)
  + (select count(*)::int from adaptive.dashboard_summary where user_id = '01J7AD0S00000000000000000B'),
  0, 'a tombstoned user''s learner model is gone'
);
select is((select count(*)::int from adaptive.dashboard_summary where user_id = '01J7AD0S00000000000000000A'), 1,
  'other users keep their dashboard');
select is((select count(*)::int from adaptive.topic_items), 1, 'the topic graph holds no user data and stays');

select * from finish();
rollback;
