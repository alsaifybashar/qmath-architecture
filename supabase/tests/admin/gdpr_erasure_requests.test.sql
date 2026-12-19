begin;
select plan(14);

select has_table('admin', 'erasure_requests', 'erasure_requests exists');
select ok((select relrowsecurity from pg_class where oid = 'admin.erasure_requests'::regclass), 'RLS is on');

insert into admin.admins (admin_id, user_id, roles) values
  ('01JTESTGDPRADM00000000000A', '01JTESTGDPRSVPP0RT00000001', '{admin-support}'),
  ('01JTESTGDPRADM00000000000B', '01JTESTGDPRSVPER0000000001', '{admin-super}'),
  ('01JTESTGDPRADM00000000000C', '01JTESTGDPRSVPER0000000002', '{admin-super}');

-- Runs one statement as a module role with the given qm:uid; returns 'ok', the row count of a select, or the SQLSTATE.
create function pg_temp.try_as(r text, uid text, stmt text) returns text language plpgsql as $$
declare
  n bigint;
  result text;
begin
  perform set_config('request.jwt.claims', json_build_object('qm:uid', uid, 'aal', 'aal2', 'role', 'authenticated')::text, true);
  execute format('set local role %I', r);
  begin
    if stmt like 'select%' then
      execute format('select count(*) from (%s) s', stmt) into n;
      result := n::text;
    else
      execute stmt;
      result := 'ok';
    end if;
  exception when others then
    result := sqlstate;
  end;
  reset role;
  return result;
end
$$;

select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPP0RT00000001',
  $$insert into admin.erasure_requests (request_id, user_id, requested_by)
    values ('01JTESTGDPRREQ0000000000A1', '01JTESTGDPRVSER000000000A1', '01JTESTGDPRSVPP0RT00000001')$$),
  'ok', 'support can request');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPP0RT00000001', 'select 1 from admin.erasure_requests'), '1', 'support can read');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPP0RT00000001',
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = '01JTESTGDPRSVPP0RT00000001', decided_at = now()$$),
  '42501', 'support cannot approve');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPER0000000001',
  $$insert into admin.erasure_requests (request_id, user_id, requested_by)
    values ('01JTESTGDPRREQ0000000000A2', '01JTESTGDPRVSER000000000A1', '01JTESTGDPRSVPER0000000001')$$),
  '23505', 'one pending request per user');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPER0000000001',
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = '01JTESTGDPRSVPER0000000002', decided_at = now()$$),
  '42501', 'a super cannot approve in another admin''s name');
select throws_ok(
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = requested_by, decided_at = now()$$,
  '23514', null, 'the requester cannot approve within 24 h, even for the table owner');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPER0000000001',
  $$update admin.erasure_requests set status = 'APPROVED', approved_by = '01JTESTGDPRSVPER0000000001', decided_at = now()$$),
  'ok', 'a second admin-super approves');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPER0000000002',
  $$update admin.erasure_requests set requested_by = '01JTESTGDPRSVPER0000000001'$$),
  '42501', 'the requester column cannot be rewritten');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRSVPP0RT00000001',
  $$update admin.erasure_requests set status = 'CANCELLED', approved_by = null, decided_at = now()$$),
  'ok', 'cancelling a decided request matches no row');
select is((select status || ':' || approved_by from admin.erasure_requests), 'APPROVED:01JTESTGDPRSVPER0000000001',
  'a decided request cannot be changed');
select is(pg_temp.try_as('qm_admin', '01JTESTGDPRVSER000000000A1', 'select 1 from admin.erasure_requests'), '0', 'a student sees nothing');
select is(pg_temp.try_as('qm_tutor', '01JTESTGDPRSVPER0000000001', 'select 1 from admin.erasure_requests'), '42501', 'another module role is denied');

select * from finish();
rollback;
