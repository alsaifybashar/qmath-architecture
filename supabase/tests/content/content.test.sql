begin;
select plan(93);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, columns and RLS.
select has_table('content', t, format('content.%s exists', t))
from unnest(array['courses', 'items', 'item_versions', 'publish_jobs', 'progress', 'entitlements', 'outbox',
                  'processed_events', 'tombstones']) as t;
select ok(
  (select relrowsecurity from pg_class where oid = format('content.%s', t)::regclass),
  format('content.%s has RLS enabled', t)
)
from unnest(array['courses', 'items', 'item_versions', 'publish_jobs', 'progress', 'entitlements', 'outbox',
                  'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'content' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the content schema lacks RLS'
);
select has_column('content', t, 'tenant_id', format('content.%s carries tenant_id', t))
from unnest(array['courses', 'items', 'item_versions', 'publish_jobs', 'progress', 'entitlements']) as t;
select has_column('content', t, 'created_at', format('content.%s has created_at', t))
from unnest(array['courses', 'items', 'item_versions', 'publish_jobs', 'progress', 'entitlements']) as t;
select has_column('content', 'progress', 'user_id', 'progress is user-scoped');
select has_column('content', 'publish_jobs', 'expires_at', 'publish_jobs has a retention column');

-- Queues and jobs from the platform helpers, and this module's own purge job.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = 'content_events'), 'queue content_events exists');
select ok(exists (select 1 from pgmq.list_queues() where queue_name = 'content_events_dlq'), 'queue content_events_dlq exists');
select has_function('content', 'read_events', 'content.read_events exists');
select has_function('content', 'erase_outbox', array['text'], 'content.erase_outbox exists');
select is((select schedule from cron.job where jobname = 'content-publish-jobs-purge'), '30 3 * * *',
          'the publish-job purge runs nightly');

-- Fixtures (synthetic IDs).
insert into content.courses (id, slug, created_by)
values ('01J7E57C0000000000000000A0', 'algebra-1', '01J7E57E0000000000000000A0');
insert into content.items (id, course_id, item_type, created_by)
values ('01J7E57D0000000000000000A0', '01J7E57C0000000000000000A0', 'lesson', '01J7E57E0000000000000000A0'),
       ('01J7E57D0000000000000000B0', '01J7E57C0000000000000000A0', 'lesson', '01J7E57E0000000000000000A0'),
       ('01J7E57D0000000000000000C0', '01J7E57C0000000000000000A0', 'lesson', '01J7E57E0000000000000000A0');

-- Constraints.
select throws_ok(
  $$insert into content.item_versions (item_id, version, locale, status, author_id, reviewer_id, reviewed_at)
    values ('01J7E57D0000000000000000A0', 1, 'en', 'review', '01J7E57E0000000000000000A0', '01J7E57E0000000000000000A0', now())$$,
  '23514', null, 'a reviewer cannot be the author'
);
select throws_ok(
  $$insert into content.item_versions (item_id, version, locale, status, author_id)
    values ('01J7E57D0000000000000000A0', 1, 'en', 'approved', '01J7E57E0000000000000000A0')$$,
  '23514', null, 'an approved version needs a reviewer'
);
select throws_ok(
  $$insert into content.item_versions (item_id, version, locale, author_id)
    values ('01J7E57D0000000000000000A0', 1, 'de', '01J7E57E0000000000000000A0')$$,
  '23514', null, 'only en and sv locales are accepted'
);
select throws_ok(
  $$insert into content.items (id, item_type, created_by) values ('not-a-ulid', 'lesson', '01J7E57E0000000000000000A0')$$,
  '23514', null, 'item IDs must be ULIDs'
);
select throws_ok(
  $$insert into content.progress (user_id, lesson_id, course_id, status)
    values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000Z0', '01J7E57C0000000000000000A0', 'completed')$$,
  '23503', null, 'progress needs a lesson of a course'
);

grant usage on schema extensions to qm_content, qm_exams, qm_profile, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- The owning module role manages the CMS tables and publishes events.
set local role qm_content;
select lives_ok(
  $$insert into content.item_versions (item_id, version, locale, status, author_id, reviewer_id, reviewed_at)
    values ('01J7E57D0000000000000000A0', 1, 'en', 'review', '01J7E57E0000000000000000A0', '01J7E57E0000000000000000B0', now())$$,
  'qm_content writes item_versions'
);
select lives_ok(
  $$insert into content.publish_jobs (id, item_id, version, requested_by)
    values ('01J7E57F00000000000000000A', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0')$$,
  'qm_content writes publish_jobs'
);
select is((select count(*)::int from content.items), 3, 'qm_content reads items');
select lives_ok(
  $$insert into content.outbox (event_id, source, detail_type, envelope)
    values ('01J7E57G00000000000000000A', 'qmath.content', 'content.published',
      jsonb_build_object('source', 'qmath.content', 'detail-type', 'content.published',
        'meta', jsonb_build_object('eventId', '01J7E57G00000000000000000A', 'schemaVersion', 1,
          'occurredAt', '2026-12-01T10:00:00Z', 'correlationId', '01JTESTCORR000000000000000', 'tenantId', 'b2c'),
        'data', jsonb_build_object('itemType', 'lesson', 'itemId', '01J7E57D0000000000000000A0', 'version', 1)))$$,
  'qm_content publishes content.published through its outbox'
);
select throws_ok(
  $$insert into content.outbox (event_id, source, detail_type, envelope)
    values ('01J7E57G00000000000000000B', 'qmath.content', 'exam.graded',
      jsonb_build_object('source', 'qmath.content', 'detail-type', 'exam.graded',
        'meta', jsonb_build_object('eventId', '01J7E57G00000000000000000B'), 'data', '{}'::jsonb))$$,
  '42501', null, 'qm_content cannot publish an event it does not own'
);
reset role;

-- Student policies on progress: a student request carries qm:uid; nobody else's rows are visible or writable.
insert into content.progress (user_id, lesson_id, course_id, status, first_completed_at)
values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000A0', '01J7E57C0000000000000000A0', 'completed', now()),
       ('01J7E57A00000000000000000B', '01J7E57D0000000000000000A0', '01J7E57C0000000000000000A0', 'started', null);
insert into content.entitlements (user_id, tier) values
  ('01J7E57A00000000000000000A', 'premium'), ('01J7E57A00000000000000000B', 'free');

set local role qm_content;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000A"}', true);
select is((select array_agg(user_id) from content.progress), array['01J7E57A00000000000000000A'],
          'student A reads only their own progress');
select is((select array_agg(user_id) from content.entitlements), array['01J7E57A00000000000000000A'],
          'student A reads only their own entitlement');
select lives_ok(
  $$insert into content.progress (user_id, lesson_id, course_id, status)
    values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000B0', '01J7E57C0000000000000000A0', 'started')$$,
  'student A writes their own progress'
);
select throws_ok(
  $$insert into content.progress (user_id, lesson_id, course_id, status)
    values ('01J7E57A00000000000000000B', '01J7E57D0000000000000000B0', '01J7E57C0000000000000000A0', 'started')$$,
  '42501', null, 'student A cannot write progress for student B'
);
select is(
  pg_temp.affected($$update content.progress set time_spent_sec = 99 where user_id = '01J7E57A00000000000000000B'$$),
  0, 'student A cannot update student B progress'
);
select is(
  pg_temp.affected($$delete from content.progress where user_id = '01J7E57A00000000000000000B'$$),
  0, 'student A cannot delete student B progress'
);
select is(
  pg_temp.affected($$delete from content.progress where user_id = '01J7E57A00000000000000000A'$$),
  0, 'student A cannot delete their own progress either (no second lesson.completed)'
);
select lives_ok(
  $$update content.progress set first_completed_at = null, status = 'started'
    where user_id = '01J7E57A00000000000000000A' and lesson_id = '01J7E57D0000000000000000A0'$$,
  'student A may move a completed lesson back to started'
);
select isnt((select first_completed_at from content.progress where lesson_id = '01J7E57D0000000000000000A0'), null,
            'but the first completion time is kept');
select lives_ok(
  $$insert into content.progress (user_id, lesson_id, course_id, status, first_completed_at)
    values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000C0', '01J7E57C0000000000000000Z0', 'completed', '2001-01-01')$$,
  'a completed insert with a forged date and course is accepted'
);
select results_eq(
  $$select course_id, first_completed_at = now() from content.progress where lesson_id = '01J7E57D0000000000000000C0'$$,
  $$values ('01J7E57C0000000000000000A0'::text, true)$$,
  'and stored with the lesson''s course and the real completion time'
);
select throws_ok(
  $$update content.progress set user_id = '01J7E57A00000000000000000B' where user_id = '01J7E57A00000000000000000A'
    and lesson_id = '01J7E57D0000000000000000B0'$$,
  '42501', null, 'student A cannot hand their progress row to another student'
);
select throws_ok(
  $$insert into content.entitlements (user_id, tier) values ('01J7E57A00000000000000000C', 'premium')$$,
  '42501', null, 'a student request cannot write entitlements'
);
select is(
  pg_temp.affected($$update content.entitlements set tier = 'premium' where user_id = '01J7E57A00000000000000000A'$$),
  0, 'a student request cannot update even their own entitlement'
);

select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000B"}', true);
select is((select array_agg(user_id) from content.progress), array['01J7E57A00000000000000000B'],
          'student B reads only their own progress');
select is((select tier from content.entitlements), 'free', 'student B sees their own entitlement');

select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is((select count(*)::int from content.progress), 0, 'a token without qm:uid sees no progress');
select is((select count(*)::int from content.entitlements), 0, 'a token without qm:uid sees no entitlements');
select throws_ok(
  $$insert into content.progress (user_id, lesson_id, course_id, status)
    values ('01J7E57A00000000000000000A', '01J7E57D0000000000000000B0', '01J7E57C0000000000000000A0', 'started')$$,
  '42501', null, 'a token without qm:uid cannot write progress'
);

select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from content.progress), 0, 'a session with no claims and no system actor sees no progress');

