-- A topic practised before reviews existed comes back once, a day after its last practice; that review sets its interval.
insert into adaptive.topic_reviews (user_id, topic_id, tenant_id, class_id, last_practice_at)
select user_id, topic_id, tenant_id, class_id, source_event_at from adaptive.mastery where attempts > 0
on conflict (user_id, topic_id) do nothing;
