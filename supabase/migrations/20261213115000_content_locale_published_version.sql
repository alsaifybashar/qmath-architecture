-- One live version per locale (CNT-02/03 fix). Versions are numbered per item across both locales, so a single
-- `items.published_version` cannot point at the live English and Swedish rows at once. Expand and backfill only:
-- `published_version` stays until every reader and the publisher use the per-locale columns.

alter table content.items
  add column published_version_en integer check (published_version_en > 0),
  add column published_version_sv integer check (published_version_sv > 0);

update content.items i
   set published_version_en = case v.locale when 'en' then i.published_version end,
       published_version_sv = case v.locale when 'sv' then i.published_version end
  from content.item_versions v
 where v.item_id = i.id and v.version = i.published_version;