-- System actor (consumers, erasure): every row, with an explicit marker.
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from content.progress), 4, 'the system actor reads all progress');
select lives_ok(
  $$update content.entitlements set tier = 'free', stripe_event_created = now() where user_id = '01J7E57A00000000000000000A'$$,
  'the system actor updates entitlements'
);
select is(
  pg_temp.affected($$delete from content.progress where user_id = '01J7E57A00000000000000000B'$$),
  1, 'the system actor erases a user''s progress'
);
select set_config('qm.actor', '', true);
reset role;

-- No other module role, no student role and no anonymous session has any access to the content schema.
select is(
  (select count(*)::int
   from pg_roles r, pg_class c
   where r.rolname like 'qm\_%' and r.rolname <> 'qm_content'
     and c.relnamespace = 'content'::regnamespace and c.relkind in ('r', 'p')
     and (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE'))),
  0, 'no other module role has any privilege on a content table'
);
select is(
  (select count(*)::int from pg_roles r where r.rolname like 'qm\_%' and r.rolname <> 'qm_content'
     and (has_schema_privilege(r.oid, 'content', 'USAGE')
          or has_function_privilege(r.oid, 'content.purge_expired()', 'execute')
          or has_function_privilege(r.oid, 'content.erase_outbox(text)', 'execute'))),
  0, 'no other module role can use the schema or call its functions'
);
select is(
  (select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'public']) g
   where has_schema_privilege(g, 'content', 'USAGE')),
  0, 'public, anon, authenticated and service_role have no access to the content schema'
);

