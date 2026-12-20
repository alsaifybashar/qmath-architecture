-- ADR-0045 §2: exam templates as structured data. One row per save: `template_id` is the examTemplate item's ID and
-- `version` matches that item's draft versions in both locales. Premium is the item's flag, as for questions. Exams
-- reads a published version through content's ExamContentSource, never this table.

create table content.exam_templates (
  template_id text not null references content.items (id),
  version integer not null check (version > 0),
  tenant_id text not null default 'b2c',
  course_id text not null references content.courses (id),
  title jsonb not null check (content.is_bilingual(title) and title - 'en' - 'sv' = '{}'::jsonb),
  duration_sec integer not null check (duration_sec between 60 and 28800),
  question_count integer not null check (question_count between 1 and 100),
  selection jsonb not null default '{}'::jsonb check (jsonb_typeof(selection) = 'object'),
  pass_ratio numeric not null check (pass_ratio > 0 and pass_ratio <= 1),
  author_id text not null check (author_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  primary key (template_id, version)
);

create index exam_templates_course on content.exam_templates (course_id, template_id desc);

alter table content.exam_templates enable row level security;
create policy exam_templates_module on content.exam_templates for all to qm_content using (true) with check (true);
-- Versions are history: a save adds a row, it never rewrites one.
revoke update, delete, truncate on content.exam_templates from qm_content;
