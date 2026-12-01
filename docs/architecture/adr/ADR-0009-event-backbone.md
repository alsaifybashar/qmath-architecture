# ADR-0009: One classic EventBridge bus with rule → SQS → DLQ per consumer; agent 03 catalogue is canonical

- **Status:** Accepted (2026-12-01)
- **Sources:** Binding decision 4; working/03 ADR-C4/C5, §5

## Context
Modules must be decoupled (NFR-03) and fail independently (NFR-02). The working files used different event names for the same facts (for example `user.registered` vs `user.created`, `account.deleted` vs `user.deleted`, `privacy.*` vs `gdpr.*`).

## Decision
- Each environment has **one classic custom bus** `qmath-{env}-domain-bus` (CMK).
- Each consuming module has **one rule**, targeting its `{module}-events-q` with a DLQ (`maxReceiveCount` 5). Consumers use `ReportBatchItemFailures` and are idempotent on `meta.eventId`.
- There is a 30-day archive and a `qmath.domain` schema registry generated from `packages/contracts`.
- The envelope is versioned and carries IDs only.
- **The agent 03 catalogue (§5.3) is canonical.** Additions are `user.deletion.requested`, `user.deletion.cancelled`, `tutor.feedback.given` and `ai.cap.changed`. Conflicting names elsewhere are superseded.

## Alternatives considered
- The new `eventsv2` bus: availability and CDK support are unverified.
- SNS + SQS.
- EventBridge → Lambda direct targets for low-volume consumers (saves ≈ USD 1.5 per environment in idle polling; agent 07). Rejected: it loses buffering and `MaximumConcurrency` control.

## Consequences
- Idle SQS polling costs about USD 3–4/month per environment.
- Schema governance is enforced in CI.
- Replay is available through the archive.
