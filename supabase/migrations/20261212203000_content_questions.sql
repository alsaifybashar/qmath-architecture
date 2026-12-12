-- The CMS question bank (api.md §4.11). Every save is a new version row; exams projects it from content.published.

create table content.questions (
  question_id text not null check (question_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  version integer not null check (version > 0),
  tenant_id text not null default 'b2c',
  type text not null check (type in ('mc', 'tf', 'numeric', 'symbolic', 'aiGraded')),
  stem jsonb not null check (content.is_bilingual(stem)),
  answer_key jsonb not null,
  tolerance numeric check (tolerance >= 0),
  units text check (char_length(units) <= 32),
  symbolic_form text check (char_length(symbolic_form) <= 500),
  rubric jsonb check (rubric is null or jsonb_typeof(rubric) = 'array'),
  author_id text not null check (author_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz not null default now(),
  primary key (question_id, version)
);

alter table content.questions enable row level security;
create policy questions_module on content.questions for all to qm_content using (true) with check (true);
-- Versions are history: a save adds a row, it never rewrites one.
revoke update, delete, truncate on content.questions from qm_content;
