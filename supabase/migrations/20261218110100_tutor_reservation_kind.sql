-- The tutor stream allows one open reservation per user (one answer streaming at a time). An AI-grading reservation is
-- open for up to a few minutes while the grader runs, and must not block the student's tutor. Expand-safe: existing
-- rows and tutor.reserve_spend (which does not name the column) get 'question'; the grader marks its own.
alter table tutor.reservations add column kind text not null default 'question' check (kind in ('question', 'grading'));