set local role qm_exams;
select throws_ok($$select * from content.progress$$, '42501', null, 'qm_exams cannot read content.progress');
select throws_ok($$select * from content.entitlements$$, '42501', null, 'qm_exams cannot read content.entitlements');
select throws_ok($$select * from content.items$$, '42501', null, 'qm_exams cannot read content.items');
select throws_ok(
  $$insert into content.publish_jobs (id, item_id, version, requested_by)
    values ('01J7E57F00000000000000000B', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0')$$,
  '42501', null, 'qm_exams cannot write content.publish_jobs'
);
reset role;
set local role qm_profile;
select throws_ok($$select * from content.progress$$, '42501', null, 'qm_profile cannot read content.progress');
select throws_ok($$delete from content.entitlements$$, '42501', null, 'qm_profile cannot delete content.entitlements');
reset role;
set local role qm_admin;
select throws_ok($$select * from content.item_versions$$, '42501', null, 'qm_admin cannot read content.item_versions');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7E57A00000000000000000A"}', true);
select throws_ok($$select * from content.progress$$, '42501', null, 'a student session cannot read content.progress directly');
select throws_ok($$select * from content.entitlements$$, '42501', null, 'a student session cannot read content.entitlements directly');
reset role;
set local role anon;
select throws_ok($$select * from content.progress$$, '42501', null, 'an anonymous session cannot read content.progress');
reset role;

-- Own-module guards: no truncate, no reference or trigger rights for the module role.
select ok(
  not has_table_privilege('qm_content', 'content.progress', 'TRUNCATE')
    and not has_table_privilege('qm_content', 'content.progress', 'REFERENCES'),
  'qm_content has no TRUNCATE or REFERENCES on student data'
);
select ok(not has_table_privilege('qm_content', 'content.outbox', 'SELECT'), 'qm_content can only insert into the outbox');

-- Retention purge of the module's own rows.
insert into content.publish_jobs (id, item_id, version, requested_by, status, expires_at) values
  ('01J7E57F000000000000000010', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0', 'succeeded', now() - interval '1 day'),
  ('01J7E57F000000000000000011', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0', 'failed', now() - interval '1 day'),
  ('01J7E57F000000000000000012', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0', 'running', now() - interval '1 day'),
  ('01J7E57F000000000000000013', '01J7E57D0000000000000000A0', 1, '01J7E57E0000000000000000B0', 'succeeded', now() + interval '1 day');
select is(content.purge_expired(), 2, 'the purge removes expired finished jobs');
select is(
  (select array_agg(id order by id) from content.publish_jobs where id >= '01J7E57F000000000000000010'),
  array['01J7E57F000000000000000012', '01J7E57F000000000000000013'],
  'a running job and an unexpired job are kept'
);
select is(content.purge_expired(), 0, 'the purge is idempotent');
select is(
  (select expires_at - created_at from content.publish_jobs where id = '01J7E57F00000000000000000A'),
  interval '90 days', 'publish jobs default to 90 days of retention'
);
set local role qm_content;
select throws_ok($$select content.purge_expired()$$, '42501', null, 'the module role cannot run the purge');
reset role;

-- The platform purge covers the event tables of this module.
insert into content.processed_events (event_id, processed_at) values ('01J7E57H000000000000000009', now() - interval '8 days');
select ok((select sum(processed_events) from platform.purge_event_tables()) >= 1, 'platform purge covers content.processed_events');
select is((select count(*)::int from content.processed_events where event_id = '01J7E57H000000000000000009'), 0,
          'old content.processed_events rows are purged');

select * from finish();
rollback;
