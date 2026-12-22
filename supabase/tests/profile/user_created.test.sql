begin;
select plan(18);

create function pg_temp.hook(p_auth text, p_provider text) returns text language sql as $$
  select profile.access_token_hook(jsonb_build_object('user_id', p_auth,
    'claims', jsonb_build_object('sub', p_auth, 'aud', 'authenticated', 'role', 'authenticated',
                                 'app_metadata', jsonb_build_object('provider', p_provider)))) -> 'claims' ->> 'qm:uid'
$$;
create function pg_temp.created(p_uid text) returns setof jsonb language sql as $$
  select envelope from profile.outbox where detail_type = 'user.created' and envelope -> 'data' ->> 'userId' = p_uid
$$;

create temp table uid as select pg_temp.hook('33333333-3333-4333-8333-333333333333', 'azure') as v;

select is((select count(*)::int from pg_temp.created((select v from uid))), 1, 'first sign-in writes one user.created');
select is(
  (select e - 'meta' from pg_temp.created((select v from uid)) e),
  jsonb_build_object('source', 'qmath.profile', 'detail-type', 'user.created',
    'data', jsonb_build_object('userId', (select v from uid), 'locale', 'sv', 'signUpMethod', 'microsoft',
      'createdAt', (select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    from profile.identity_map where user_id = (select v from uid)))),
  'the event carries IDs only and maps azure to microsoft');
select is(
  (select array[e -> 'meta' ->> 'producer', e -> 'meta' ->> 'tenantId', e -> 'meta' ->> 'schemaVersion']
   from pg_temp.created((select v from uid)) e),
  array['profile', 'b2c', '1'], 'meta matches buildEnvelope');
select is(
  (select published_at from profile.outbox o join pg_temp.created((select v from uid)) e on e -> 'meta' ->> 'eventId' = o.event_id),
  null, 'the row waits for the dispatcher');

select pg_temp.hook('33333333-3333-4333-8333-333333333333', 'azure');
select is((select count(*)::int from pg_temp.created((select v from uid))), 1, 'a later sign-in emits nothing');

select is(
  (select e -> 'data' ->> 'signUpMethod' from pg_temp.created(pg_temp.hook('44444444-4444-4444-8444-444444444444', 'email')) e),
  'email', 'email sign-up is email');

-- The sign-up language: exactly "en" or "sv", in the profile and the event. The user can edit user_metadata, so nothing in it
-- may stop the sign-in.
create function pg_temp.locales(p_metadata jsonb) returns text[] language plpgsql as $$
declare
  v_auth uuid := gen_random_uuid();
  v_uid text;
begin
  v_uid := profile.access_token_hook(jsonb_build_object('user_id', v_auth,
    'claims', jsonb_build_object('sub', v_auth, 'user_metadata', p_metadata))) -> 'claims' ->> 'qm:uid';
  return array[(select locale from profile.users where user_id = v_uid),
               (select e -> 'data' ->> 'locale' from pg_temp.created(v_uid) e)];
end
$$;
select is(pg_temp.locales('{"locale": "en"}'), array['en', 'en'], 'an English sign-up gets an English profile and event');
select is(pg_temp.locales(m::jsonb), array['sv', 'sv'], format('user_metadata %s means sv', coalesce(m, 'missing')))
from unnest(array['{"locale": "sv"}', '{}', null, 'null', '"en"', '["en"]', '{"locale": "EN"}', '{"locale": "en-GB"}',
                  '{"locale": {"en": 1}}', '{"locale": null}']) as m;

select is(
  (select array_agg(queue order by queue) from platform.subscriptions where detail_type = 'user.created'),
  array['adaptive_events', 'analytics_events', 'gamification_events', 'notifications_events'],
  'the dispatcher delivers user.created to every consumer in events.md §3');

select * from finish();
rollback;
