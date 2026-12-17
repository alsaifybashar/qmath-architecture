# ADR-0047: Final answer checked first, AI grades final, no human review

- **Status:** Accepted (2026-12-17). Decided by the project owner *(PO)*. Supersedes the calibration gate and the human-review part of ADR-0036, and ADR-0045's reliance on review for corrected grades. Amends ADR-0014 for grading (no Nova fallback, no Opus). The rest of ADR-0036 stands: golden set, production sampling, `promptVersion`, lawful basis for quality review, grader prompt shape, the tutor `done` contract fix.
- **Sources:** README §5.2–§5.4; `contracts/api.md` §2.2, §2.6, §4.3, §4.11; `contracts/events.md` §3 (`ai.grading.completed`, `exam.graded`); ADR-0014, ADR-0015, ADR-0032, ADR-0035, ADR-0036, ADR-0045.

## Context
- ADR-0036 makes AI grades provisional until a calibration gate passes (≥ 200 human-labelled items per course and locale). It also adds a human review queue for `NEEDS_REVIEW` items, guardrail interventions and student review requests, run by a `grader` role with a 5-working-day SLA. Nobody has been named for that role, and the human labels for the gate do not exist.
- While AI scores are provisional, they are left out of `passed` and mastery. A course whose exams are mostly step-by-step questions therefore has no real pass mark.
- The AI grades every step-by-step answer, even when its final answer is plainly correct. The grading pack has the rubric but no worked solution, so the model has no reference to compare against step by step.
- Nothing is launched. No client uses the review routes.

## Decision
1. **Every question has an answer key and a step-by-step solution** *(PO)*. This covers every type in `content.questions`, MC and numeric included, for both exercises and exam questions. The solution is bilingual Markdown with LaTeX (`solution: {en, sv}`), authored in the CMS. Publishing an item whose question lacks an answer key or a solution in either locale is refused with `409 CONFLICT` (`extra.missing[]`). The solution goes into the private grading pack, never into the public lesson bundle. Students see it on the exam review after submit, and after **every** exercise attempt, right or wrong *(PO)*.
2. **The final answer is checked first, in code** *(PO)*. Exact match (MC, true/false), numeric tolerance and units, or SymPy equivalence. A correct final answer gets full marks with no AI call. AI grading runs only when the final answer is wrong or cannot be checked in code, for example a proof or free text. `symbolicFinalCorrect` on `ai.grading.requested` tells the model what the code found.
3. **AI grading uses Haiku, then Sonnet, nothing else** *(PO)*. Both are called through `eu.` inference profiles only (ADR-0002). There is no Opus and no Nova fallback for grading. The model compares the student's answer with the answer key and the step-by-step solution, step by step, and returns per-step scores and comments as bounded JSON. The thresholds stay as built:
   - Haiku confidence below 0.7 escalates to Sonnet.
   - Haiku and Sonnet differ by more than 20 % of the item's max score: Sonnet's grade stands.
   - Answer or grading pack over 12,000 characters: Sonnet grades it directly, without Haiku. Body limits bound the answer (16 KB), so the cost is bounded too. Not grading it would leave the student without a grade for an answer we accepted.
   - Sonnet unavailable (degradation ladder forbids it, or its breaker is open): Haiku's grade stands, with its confidence recorded.
