# ADR-0049: Exercises are authored like exam questions

- **Status:** Accepted (2026-12-17). Decided by the project owner *(PO)*. Extends ADR-0045 point 1 to exercises.
- **Sources:** README §5.2; `contracts/api.md` §4.3, §4.11; `contracts/events.md` §3 (`exercise.attempted`), §4 (`content.published`); ADR-0045, ADR-0047.

## Context
- ADR-0045 lets the CMS create an exam question: the `content.questions` row and an `examQuestion` item with the same ID, versioned together in both locales. No route creates an `exercise` item, so practice exercises cannot be authored or published.
- ADR-0047 requires an answer key and a step-by-step solution for every question, exercises included. That data lives only in `content.questions`.
- The student exercise list (`GET /v1/lessons/{lessonId}/exercises`) reads published `exercise` items of the lesson's course by the `lessonId` in the item version, ordered by the item's `position`. `exercise.attempted` carries `lessonId` and `topicIds[]`.

## Decision
1. **An exercise belongs to a lesson** *(PO: authored like exam questions)*. `POST /v1/cms/courses/{courseId}/exercises` creates, in one transaction, the `content.questions` row at version 1 and the `exercise` item with `itemId = questionId`, plus draft versions 1 for both locales. The body is the exam-question body plus `lessonId` (a lesson item of the same course) and an optional `position` (order among the lesson's exercises; default after the last one). `lessonId` is copied into every item version; `position` is on the item row.
2. **Same versioning and workflow as exam questions.** `PUT /v1/cms/question-bank/{questionId}` writes version N of the question and both locales' `exercise` item versions, keeping `lessonId`; it may change `topicIds` and `premium`. Item versions of `exercise` and `examQuestion` items come only from that PUT; `POST /v1/cms/items/{itemId}/versions` on them returns `409 CONFLICT`. Submit, approve, reject and publish move both locales of a version together, and publishing applies ADR-0047's answer-key and solution check.
3. **One item per question.** A question is either an exercise or an exam question, never both. Exam templates draw only `examQuestion` items. To use the same task in an exam, author it again as an exam question.

## Alternatives
- **Reuse one question as both exercise and exam question.** Saves duplicate authoring, but a question would have two items with different IDs and lifecycles, and a published exam answer could leak through the practice solution shown after every attempt (ADR-0047). Rejected for now.
- **Lesson link only in the item row.** Cleaner, but the student list already reads `lessonId` from the item version. Rejected to avoid a migration.

## Consequences
- Content gets the create route in `apps/admin`, extends the question PUT and the version-POST guard to `exercise` items, and publishes exercise items like exam questions. Content needs no migration.
- Exams grade exercise attempts from their question-bank projection, which today takes only `examQuestion` items (`content.published`, `ExamContentSource`). Both must take `exercise` items too, keep the item type and `lessonId` for `exercise.attempted`, and exam templates must keep drawing only `examQuestion` rows.
- The admin CMS question editor gets a "New exercise" entry per lesson.
- Moving an exercise to another lesson, or reordering exercises, has no route yet.
