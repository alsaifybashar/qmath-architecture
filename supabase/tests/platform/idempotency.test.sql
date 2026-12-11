begin;
select plan(9);

grant usage on schema extensions to qm_profile, qm_content;

select is((select count(*)::int from pg_tables where tablename = 'idempotency_keys' and rowsecurity), 11,
  'every module schema has an idempotency_keys table with RLS on');

set local role qm_profile;
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into profile.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
  values ('u1#k1', '01JTESTSTVDENTA00000000000', 'in_progress', repeat('a', 64), now() + interval '1 day')$$, 'system work writes keys');
select throws_ok($$insert into profile.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
  values ('u1#k2', 'not-a-ulid', 'in_progress', repeat('a', 64), now())$$, '23514', null, 'user_id is a ULID');
select is((select count(*)::int from profile.idempotency_keys), 1, 'and reads them');
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTSTVDENTA00000000000"}', true);
select is((select count(*)::int from profile.idempotency_keys), 0, 'a student request does not see stored responses');
select throws_ok($$select * from content.idempotency_keys$$, '42501', null, 'another module''s keys are out of reach');
reset role;

insert into profile.idempotency_keys (scoped_key, status, body_hash, expires_at)
values ('u1#old', 'completed', repeat('b', 64), now() - interval '1 minute');
select ok(platform.purge_idempotency_keys() >= 1, 'the purge removes expired keys');
select results_eq($$select scoped_key from profile.idempotency_keys$$, $$values ('u1#k1')$$, 'and keeps live ones');
select is((select schedule from cron.job where jobname = 'idempotency-keys-purge'), '45 3 * * *', 'nightly');

select * from finish();
rollback;
