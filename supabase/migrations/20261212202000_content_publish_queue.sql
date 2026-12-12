-- The publisher's queue (ADR-0032, events.md §3): one `{jobId}` message per content.publish_jobs row.
-- The content module both sends (admin port) and reads (publisher), so it gets the same grants as its event queue.
select pgmq.create('content_publish');
select pgmq.create('content_publish_dlq');
grant select, insert, update, delete on pgmq.q_content_publish to qm_content;
grant insert, select (msg_id) on pgmq.a_content_publish to qm_content;
grant insert, select (msg_id) on pgmq.q_content_publish_dlq to qm_content;

create index publish_jobs_active on content.publish_jobs (item_id) where status in ('queued', 'running');

-- The publisher copies it into content.published as meta.correlationId (api.md §2.2).
alter table content.publish_jobs add column correlation_id text;
