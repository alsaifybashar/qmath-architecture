# ADR-0033: Outbox relay hardening: bounded retries, S3 failure destination, publish marker and sweeper

- **Status:** Accepted (2026-12-02). Amends ADR-0010.
- **Sources:** Well-Architected review v2 W2-07 and W2-29: REL-04, SLS-02, SLS-03, REL-07

## Context
The outbox relay reads DynamoDB Streams, and its failure handling has four gaps:
- No `MaximumRetryAttempts` or `MaximumRecordAgeInSeconds` is set, so a poison record blocks its shard until it expires (24 h).
- An SQS on-failure destination for a stream source receives only batch metadata, not the record.
- `PutEvents` can partly fail (`FailedEntryCount`), and nothing checks for this.
- Relayed `OUTBOX#` items are not marked as published, and nothing re-sends items that were missed.

A relay outage over a weekend, when on-call is business hours only, could therefore lose `user.deleted`, `exam.graded` or `subscription.changed`.

## Decision
- **Relay event-source mapping:** `MaximumRetryAttempts` 5, `MaximumRecordAgeInSeconds` 3600, `BisectBatchOnFunctionError` on, and an on-failure destination in **S3** (`{module}-outbox-failures/`, which receives the payload). An alarm fires on any object written there.
- **Partial failures:** the relay checks `FailedEntryCount` and **throws** on any failed entry, so the stream retries. It emits an `OutboxPublishFailed` metric.
- **Publish marker:** the relay sets `publishedAt` on the `OUTBOX#` item. A sparse GSI `UNPUBLISHED` indexes items that have no `publishedAt`.
- **Sweeper:** an hourly `outbox-sweeper` republishes unpublished items older than 15 minutes. Consumers are already idempotent. `OUTBOX#` TTL stays 7 days.
- **Direct publishers** (non-outboxed events) retry once, then log and emit a metric.
- **Alarms:**
  - `IteratorAge` above 15 minutes on every outbox mapping, routed to paging.
  - `ApproximateAgeOfOldestMessage` on every queue, with per-queue thresholds: autosubmit 2 min, events 15 min, AI grading 6 h.
- **Scheduled jobs:**
  - Cron Lambdas get on-failure destinations (SQS plus a depth alarm).
  - Freshness metrics: `CognitoExportAgeHours` above 30, and `LastBackupAgeHours` per table.
  - AWS Backup `Backup`/`Copy Job State Change = FAILED` goes to `alarms-warning`.
- All of the above lives in the shared `QmathEventProducer` and `QmathEventConsumer` constructs.
- **Replays:** consumers skip side effects (email, push) when `replay-name` is set, because the idempotency window (7 d) is shorter than the archive (30 d).

## Consequences
- A few more alarms and one GSI per module that has an outbox. Both are within the ADR-0030 alarm budget.
- Critical events survive a relay outage of up to 7 days.
