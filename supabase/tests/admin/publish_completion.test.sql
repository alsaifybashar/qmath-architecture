begin;
select plan(12);

-- ADR-0045: admin_events receives content.published, and admin.complete_publish_job closes the publish job and audit.
select ok(exists (select 1 from platform.subscriptions where detail_type = 'content.published' and queue = 'admin_events'),
  'admin_events subscribes to content.published');

insert into admin.jobs (job_id, kind, requested_by, request_id, params) values
  ('01JTESTPVB0000000000000J01', 'publish', '01JTESTPVB0000000000000S01', 'req-pub-1', '{"itemId": "les_pub_1", "version": 3, "publishJobId": "pj_1"}'),
  ('01JTESTPVB0000000000000J02', 'publish', '01JTESTPVB0000000000000S01', 'req-pub-2', '{"itemId": "les_pub_1", "version": 3, "publishJobId": "pj_2"}');
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, target_type, target_id) values
  ('01JTESTPVB0000000000000A01', 'intent', 'req-pub-1', '01JTESTPVB0000000000000S01', '{admin-super}', 'aal2', 'cms.version.publish', 'item', 'les_pub_1'),
  ('01JTESTPVB0000000000000A02', 'intent', 'req-pub-2', '01JTESTPVB0000000000000S01', '{admin-super}', 'aal2', 'cms.version.publish', 'item', 'les_pub_1');

-- Runs the call as a role with or without the system flag; returns its result or the SQLSTATE.
create function pg_temp.call_as(r text, system boolean, publish_job_id text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('qm.actor', case when system then 'system' else '' end, true);
  execute format('set local role %I', r);
  begin
    result := admin.complete_publish_job(publish_job_id)::text;
  exception when others then
    result := sqlstate;
  end;
  reset role;
  perform set_config('qm.actor', '', true);
  return result;
end
$$;

select is(pg_temp.call_as('qm_admin_consumer', false, 'pj_1'), '42501', 'needs the system actor');
select is(pg_temp.call_as('qm_admin', true, 'pj_1'), '42501', 'qm_admin cannot execute it');
select ok(not has_function_privilege('qm_content', 'admin.complete_publish_job(text)', 'execute'), 'another module role cannot complete publish jobs');
select ok(not has_function_privilege('authenticated', 'admin.complete_publish_job(text)', 'execute'), 'nor can client sessions');
select is(pg_temp.call_as('qm_admin_consumer', true, 'pj_1'), '1', 'the consumer completes the matching job');
select is(pg_temp.call_as('qm_admin_consumer', true, 'pj_1'), '0', 'a redelivery changes nothing');

select results_eq($$select job_id::text, status from admin.jobs where job_id like '01JTESTPVB%' order by job_id$$,
  $$values ('01JTESTPVB0000000000000J01', 'SUCCEEDED'), ('01JTESTPVB0000000000000J02', 'PENDING')$$,
  'only the job naming that publish job succeeds, not an earlier one for the same version');
select results_eq($$select action, result, actor_user_id from admin.audit_log where request_id = 'req-pub-1' and phase = 'outcome'$$,
  $$values ('cms.version.publish', 'SUCCESS', '01JTESTPVB0000000000000S01')$$, 'with one SUCCESS outcome copied from the intent');

-- After the sweeper's UNKNOWN, a late event completes the job but adds no second outcome.
update admin.audit_log set ts = now() - interval '6 minutes' where audit_id = '01JTESTPVB0000000000000A02';
select ok(admin.sweep_audit_outcomes() >= 1, 'the sweeper writes UNKNOWN for the old intent');
select is(pg_temp.call_as('qm_admin_consumer', true, 'pj_2'), '1', 'a late event still completes the job');
select is((select array_agg(result) from admin.audit_log where request_id = 'req-pub-2' and phase = 'outcome'), array['UNKNOWN'],
  'and leaves the single UNKNOWN outcome');

select * from finish();
rollback;
