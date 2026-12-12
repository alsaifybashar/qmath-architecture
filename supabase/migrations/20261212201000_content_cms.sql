-- CMS metadata for the content admin port (CNT-06). Expand only: every new column is nullable or has a default.

create or replace function content.is_bilingual(v jsonb)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select v ?& array['en', 'sv'] and jsonb_typeof(v -> 'en') = 'string' and jsonb_typeof(v -> 'sv') = 'string'
$$;

alter table content.courses
  add column title jsonb check (title is null or content.is_bilingual(title)),
  add column description jsonb check (description is null or content.is_bilingual(description)),
  add column premium boolean not null default false,
  add column chapters jsonb not null default '[]'::jsonb check (jsonb_typeof(chapters) = 'array');

alter table content.items
  add column title jsonb check (title is null or content.is_bilingual(title));

create index item_versions_item on content.item_versions (item_id, version desc);
