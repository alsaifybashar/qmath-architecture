-- api.md §4.4: a conversation is opened for a lesson, an exercise or an exam review, and the student may delete it.
-- tutor.feedback.given carries the conversation's contextId (events.md §5). lesson_id stays for the context pack.
alter table tutor.conversations
  add column context_type text check (context_type in ('lesson', 'exercise', 'examReview')),
  add column context_id text check (context_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$');
update tutor.conversations set context_type = 'lesson', context_id = lesson_id where lesson_id is not null and context_id is null;
create index conversations_context on tutor.conversations (user_id, context_id, created_at desc);

create policy conversations_own_delete on tutor.conversations for delete to qm_tutor
  using (user_id = (auth.jwt() ->> 'qm:uid'));
