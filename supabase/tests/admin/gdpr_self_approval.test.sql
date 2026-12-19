begin;
select plan(10);

-- ADR-0048. Exactly one active admin: rows already in the database are disabled for this rolled-back test.
update admin.admins set disabled_at = now() where disabled_at is null;
insert into admin.admins (admin_id, user_id, roles) values ('01JTESTSE1FAPPR0VE00000A01', '01JTESTSE1FAPPR0VE00000S01', '{admin-super}');

-- Runs one statement as a module role with the given qm:uid; returns 'ok' or the SQLSTATE.
create function pg_temp.try_as(r text, uid text, stmt text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('request.jwt.claims', json_build_object('qm:uid', uid, 'aal', 'aal2', 'role', 'authenticated')::text, true);
  execute format('set local role %I', r);
  begin
    execute stmt;
    result := 'ok';
  exception when others then
    result := sqlstate;
  end;
  reset role;
  return result;
end
$$;

create function pg_temp.self_approve(req text, decided text default 'now()') returns text language sql as $$
  select pg_temp.try_as('qm_admin', '01JTESTSE1FAPPR0VE00000S01', format(
    $f$update admin.erasure_requests set status = 'APPROVED', approved_by = '01JTESTSE1FAPPR0VE00000S01', decided_at = %s
       where request_id = %L$f$, decided, req))
$$;

select is(pg_temp.try_as('qm_admin', '01JTESTSE1FAPPR0VE00000S01',
  $$insert into admin.erasure_requests (request_id, user_id, requested_by, created_at)
    values ('01JTESTSE1FAPPR0VE00000R01', '01JTESTSE1FAPPR0VE00000V01', '01JTESTSE1FAPPR0VE00000S01', now() - interval '2 days')$$),
  '42501', 'the requester cannot backdate a request');
select is(pg_temp.try_as('qm_admin', '01JTESTSE1FAPPR0VE00000S01',
  $$insert into admin.erasure_requests (request_id, user_id, requested_by)
    values ('01JTESTSE1FAPPR0VE00000R01', '01JTESTSE1FAPPR0VE00000V01', '01JTESTSE1FAPPR0VE00000S01')$$),
  'ok', 'the sole admin requests an erasure');

update admin.erasure_requests set created_at = now() - interval '23 hours 59 minutes' where request_id = '01JTESTSE1FAPPR0VE00000R01';
select is(pg_temp.self_approve('01JTESTSE1FAPPR0VE00000R01', $$now() + interval '1 hour'$$), '42501',
  'self-approval at 23 h 59 min is refused on the database clock, whatever decided_at says');

update admin.erasure_requests set created_at = now() - interval '24 hours' where request_id = '01JTESTSE1FAPPR0VE00000R01';
select is(pg_temp.self_approve('01JTESTSE1FAPPR0VE00000R01'), 'ok', 'the sole admin self-approves 24 h after the request');
select is((select status || ':' || approved_by from admin.erasure_requests where request_id = '01JTESTSE1FAPPR0VE00000R01'),
  'APPROVED:01JTESTSE1FAPPR0VE00000S01', 'the request is approved by its requester');

insert into admin.admins (admin_id, user_id, roles) values ('01JTESTSE1FAPPR0VE00000A02', '01JTESTSE1FAPPR0VE00000S02', '{admin-super}');
insert into admin.erasure_requests (request_id, user_id, requested_by, created_at)
  values ('01JTESTSE1FAPPR0VE00000R02', '01JTESTSE1FAPPR0VE00000V02', '01JTESTSE1FAPPR0VE00000S01', now() - interval '25 hours');
select is(pg_temp.self_approve('01JTESTSE1FAPPR0VE00000R02'), '42501', 'with two active admins the requester cannot approve');
select is(pg_temp.try_as('qm_admin', '01JTESTSE1FAPPR0VE00000S02',
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = '01JTESTSE1FAPPR0VE00000S02', decided_at = now()
     where request_id = '01JTESTSE1FAPPR0VE00000R02'$$),
  'ok', 'the second admin approves as before');

insert into admin.erasure_requests (request_id, user_id, requested_by)
  values ('01JTESTSE1FAPPR0VE00000R03', '01JTESTSE1FAPPR0VE00000V03', '01JTESTSE1FAPPR0VE00000S01');
select throws_ok(
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = requested_by, decided_at = now()
     where request_id = '01JTESTSE1FAPPR0VE00000R03'$$,
  '23514', null, 'the requester cannot approve within 24 h, even as the table owner');

update admin.admins set disabled_at = now() where user_id = '01JTESTSE1FAPPR0VE00000S02';
update admin.erasure_requests set created_at = now() - interval '24 hours' where request_id = '01JTESTSE1FAPPR0VE00000R03';
select is(pg_temp.self_approve('01JTESTSE1FAPPR0VE00000R03'), 'ok', 'a disabled admin does not count as active');

select ok(not has_function_privilege('qm_tutor', 'admin.may_self_approve(timestamptz)', 'execute'),
  'another module role cannot call the rule');

select * from finish();
rollback;
