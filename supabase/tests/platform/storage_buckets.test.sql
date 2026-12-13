begin;
select plan(11);

select results_eq(
  $$select id, public from storage.buckets
    where id in ('content-assets', 'content-published', 'exam-artifacts', 'gdpr-exports', 'client-config') order by id$$,
  $$values ('client-config', true), ('content-assets', false), ('content-published', true), ('exam-artifacts', false),
           ('gdpr-exports', false)$$,
  'the five buckets exist; only lesson bundles and client.json are public'
);
select is(
  (select count(*)::int from storage.buckets
   where id in ('content-assets', 'content-published', 'exam-artifacts', 'gdpr-exports', 'client-config')
     and (file_size_limit is null or allowed_mime_types is null)),
  0, 'every bucket has a size and MIME limit'
);
select is((select allowed_mime_types from storage.buckets where id = 'exam-artifacts'), array['application/json'],
  'exam-artifacts takes JSON answers only');
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename in ('objects', 'buckets')
     and roles && array['anon', 'authenticated', 'public']::name[]),
  0, 'no anon or authenticated policy on Storage'
);

insert into storage.objects (bucket_id, name) values
  ('exam-artifacts', '01J7TV0S00000000000000000A/01J7TV0T00000000000000000A/01J7TV0Q00000000000000000A.json'),
  ('gdpr-exports', '01J7TV0E00000000000000000A/tutor.json'),
  ('content-assets', 'grading-packs/01J7TV0Q00000000000000000A/1.json');

set local role anon;
select is((select count(*)::int from storage.objects where bucket_id in ('exam-artifacts', 'gdpr-exports', 'content-assets')),
  0, 'anon cannot read or list private objects');
select is((select count(*)::int from storage.buckets), 0, 'anon cannot list buckets');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('exam-artifacts', 'x/y.json')$$,
  '42501', null, 'anon cannot upload');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7TV0S00000000000000000A"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'exam-artifacts'), 0,
  'a student cannot read even their own exam-artifacts prefix');
select is((select count(*)::int from storage.objects where bucket_id in ('gdpr-exports', 'content-assets')), 0,
  'a student cannot read or list other private buckets');
select throws_ok(
  $$insert into storage.objects (bucket_id, name) values ('exam-artifacts', '01J7TV0S00000000000000000A/z.json')$$,
  '42501', null, 'a student cannot upload to exam-artifacts'
);
select set_config('request.jwt.claims', '', true);
reset role;

select is((select count(*)::int from storage.objects where bucket_id = 'exam-artifacts'), 1,
  'the server still sees the artifact');

select * from finish();
rollback;
