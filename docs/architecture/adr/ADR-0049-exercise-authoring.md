# ADR-0049: Exercises are authored like exam questions; one question may back both

- **Status:** Accepted (2026-12-17). Decided by the project owner *(PO)*. Extends ADR-0045 point 1 to exercises and lets one question back an exercise and an exam question.
- **Sources:** README §5.2; `contracts/api.md` §4.3, §4.11; `contracts/events.md` §3 (`exercise.attempted`), §4 (`content.published`); ADR-0045, ADR-0047.

## Context
- ADR-0045 lets the CMS create an exam question: the `content.questions` row and an `examQuestion` item with the same ID, versioned together in both locales. No route creates an `exercise` item, so practice exercises cannot be authored or published.
- ADR-0047 requires an answer key and a step-by-step solution for every question, exercises included. That data lives only in `content.questions`.
- The student exercise list (`GET /v1/lessons/{lessonId}/exercises`) reads published `exercise` items of the lesson's course by the `lessonId` in the item version, ordered by the item's `position`. `exercise.attempted` carries `lessonId` and `topicIds[]`.

## Decision
1. **An exercise belongs to a lesson** *(PO: authored like exam questions)*. `POST /v1/cms/courses/{courseId}/exercises` creates, in one transaction, the `content.questions` row at version 1 and the `exercise` item with `itemId = questionId`, plus draft versions 1 for both locales. The body is the exam-question body plus `lessonId` (a lesson item of the same course) and an optional `position` (order among the lesson's exercises; default after the last one). `topicIds` is optional and defaults to the lesson's topics *(PO)*; if both are empty the route returns `400`. `lessonId` is copied into every item version; `position` is on the item row.
2. **One question may back both an exercise and an exam question** *(PO)*. `POST /v1/cms/question-bank/{questionId}/exercise` and `POST /v1/cms/question-bank/{questionId}/exam-question` attach the missing item to an existing question, in the course of its existing item. The attached item has its own ID and carries `questionId`; its first draft versions, both locales, take the question's latest version number. A question has at most one item of each type (`409 CONFLICT`), and a question without any item (deprecated course-less create) cannot be attached (`409`). Exam templates draw any question that has a published `examQuestion` item.
3. **One version history per question.** `PUT /v1/cms/question-bank/{questionId}` writes version N of the question and both locales' versions of every item it backs. `topicIds` and `premium` apply to all of them. `lessonId` and `position` move or reorder the exercise item within the same course *(PO)*; they return `400` when the question has no exercise item. `position` takes effect at once, like `premium`; `lessonId` is part of version N and takes effect when that version is published. Item versions of `exercise` and `examQuestion` items come only from that PUT; `POST /v1/cms/items/{itemId}/versions` on them returns `409 CONFLICT`. Each item is reviewed and published on its own; submit, approve, reject and publish move both locales of a version together, and publishing applies ADR-0047's answer-key and solution check.

## Accepted risk
- **Exam answers leak through practice** *(PO, accepted knowingly)*. The step-by-step solution of an exercise is shown after every attempt (ADR-0047). When the same question also backs an exam question, a student can see that exam question's answer and solution before the exam. Authors who need an unseen exam question must create a separate one.

## Alternatives
- **One item per question.** Avoids the leak and the item-to-question link, but the same task must be authored twice. Rejected by the PO.
- **Lesson link only in the item row.** Cleaner, but the student list already reads `lessonId` from the item version. Rejected.

## Consequences
- Content stores which question backs an item (expand migration: a nullable `question_id` on `content.items`, backfilled with `id` for existing `examQuestion` items). It gets the create and attach routes in `apps/admin`, extends the question PUT and the version-POST guard to every item of a question, and publishes exercise items like exam questions.
- Exams grade exercise attempts from their question-bank projection, which today takes only `examQuestion` items keyed by question ID (`content.published`, `ExamContentSource`). The projection must be keyed by item ID, take `exercise` items too, keep the item type and `lessonId` for `exercise.attempted`, and exam templates must draw only `examQuestion` rows.
- The admin CMS question editor gets a "New exercise" entry per lesson, "Use as exercise" / "Use as exam question" actions on a question, and lesson and position fields for an exercise.
