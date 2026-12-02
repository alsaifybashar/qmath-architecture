# ADR-0036: AI evaluation, prompt versioning, and calibration and human review for AI grading

- **Status:** Accepted (2026-12-02). Amends ADR-0014 (lifecycle review) and ADR-0016 (output screening). The reviewer role is to be staffed by the PO before launch.
- **Sources:** Well-Architected review v2 W2-25 and W2-26: AI-04, AI-05, v1 F-11; Generative AI Lens GENOPS01, GENREL04 and GENSEC02

## Context
Nothing measures whether tutor answers are correct. The only quality signal is thumbs feedback. Q&A records hold the model but no prompt version, and output is not screened (v1 F-11).

Haiku 5.5 and Sonnet 5.5 have end-of-life dates no sooner than 2027-09/10, so a model migration is likely within a year of launch.

The human-review side of AI grading has no owner, capacity or service level. Four kinds of item feed the queue: `NEEDS_REVIEW`, student review requests (the Art. 22 route), `UNDETERMINED` and "self-review". At a 5–10 % review rate that is about 265–530 items a month at 1k students. The calibration gate is still an open PO question.

## Decision
- **Golden set:** 300–500 tutor prompts per course, stratified by en/sv and by route R1/R2/R3, each with a reference answer and a rubric, plus a grading set and a prompt-injection set. It runs in CI on any change to `ai-core` prompts, AppConfig model IDs or effort settings, and a regression blocks the merge.
- **Production sampling:** a weekly asynchronous sample of about 1 % of answers is scored for maths correctness by an LLM judge and checked with `ApplyGuardrail` OUTPUT. This costs pennies a month and closes F-11. A `GuardrailBypass` window is limited to 24 h through AppConfig, after which the tutor fails closed. A bypass-duration metric is emitted. The sampler (`ai-eval-sample`) is a **tutor-module** Lambda with its own role, so only the tutor module holds Bedrock permissions (ADR-0015). Its spend is reserved against the free pool.
- **`promptVersion`** is stored on Q&A records and added to `tutor.question.answered` and `ai.grading.completed`.
- **Lawful basis:** the DPIA records the lawful basis for quality review of scrubbed Q&A text, with admin access audited (ADR-0018).
- **Calibration gate:** AI grades are labelled **provisional** and excluded from pass/fail and from profile mastery until each course and locale reaches at least 200 human-labelled items, with at least 90 % of AI scores within ±10 % of the human score. Calibration error is reported per locale.
- **Human review:**
  - A named **grader** role (teacher or TA pool, `admin-support`+`grader` group) with an SLA of 5 working days and an alarm on queue age.
  - A guardrail intervention on an exam answer sends it to `NEEDS_REVIEW`, never 0 points.
  - The undefined "self-review" state is dropped.
- **Grader prompt:** it treats the answer as delimited data and returns a bounded JSON-schema score.
- **Contract fix:** `finishReason: guardrail` is removed from the tutor `done` event contract, because output is not screened inline.

## Consequences
- A small CI cost, plus the staffing of a reviewer pool. The PO owns that.
- Model migrations (the ADR-0014 quarterly review) now have an objective gate.
