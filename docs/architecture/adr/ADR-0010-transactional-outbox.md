# ADR-0010: Transactional outbox via DynamoDB Streams and a relay Lambda for critical events

- **Status:** Accepted (2026-12-01). Amended by [ADR-0033](ADR-0033-outbox-relay-hardening.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 4; working/03 ADR-C12, working/04 ADR 11

## Context
A crash between a DynamoDB commit and `PutEvents` loses the event. Agent 03 proposed Streams → relay Lambda. Agent 04 proposed Streams → EventBridge Pipes.

## Decision
- The outbox applies to `subscription.changed`, `exam.graded`, `content.published`, `user.deletion.requested`, `user.deleted` and `gdpr.erasure.completed`.
- The producer writes an `OUTBOX#{eventId}` item holding the full envelope in the same `TransactWriteItems`, with a TTL of 7 d.
- A Stream filtered to `OUTBOX#` triggers `{module}-outbox-relay`, which publishes with `PutEvents`. A relay failure is retried by the Stream and alarms.
- All other events are published directly after commit.

## Alternatives considered
- EventBridge Pipes: an input transformer cannot emit a stored JSON string as `detail` without an enrichment Lambda anyway.
- Outbox for every event: Stream cost on chatty events.

## Consequences
- One small Lambda per producing module (profile, content, exams, billing, plus every module's erasure completion).
- At-least-once delivery, so consumers must stay idempotent.
