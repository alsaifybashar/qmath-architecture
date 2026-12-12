begin;
select plan(8);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

select has_column('tutor', 'conversations', 'context_type', 'a conversation records its context type');
select has_column('tutor', 'conversations', 'context_id', 'a conversation records its context id');

select set_config('qm.actor', 'system', true);
insert into tutor.conversations (conversation_id, user_id, locale, context_type, context_id) values
  ('01J7TV0C00000000000000001A', '01J7TV0S00000000000000001A', 'en', 'exercise', '01J7TV0E00000000000000001A'),
  ('01J7TV0C00000000000000001B', '01J7TV0S00000000000000001B', 'sv', 'lesson', '01J7TV0D00000000000000001B');
insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed)
values ('01J7TV0M00000000000000001A', '01J7TV0C00000000000000001A', '01J7TV0S00000000000000001A', 'student', 'x');
select set_config('qm.actor', '', true);

select throws_ok(
  $$insert into tutor.conversations (conversation_id, user_id, locale, context_type) values
    ('01J7TV0C00000000000000001C', '01J7TV0S00000000000000001A', 'en', 'video')$$,
  '23514', null, 'an unknown context type is rejected'
);

grant usage on schema extensions to qm_content, qm_tutor;

set local role qm_content;
select throws_ok($$delete from tutor.conversations$$, '42501', null, 'another module role cannot delete tutor conversations');
reset role;

set local role qm_tutor;
select set_config('request.jwt.claims', '{"qm:uid":"01J7TV0S00000000000000001A"}', true);
select is(pg_temp.affected($$delete from tutor.conversations where conversation_id = '01J7TV0C00000000000000001B'$$), 0, 'a student cannot delete another student''s conversation');
select is(pg_temp.affected($$delete from tutor.conversations where conversation_id = '01J7TV0C00000000000000001A'$$), 1, 'a student deletes their own conversation');
reset role;
select is((select count(*)::int from tutor.messages where conversation_id = '01J7TV0C00000000000000001A'), 0,
  'deleting a conversation deletes its Q&A');
select is((select count(*)::int from tutor.conversations where conversation_id = '01J7TV0C00000000000000001B'), 1,
  'the other student''s conversation is untouched');

select * from finish();
rollback;
