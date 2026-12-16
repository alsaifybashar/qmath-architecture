begin;
select plan(3);

create function pg_temp.env(p_request text, p_tier text) returns jsonb language sql as $$
  select jsonb_build_object(
    'source', 'qmath.exams', 'detail-type', 'ai.grading.requested',
    'meta', jsonb_build_object('eventId', p_request, 'schemaVersion', 1, 'occurredAt', '2026-12-18T05:00:00Z',
                               'correlationId', p_request, 'producer', 'exams', 'tenantId', 'b2c'),
    'data', jsonb_build_object('requestId', p_request, 'kind', 'exam', 'attemptId', '01J7TV0T00000000000000000A',
                               'userId', '01J7TV0S00000000000000000A', 'tier', p_tier, 'items', jsonb_build_array()));
$$;

grant usage on schema extensions to qm_tutor;
set local role qm_tutor;
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into tutor.pending_ai_grading (pending_id, envelope) values
  ('01J7TV0P00000000000000000P', pg_temp.env('01J7TV0G00000000000000000P', 'premium')),
  ('01J7TV0P00000000000000000F', pg_temp.env('01J7TV0G00000000000000000F', 'free'))$$,
  'a contract-valid premium request can be parked');
select is((select tier from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000P'), 'paid',
  'premium maps to the paid spend pool');
select is((select tier from tutor.pending_ai_grading where request_id = '01J7TV0G00000000000000000F'), 'free',
  'free stays free');
reset role;

select * from finish();
rollback;
