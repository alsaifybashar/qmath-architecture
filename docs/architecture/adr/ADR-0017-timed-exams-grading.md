# ADR-0017: Timed exams auto-submit through Scheduler one-time schedules; SymPy grader as a Python zip Lambda

- **Status:** Accepted (2026-12-01). Partly superseded by [ADR-0032](ADR-0032-async-grading-timeout-budgets.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/03 ADR-C6/C7

## Context
FR-EXM-01 requires auto-submission. FR-EXM-03 requires symbolic equivalence grading. Cost must be near zero.

## Decision
- Each attempt gets an EventBridge Scheduler `at(deadline + 15 s)` schedule → SQS → `exams-autosubmit`, with `ActionAfterCompletion=DELETE`.
- State moves through a DynamoDB conditional update `ACTIVE→SUBMITTED`, so a manual submit and the timeout cannot both apply. A lazy submit on read is the backstop.
- Symbolic grading runs in `exams-grader-symbolic`: Python 3.13 arm64 zip, 1,769 MB, sync invoke, safe parser (never `sympify` on raw input), 2 s per-expression budget, SnapStart off unless p95 exceeds 2 s.

## Alternatives considered
- Step Functions Wait (≈ USD 10/month at 10k).
- DynamoDB TTL (up to 48 h lag).
- A per-minute sweeper.
- A container image or Provisioned Concurrency for the grader.

## Consequences
- Scheduler cost is USD 0 (free tier).
- Cold starts on the grader are accepted.
- A grader failure returns `UNDETERMINED`, which falls back to review.
