-- events.md §3–§4: adaptive consumes content.unpublished, so an item taken offline is no longer recommended or put in a
-- practice set. The row stays, marked: a late attempt on the item still needs its course.
alter table adaptive.topic_items
  add column unpublished_at timestamptz,
  -- occurredAt of the last applied content event. Not the version: a lesson's languages are published separately, so a
  -- later publish or unpublish can carry a lower version.
  add column source_event_at timestamptz not null default '-infinity';

insert into platform.subscriptions (detail_type, queue) values ('content.unpublished', 'adaptive_events')
on conflict do nothing;