4. **No human review. The AI grade is final** *(PO)*. There is no review queue, no `grader` role, no student review request and no provisional state. AI scores count toward `passed` and toward mastery as soon as they arrive.
5. **Single exercise checks are graded synchronously with SymPy.** Budget 4 s; on a timeout or throttle the check falls back to the `exams_symbolic` queue (`GRADING_DEFERRED`). This is unchanged from README §5.3 and ADR-0032.
6. **AI feedback is stored by exams** *(PO)*. When `ai.grading.completed` arrives, exams copies the per-step scores and comments from the feedback object into its own row for the item (`attempt_items`, `exercise_attempts`). It returns them on the exam result, on the exam review and on the exercise attempt. The feedback is erased with the user (`user.deleted`). It is **not** part of the GDPR export.
7. **Retry first, then `NOT_GRADED`** *(PO)*. AI grading is retried within a bounded window before an answer counts as ungradable:
   - **Errors** (Bedrock, Storage, an open breaker): the `tutor_ai_grading` message is retried by the queue, at most 5 reads (events.md §2). On the 5th failed read the grader reports `FAILED` instead of leaving the request silently in the dead-letter queue.
   - **No budget** (the spend-cap cut-off or the student's monthly grading quota): the request is parked as `PENDING_AI` and re-driven by the daily re-drive (and on `ai.cap.changed`), at most 7 times. After the 7th re-drive without budget the grader reports `QUOTA_EXCEEDED`.
   - `FAILED` for invalid input (an answer key outside the student's prefix, a student the grader may not serve) is reported at once; retrying cannot fix it.
   - The window is therefore at most about 7 days. While it is open the item stays `GRADING_AI` or `PENDING_AI`. The exam result shows a pending `gradingStatus` and exams emits no `exam.graded` with `final=true`.
   - Only a final `QUOTA_EXCEEDED` or `FAILED` makes the item `NOT_GRADED`. The student sees the step-by-step solution instead of a grade.
   - In an exam, a `NOT_GRADED` item is left out of both `score` and `maxScore`. An answer we could not grade is neither right nor wrong. An attempt left with `maxScore` 0 is not passed. The attempt becomes final once no item is pending.
   - A practice exercise attempt follows the same window and then ends as `NOT_GRADED`. Because the solution is shown after every attempt, the student does not wait for it.
   - `UNDETERMINED` keeps its meaning: the answer could not be parsed. That is the student's input, so it scores 0 and is not retried.
8. **The spend cap is unchanged** *(PO)*. The real-time AI spend cap (ADR-0015, ADR-0035) still applies before every grading call. The PO sets it high.
9. **Stripe webhook body limit is 256 KB** *(PO, approved separately)*. `POST /api/billing/v1/webhooks/stripe` gets an exception in api.md §2.2, because Stripe event payloads can exceed 16 KB. Other limits are unchanged.

### Contract changes
- **Retired:** `POST /api/exams/v1/exams/{attemptId}/review-requests`, `GET /api/admin/v1/ai/needs-review` and `POST /api/admin/v1/ai/needs-review/{requestId}/{questionId}/decision`, and the `grader` admin role. `grader` stays in the `AdminGroup` enum, marked as retired, until the admin code drops it.
  - api.md §2.6 asks a breaking change to run a `/v2` in parallel for a release. That rule protects released clients. These routes have none: nothing is launched, and no `/v2` would carry the feature. They are retired without a successor.
  - **Pre-launch retirement rule** (api.md §2.6): the `compat` gate now accepts removing a route or a property that the base marks `deprecated`, and an enum value the base lists in `x-deprecated-values`. The deprecation therefore has to reach `main` before the removal does.
  - The three operations, their schemas, `NEEDS_REVIEW`, `grader` and `provisional` are marked that way here. They are deleted in the follow-up code PRs that remove the code still using them. Deleting them now would break the typecheck of that code.
- **Item status:** `NOT_GRADED` is added to the exam item status and the exercise attempt status. `NEEDS_REVIEW` is never returned again and is listed in `x-deprecated-values`. Exercise attempts (the synchronous `200` and the polled attempt) gain `solution`. Exam review items gain the AI step feedback (`steps`).
- **`provisional`** on student responses and on `ai.grading.completed` items is deprecated. It is always `false` from now on, and responses may omit it.
- **`ai.grading.completed`:** `NEEDS_REVIEW` and `modelPath: fallback` are no longer emitted. The schema keeps both values, so no event version bump is needed (events.md §1). The fields are unchanged.

## Alternatives
- **Keep the calibration gate and human review (ADR-0036).** It needs a staffed reviewer pool and about 200 human labels per course and locale before any AI grade counts. Rejected by the PO.
- **Human review only on request (the Art. 22 route).** Still needs staff and an SLA. Rejected by the PO.
- **AI grades everything, with no code check first.** It costs more, and the model can mark a correct final answer wrong. Rejected.
- **Oversized answers marked `NOT_GRADED`.** Cheaper, but the answer was within our own limits. Rejected in favour of Sonnet.
- **`NOT_GRADED` at the first failure.** Simpler, but a passing Bedrock error or an exhausted quota would cost the student the item for good. Rejected by the PO in favour of the bounded retry window.

## Consequences
- **GDPR Art. 22, an accepted risk** *(PO)*. AI grades are now solely automated decisions with no human intervention, no way to contest them and no human review. Art. 22 gives a data subject the right to human intervention and to contest a decision based solely on automated processing that has legal or similarly significant effects. The PO took this decision after being told about the risk. It is defensible only as long as Qmath results are practice and self-study results with no official standing (no course credit, certificate, admission or employment use). **If exam results ever gain official or significant effect, this ADR must be revisited** before that happens, and a review route must come back. The DPIA (ADR-0037) records this position. README §16 asks the PO to confirm it.
- **Art. 15 (access), an accepted risk.** The AI feedback is left out of the GDPR export (point 6). Feedback derived from the student's answer is arguably their personal data, so an access request could still reach it. In that case the DPIA owner answers it by hand from `exams` rows.
- **Accuracy.** No human checks AI grades. The golden set in CI and the weekly production sample (ADR-0036) are the only quality controls left. A model or prompt regression goes straight to students until the next sample or CI run catches it.
- **Cost.** Correct final answers skip the AI entirely, so fewer calls are made. Oversized answers go straight to Sonnet, which costs more per call. The cap and the per-user grading quota still bound spend.
- **Slow finals.** An exam with an AI item waiting for budget can stay non-final for up to about 7 days. Adaptive, gamification, notifications and planner see its final `exam.graded` only then. If the student's quota is still exhausted after the window, those items do not count.
- **Follow-up code** (separate PRs, not this ADR):
  - Exams: stop serving the review-request route, drop `review_requests` and the admin review queue, write `NOT_GRADED` only on a final `QUOTA_EXCEEDED`/`FAILED`, store the feedback, count AI scores in `passed` and mastery, return `solution` on every exercise attempt, and keep step feedback out of the export.
  - Removal of the deprecated contract parts, each with the code that still uses it: the review-request route and `ReviewRequestCreate`/`Created` (`apps/web/app/api/exams/v1/exams/[attemptId]/review-requests/route.ts`, `exams/api/handlers.ts`, `exams/domain/exam.ts` `parseReviewRequest`, `exams/repo/exams-repo.ts` `insertReviewRequest`); the needs-review routes and `NeedsReviewItem`/`NeedsReviewPage`/`ReviewDecision` (`exams/admin/index.ts` and the admin app's routes); `NEEDS_REVIEW` (`exams/admin/index.ts`, `exams/api/handlers.ts`, `exams/domain/exam.test.ts`, `apps/web/features/exams/messages.ts`); `grader` (`packages/authz/src/admin.ts`, `exams/admin/index.ts`, `apps/admin/components/console/sections.ts`); `provisional` (`exams/domain/exam.ts`, `exams/domain/grading.ts`, `exams/repo/exams-repo.ts`).
  - Tutor AI grader: the retry window (report `FAILED` on the 5th failed read; park an exhausted grading quota as `PENDING_AI`; report `QUOTA_EXCEEDED` after the 7th daily re-drive), drop `NEEDS_REVIEW` and Nova, send oversized answers straight to Sonnet, add the solution to the prompt, and make the Bedrock calls outside the drain transaction. Today they run inside it and hold a database connection for up to 150 s.
  - Content: add the `solution` field, the publish check and the solution in the grading pack.
  - Admin: drop the needs-review routes and the `grader` role. The CMS UI gets the solution editor.
  - Web: the exercise flow shows the solution after every attempt, plus `NOT_GRADED` and the step feedback, and drops the `NEEDS_REVIEW` label.
  - Billing and `@qmath/server`: add a 256 KB Stripe entry to `BODY_LIMITS`, use it in the webhook's `readBody`, and update the 16 KB webhook test.
  - Exams and content: add `solution` to the question-bank projection that exams reads through content's exported interface. Exams never reads the grading pack itself.
- ADR-0045 point 4 (a corrected final grade replaces the old one, side effects once) stays as the consumer rule for any repeated final `exam.graded`, for example after a replay. No review produces corrections any more.
- Launch gates G-4 (calibration) and G-5 (reviewer staffing) in `traceability.md` are removed.
