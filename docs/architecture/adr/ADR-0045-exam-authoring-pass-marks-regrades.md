# ADR-0045: Exam authoring routes, per-template pass marks and corrected grades

- **Status:** Accepted (2026-12-13). Decided by the project owner *(PO)*.
- **Sources:** README §5.2, §5.3; `contracts/api.md` §4.3, §4.11; `contracts/events.md` §3, §4 (`content.published`, `exam.graded`); ADR-0012, ADR-0032, ADR-0036.

## Context
- Exams read published questions and templates through content's `ExamContentSource`. The answer data (type, answer key, tolerance, units, symbolic form, rubric) lives only in `content.questions`, behind `/v1/cms/question-bank`. That route has no course, topics or premium flag, and no route creates an `examQuestion` item, so no question can reach an exam.
- No route can author an exam template's duration, question count or question selection. CMS item versions hold only Markdown, widgets and a change note.
- `exam.graded` requires `passed`, but no pass mark is defined anywhere. Exams use an interim 50 % rule.
- A student review request (ADR-0036, the GDPR Art. 22 route) can change a grade that was already final. Exams then emits a second `exam.graded` with `final=true` for the same attempt. No consumer rule says what to do with it, and adaptive keeps the first final grade.
- Nothing completes the admin job of a CMS publish, so every publish ends as `outcome: UNKNOWN` and alarms (api.md §4.11).

## Decision
1. **Exam questions belong to a course.** `POST /v1/cms/courses/{courseId}/exam-questions` creates, in one transaction, the `content.questions` row at version 1 and the `examQuestion` item with `itemId = questionId`, plus draft versions 1 for both locales. `PUT /v1/cms/question-bank/{questionId}` writes version N of the question row and both locales' item versions at the same N; it may also change the item's `topicIds` and `premium`. For a question created through the deprecated course-less route there is no item, so only the question row is written and `topicIds`/`premium` are rejected with `400`. Review and publishing use the existing item workflow routes.
2. **Exam templates are authored as structured data.** A new table `content.exam_templates` (`template_id = itemId`, `version`, `course_id`, bilingual `title`, `duration_sec`, `question_count`, `selection`, `pass_ratio`) is served by `POST /v1/cms/courses/{courseId}/exam-templates`, `GET /v1/cms/exam-templates` and `PUT /v1/cms/exam-templates/{templateId}`. Writes follow the same rule as questions: one version number across the row and both locales.
3. **The pass mark is per template.** Every template has a `passRatio` with 0 < `passRatio` ≤ 1. An attempt is passed when its non-provisional score is at least `passRatio × maxScore` (ADR-0036 still excludes provisional AI scores). Exams copy the ratio into their template projection, and `isPassed` takes it from there. The interim fixed ratio is removed. Students see the ratio on `GET /v1/exam-templates`.
4. **A corrected final grade replaces the old one; side effects happen once.** A later `exam.graded` with `final=true` for an attempt that already had one is a correction:
   - Stored grades are replaced everywhere: exam summaries, adaptive mastery (the corrected per-topic scores take the place of the old evidence) and analytics facts. Order by `meta.occurredAt`; an older final never replaces a newer one.
   - Points, achievements, streak credit, habit credit and notifications are granted at most once per `attemptId`, for the first final grade. A correction neither grants them again nor revokes them.
5. **Admin completes CMS publish jobs.** `admin_events` subscribes to `content.published`; the admin consumer marks the matching `admin.jobs` row `SUCCEEDED` and writes the audit `outcome` in one transaction. A failed publish emits no event; its `content.publish_jobs` row is failed, so `GET /v1/jobs/{jobId}` asks content's admin interface about a still-pending publish job and records `FAILED` with outcome `FAILURE` (README §5.2: "the job shows as failed"). The 5-minute sweeper's `UNKNOWN` and alarm remain the backstop for a job nobody resolved.

## Alternatives
- **Structured exam fields inside the CMS version body.** One route set fewer, but the body is per locale while the answer data is not, and the body is sanitised Markdown. Rejected.
- **One fixed pass ratio for every exam.** Simpler, but courses differ. Rejected by the PO.
- **First final grade wins.** Leaves mastery wrong after a successful review, which defeats the Art. 22 route. Rejected.

## Consequences
- `POST /v1/cms/question-bank` (a question without a course) is deprecated and served for one more release (api.md §2.6). New questions are created under a course.
- Content gains one migration (`content.exam_templates`) and the routes above in `apps/admin`. The `ExamContentSource` reader reads both tables.
- Exams add `pass_ratio` to their template projection and replace the interim rule. Until a template is published with a ratio, no attempt can start from it.
- Adaptive, gamification, notifications, planner and analytics each need a test for a second final `exam.graded` on the same attempt.
- One subscription row is added (`admin_events` ← `content.published`); the event's fields do not change.
