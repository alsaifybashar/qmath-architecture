-- The points per topic of a graded exam, so the dashboard can show the topics that cost most points (FR-ADP-03).
-- [{topicId, score, max}] from exam.graded; null on rows written before this, which then name no topic.
alter table adaptive.exam_summaries add column per_topic jsonb check (jsonb_typeof(per_topic) = 'array');
