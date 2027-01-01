begin;
select plan(3);

select is(profile.before_self_service_signup('{"user":{"user_metadata":{"adultConfirmed":true}}}'), '{}'::jsonb,
  'a confirmed adult can create an account');
select is(profile.before_self_service_signup('{"user":{"user_metadata":{"adultConfirmed":false}}}') #>> '{error,http_code}', '400',
  'signup without the confirmation is rejected');
select is(profile.before_self_service_signup('{"user":{"user_metadata":{}}}') #>> '{error,http_code}', '400',
  'signup with no metadata is rejected');

select * from finish();
rollback;
