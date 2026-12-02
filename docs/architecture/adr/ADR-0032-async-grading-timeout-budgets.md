# ADR-0032: Asynchronous symbolic grading on exam submit, and one timeout-budget rule

- **Status:** Accepted (2026-12-02). Supersedes the synchronous-grading part of ADR-0017. Amends ADR-0007 (admin timeouts).
- **Sources:** Well-Architected review v2 W2-05 and W2-06: REL-02, SLS-01, REL-09; v1 F-09 and F-20; challenger conflict g5/g6

## Context
**Exam submit.** `exams-api` and `exams-autosubmit` invoke `exams-grader-symbolic` synchronously:
- both functions have 10 s timeouts and sit under a 12 s integration timeout;
- cold starts are accepted;
- the grader's reserved concurrency of 50 is below exams-api's 100.

At an exam deadline the grader therefore throttles. Each throttled item becomes `UNDETERMINED` and goes to manual review, so a capacity problem turns into a grading-quality problem.

**Other timeout chains don't fit either:**
- `billing-api` makes Stripe calls of 5 s × 3 attempts inside a 10 s function.
- The CMS `content-publisher` (120 s) is called synchronously from a 20 s admin port.
- `admin-bff` runs 25 s behind a 12 s integration timeout, which can leave audit `intent` records without an `outcome`.
- `tutor-stream` (150 s) outlives its 120 s integration.

## Decision
- **Exam submit and auto-submit.**
  1. The conditional update `ACTIVE→SUBMITTED` runs first.
  2. MC, true/false and numeric items are graded in process.
  3. Symbolic items are marked `PENDING_SYMBOLIC` and sent to the new queue `exams-symbolic-q` (SQS: batch size 1–2, ESM `MaximumConcurrency` 20, visibility 6 × the grader timeout, DLQ with an alarm).
  4. The response is `gradingStatus: PARTIAL`.
  5. The grader writes the item scores, and `exams-events` finalises the attempt through the existing `exam.graded` outbox.
  6. The grader is removed from the synchronous path of `exams-autosubmit`.
- **Single-exercise checks stay synchronous,** with grader 4 s < Lambda client `requestTimeout` 5 s (`maxAttempts` 1) < `exams-api` 10 s < integration 12 s. A timeout or throttle returns `GRADING_DEFERRED` and enqueues the item. `UNDETERMINED` is used only for genuine parse failures. Grader reserved concurrency stays 50, which leaves headroom for exercise checks above the queue's 20.
- **SnapStart for Python** is enabled only if the measured dev INIT exceeds 1.5 s, with cleanup of old versions.
- **Timeout-budget rule**, enforced by a CDK Aspect for synchronous chains:
  integration timeout > function timeout ≥ Σ(downstream timeout × attempts) + 1 s margin
  - **Admin plane:** HTTP API integration timeout 30 s, CloudFront admin origin response timeout 30 s, `admin-bff` 28 s, port clients `requestTimeout` 18 s with 1 attempt, ports ≤ 18 s.
    - Long admin operations (publish, replay, re-drive, export) return `202 {jobId}`, and a completion handler writes the audit `outcome`.
    - A sweeper running every 5 minutes writes `outcome: UNKNOWN` for any intent with no outcome after 5 minutes, and alarms.
  - **CMS publish** is asynchronous: `content-admin-port` writes `PUBLISHJOB#` and sends to `content-publish-q` (ESM max concurrency 1, reserved 2, DLQ). The admin UI polls the job status.
  - **Stripe:** 3 s timeout × 2 attempts inside the 10 s `billing-api`. The `CB#stripe` breaker counts timeouts.
  - **`tutor-stream`:** function timeout 125 s, which is above the 120 s integration and the 60 s generation limit.

## Alternatives considered
- **Provisioned concurrency during exam windows.** Rejected as the primary fix: it does not remove the throttle path, and it adds cost.
- **Raise only the caller timeout.** Rejected: the 12 s HTTP API integration ceiling caps it.

## Consequences
- An exam result can be `PARTIAL` for a few seconds to minutes at deadlines. The UI shows "grading", as it already does for AI items.
- Two new queues (`exams-symbolic-q`, `content-publish-q`) with DLQs.
