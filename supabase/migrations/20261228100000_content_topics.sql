-- Topics of a course, with the names students see. `content.items.topic_ids` and a template's `selection.topicIds` hold
-- these IDs; the CMS refuses an ID that is not a topic of the course. The publisher writes the names to catalog.json.

create table content.topics (
  id text primary key check (id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  course_id text not null references content.courses (id),
  title jsonb not null check (content.is_bilingual(title) and title - 'en' - 'sv' = '{}'::jsonb),
  created_by text not null check (created_by ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index topics_course on content.topics (course_id, id);
create trigger topics_updated_at before update on content.topics for each row execute function content.set_updated_at();

alter table content.topics enable row level security;
create policy topics_module on content.topics for all to qm_content using (true) with check (true);
-- Items, attempts and mastery keep a topic's ID, so a topic is renamed, never removed.
revoke delete, truncate on content.topics from qm_content;
