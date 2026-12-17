begin;
select plan(7);

grant usage on schema extensions to qm_profile;

insert into auth.users (id, aud, role, email, email_confirmed_at) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'student@example.test', now()),
  ('eeeeeeee-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 'unverified@example.test', null),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'authenticated', 'authenticated', 'new@example.test', now()),
  ('eeeeeeee-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 'erased@example.test', now());
insert into profile.identity_map (auth_user_id, user_id) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', '01JTESTRECP0000000000000A1'),
  ('eeeeeeee-0000-4000-8000-0000000000a2', '01JTESTRECP0000000000000A2'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', '01JTESTRECP0000000000000A3'),
  ('eeeeeeee-0000-4000-8000-0000000000e1', '01JTESTRECP0000000000000E1');
insert into profile.users (user_id, locale) values ('01JTESTRECP0000000000000A1', 'en'), ('01JTESTRECP0000000000000A2', 'en');
insert into profile.erased (user_id, erasure_request_id) values ('01JTESTRECP0000000000000E1', '01JTESTRECPDSR00000000000E');

set local role qm_profile;
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTRECP0000000000000A1"}', true);
select throws_ok($$select * from profile.recipient('01JTESTRECP0000000000000A1')$$, '42501', null,
  'a student transaction cannot read an address, not even its own');

select set_config('qm.actor', 'system', true);
select results_eq($$select email, locale from profile.recipient('01JTESTRECP0000000000000A1')$$,
  $$values ('student@example.test'::text, 'en'::text)$$, 'the verified address and the profile locale');
select results_eq($$select email, locale from profile.recipient('01JTESTRECP0000000000000A3')$$,
  $$values ('new@example.test'::text, 'sv'::text)$$, 'a student without a profile row yet gets the default locale');
select is_empty($$select * from profile.recipient('01JTESTRECP0000000000000A2')$$, 'an unverified address is never returned');
select is_empty($$select * from profile.recipient('01JTESTRECP0000000000000E1')$$, 'an erased student has no recipient');
select is_empty($$select * from profile.recipient('01JTESTRECP00000000000000Z')$$, 'an unknown student has no recipient');
reset role;

select ok(not has_function_privilege('authenticated', 'profile.recipient(text)', 'execute')
      and not has_function_privilege('qm_notifications', 'profile.recipient(text)', 'execute'),
  'only the profile module role can read addresses');

select * from finish();
rollback;
