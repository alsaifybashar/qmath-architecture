-- The earlier topics of the same course that a topic builds on. Whether they belong to the course and form no cycle is
-- checked where they are written, as a check cannot read other rows.
alter table content.topics add column builds_on text[] not null default '{}'
  constraint topics_builds_on check (cardinality(builds_on) <= 10 and array_position(builds_on, null) is null and id <> all (builds_on));
