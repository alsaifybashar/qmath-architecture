-- ADR-0054: the only active admin may approve content they saved themselves. `self_approved` marks such an approval; the
-- app sets it after asking the admin module, because content cannot read admin.admins.
-- Destructive only in form: it replaces the reviewer <> author check (DROP CONSTRAINT). No data changes, and the running
-- app keeps working: it never writes the column, so the default false still refuses reviewer = author.
alter table content.item_versions add column self_approved boolean not null default false;

-- True exactly when the reviewer is the author, so a version sent back to draft (no reviewer) cannot keep the mark.
alter table content.item_versions add constraint item_versions_self_approved_check
  check (self_approved = coalesce(reviewer_id = author_id, false));
alter table content.item_versions drop constraint item_versions_check;
