begin;
select plan(17);
-- pgTAP lives in extensions; the grant is rolled back with the test.
grant usage on schema extensions to qm_content_premium_reader;

select results_eq(
  $$select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'content-premium'$$,
  $$values (false, 5242880::bigint, array['application/json'])$$,
  'content-premium is private, with a size and MIME limit'
);
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename in ('objects', 'buckets')
     and roles && array['anon', 'authenticated', 'public']::name[]),
  0, 'still no anon or authenticated policy on Storage'
);
select is(
  (select array_agg(cmd::text order by tablename) from pg_policies
    where schemaname = 'storage' and roles @> array['qm_content_premium_reader']::name[]),
  array['SELECT', 'SELECT'], 'the reader has select policies only'
);
select ok(pg_has_role('authenticator', 'qm_content_premium_reader', 'member'), 'Storage can switch to the reader role');
select ok(not (select rolcanlogin from pg_roles where rolname = 'qm_content_premium_reader'), 'the reader cannot log in');
select is(
  (select array_agg(m) from unnest(array['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner',
     'notifications', 'gamification', 'billing', 'admin']) m
   where has_schema_privilege('qm_content_premium_reader', m, 'usage')),
  null, 'the reader has no way into any module schema'
);
select is(
  (select array_agg(policyname) from pg_policies where schemaname = 'storage' and qual like '%content-premium%'
     and not roles = array['qm_content_premium_reader']::name[]),
  null, 'no other role, module roles included, has a policy on content-premium'
);

insert into storage.objects (bucket_id, name) values
  ('content-premium', 'en/courses/01J7TV0C00000000000000000A/hash/01J7TV0L00000000000000000A.json'),
  ('content-published', 'pgtap/premium-bucket.json'),
  ('content-assets', 'grading-packs/01J7TV0Q00000000000000000A/1.json'),
  ('exam-artifacts', '01J7TV0S00000000000000000A/a.json');

set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'content-premium'), 0, 'anon cannot read or list premium bundles');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7TV0S00000000000000000A", "qm:tier": "premium"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'content-premium'), 0,
  'a student, even with a premium tier claim, cannot read or list premium bundles');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('content-premium', 'en/x.json')$$,
  '42501', null, 'a student cannot upload a premium bundle');
select set_config('request.jwt.claims', '', true);
reset role;

set local role qm_content_premium_reader;
select set_config('request.jwt.claims', '{"role": "qm_content_premium_reader"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'content-premium' and name like 'en/courses/01J7TV0C%'), 1,
  'the reader reads premium bundles');
select is((select count(*)::int from storage.objects where bucket_id <> 'content-premium'), 0,
  'the reader sees no object in any other bucket');
select is((select array_agg(id) from storage.buckets), array['content-premium'], 'the reader sees only its bucket');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('content-premium', 'en/y.json')$$,
  '42501', null, 'the reader cannot write');
select throws_ok($$update storage.objects set name = 'en/z.json' where bucket_id = 'content-premium'$$,
  '42501', null, 'the reader cannot rename');
select throws_ok($$delete from storage.objects where bucket_id = 'content-premium'$$,
  '42501', null, 'the reader cannot delete');
select set_config('request.jwt.claims', '', true);
reset role;

select is((select count(*)::int from storage.objects where bucket_id = 'content-premium' and name like 'en/courses/01J7TV0C%'), 1,
  'the bundle is untouched');

select * from finish();
rollback;
