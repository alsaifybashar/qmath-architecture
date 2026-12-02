# Qmath — Domain event contract

> Normative event catalogue and delivery contract. JSON Schemas live in `packages/contracts/events/<detail-type>.schema.json`. CDK publishes them to the EventBridge Schema Registry `qmath.domain`, and CI validates producer fixtures and generates `@qmath/events` types.
> Base: working/03 §5.2–5.3 (canonical per ADR-0009). Additions from this integration are marked **(added)**. These names in the working files are **superseded**: `user.registered` → `user.created`; `account.deletion_requested` → `user.deletion.requested`; `account.deleted` → `user.deleted`; `privacy.*` → `user.export.*`, `gdpr.*`; `exam.ai_grading.requested` → `ai.grading.requested`; `tutor.answered` → `tutor.question.answered`; `ai.usage.threshold_crossed` → `ai.spend.threshold.crossed`; `ai.cap.raised` → `ai.cap.changed`; `city.updated` → `city.level.changed`; `habit.streak.updated` → `study.streak.updated`.

## 1. Envelope

EventBridge fields: `source = "qmath.<module>"`, `detail-type = "<entity>.<pastTenseVerb>"`, bus `qmath-{env}-domain-bus`.

```json
{
  "meta": {
    "eventId": "01JF8Z...ULID",
    "schemaVersion": 1,
    "occurredAt": "2026-12-01T10:00:00Z",
    "correlationId": "01JF8Y...",
    "causationId": "01JF8X...",
    "producer": "exams-api",
    "tenantId": "b2c"
  },
  "data": { }
}
```

Rules:
- **No direct PII.** No email, name or free text. `userId` is always the internal `qmathUserId` (from the `qm:uid` claim, itself sourced only from the profile `IDMAP#`; never the Cognito `sub`; ADR-0026, ADR-0028). Use it and opaque IDs. Large or sensitive blobs go to S3 and are referenced by key.
- `detail` must be ≤ 8 KB (the bus limit is 256 KB).
- Additive changes bump `schemaVersion`. Breaking changes need a new detail-type with a `.v2` suffix, published in parallel until every consumer has migrated.
- `tenantId` is always `b2c` at launch (C-01 readiness).

## 2. Delivery semantics

- **At-least-once, unordered.** Consumers must:
  - be idempotent on `meta.eventId` (Powertools Idempotency, `IDEMP#` items with a 7-day TTL);
  - apply version or time guards to state, for example ignoring an `exam.submitted` that arrives after `exam.graded`, or a `subscription.changed` whose `stripeEventCreated` is older than the stored one;
  - drop events for tombstoned users (`TOMBSTONE#<userId>`, kept 35 days after erasure), so archive replays cannot resurrect data;
  - **skip external side effects** (email, push, in-app notifications, Stripe calls) when the event carries `replay-name`, because the idempotency window (7 d) is shorter than the archive (30 d). State projections are still applied (ADR-0033).
- **Retries:**
  - Rule → SQS: retry policy with a maximum event age of 24 h and 185 attempts, then the rule-target DLQ `qmath-{env}-domain-bus-target-dlq` (alarm on `FailedInvocations`).
  - SQS → Lambda: ESM with batch 10, window 1 s, `ReportBatchItemFailures`, `maxReceiveCount` 5, then `{module}-events-dlq` (14 days; alarm when depth > 0 for 5 min; admin re-drive).
  - Every queue also alarms on `ApproximateAgeOfOldestMessage` with a per-queue threshold: autosubmit 2 min, events 15 min, AI grading 6 h (ADR-0033).
- **Replay:** the archive `domain-archive` keeps 30 days (dev 7). `StartReplay` to specific rule ARNs runs through the admin route (`202 {jobId}`) or a runbook. Replayed events carry `replay-name`, and consumers skip side effects for them (above).
- **Publishing:** producers call `PutEvents` after their DynamoDB commit, in batches of ≤ 10. IAM allows `events:PutEvents` only with `events:source = qmath.<own module>`. Direct (non-outboxed) publishers check `FailedEntryCount`, retry once, then log and emit a publish-failure metric (ADR-0033).

### 2.1 Transactional outbox (ADR-0010)

| Event | Producer table |
|---|---|
| `subscription.changed` | billing |
| `exam.graded` | exams |
| `content.published` | content |
| `user.deletion.requested`, `user.deleted` | profile |
| `gdpr.erasure.completed` | every module |

1. The producer writes the business change and an `OUTBOX#{eventId}` item (the full envelope plus a TTL of 7 d) in one `TransactWriteItems`.
2. A DynamoDB Stream (`NEW_IMAGE`, event filter `begins_with(SK,"OUTBOX#")` on INSERT) triggers `{module}-outbox-relay`, which calls `PutEvents`.
3. **Partial failures:** the relay checks `FailedEntryCount` and **throws** on any failed entry, so the stream retries; it emits an `OutboxPublishFailed` metric (ADR-0033).
4. **Relay event-source mapping:** `MaximumRetryAttempts` 5, `MaximumRecordAgeInSeconds` 3600, `BisectBatchOnFunctionError` on, and an on-failure destination in **S3** (`{module}-outbox-failures/`, which receives the payload; an SQS destination would get batch metadata only). Any object written there alarms (ADR-0033).
5. **Publish marker:** after a successful `PutEvents` the relay sets `publishedAt` on the `OUTBOX#` item. A sparse GSI `UNPUBLISHED` indexes items without `publishedAt`.
6. **Sweeper:** the hourly `outbox-sweeper` republishes unpublished items older than 15 min. Consumers are idempotent on `meta.eventId`, so a duplicate is harmless. With the 7-day `OUTBOX#` TTL, critical events survive a relay outage of up to 7 days.
7. **Alarms:** `IteratorAge` > 15 min on every outbox mapping (paging), plus the S3 failure-object alarm.

All of this lives in the shared `QmathEventProducer` and `QmathEventConsumer` constructs.

All other events are published directly. A crash between commit and publish can lose them, which is accepted for analytics-grade events.

## 3. Bus and rule layout

| Element | Name | Notes |
|---|---|---|
| Custom bus | `qmath-{env}-domain-bus` | Classic bus, CMK `qmath-pii`. Resource policy: `PutEvents` only from in-account principals |
| Archive | `qmath-{env}-domain-archive` | All events, 30 d |
| Schema registry | `qmath.domain` | Discovery in dev only |
| Default bus | — | AWS service events only: AppConfig deployment → `admin-client-config`; SES feedback → `notifications-ses-feedback-q`; Step Functions failures, GuardDuty and ACM → ops/security SNS |

One rule per consuming module, each targeting that module's queue (`aws:SourceArn` + `aws:SourceAccount` on the queue policy):

| Rule | Target | Matches detail-types |
|---|---|---|
| `profile-in` | `profile-events-q` | `subscription.changed`, `gdpr.erasure.completed`, `gdpr.export.part.ready` |
| `content-in` | `content-events-q` | `subscription.changed`, `user.deleted`, `user.export.requested` |
| `exams-in` | `exams-events-q` | `ai.grading.completed`, `content.published`, `content.unpublished`, `subscription.changed`, `user.deleted`, `user.export.requested` |
| `tutor-ai-grading` | `tutor-ai-grading-q` | `ai.grading.requested` |
| `tutor-in` | `tutor-events-q` | `exam.started`, `exam.submitted`, `subscription.changed`, `content.published`, `user.suspended`, `user.reinstated`, `user.deleted`, `user.export.requested` |
| `analytics-in` | `analytics-events-q` | `user.consent.changed`, `user.deleted`, `user.export.requested` |
| `analytics-domain-to-firehose` | Firehose `qmath-{env}-events` (transform Lambda) | `lesson.completed`, `exercise.attempted`, `exam.started`, `exam.submitted`, `exam.graded`, `tutor.question.answered`, `tutor.feedback.given`, `achievement.unlocked`, `city.level.changed`, `profile.mastery.updated`, `user.created`, `ai.quota.exceeded`, `config.deployed` |
| `adaptive-in` | `adaptive-events-q` | `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `tutor.question.answered`, `achievement.unlocked`, `study.streak.updated`, `content.published`, `subscription.changed`, `user.deleted`, `user.export.requested` |
| `planner-in` | `planner-events-q` | `lesson.completed`, `exercise.attempted`, `exam.graded`, `user.updated`, `profile.mastery.updated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.export.requested` |
| `notifications-in` | `notifications-events-q` | `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`, `user.deletion.requested`, `user.export.ready`, `planner.reminder.due`, `study.streak.at-risk`, `exam.graded` (`data.final=true`), `achievement.unlocked`, `city.level.changed`, `recommendation.updated`, `ai.quota.exceeded`, `ai.spend.threshold.crossed`, `subscription.changed`, `payment.failed`, `refund.issued`, `user.deleted`, `user.export.requested` |
| `gamification-in` | `gamification-events-q` | `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `planner.item.completed`, `study.streak.updated`, `user.deleted`, `user.export.requested` |
| `billing-in` | `billing-events-q` | `user.suspended`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.export.requested` |
| `admin-in` | `admin-events-q` | `ai.spend.threshold.crossed`, `ai.circuit.changed`, `user.erasure.finalized`, `config.deployed` |

Internal messages that are **not** domain events (direct SQS or Scheduler payloads): exam auto-submit trigger `{attemptId, userId}`, planner reminder trigger, erasure grace timer `{erasureRequestId}`, raw Stripe events (FIFO), SES feedback, and:
- **`exams-symbolic-q`** (ADR-0032): `{attemptId, userId, questionId, kind (exam|exercise), answerS3Key?}` sent by `exams-api` and `exams-autosubmit` for every `PENDING_SYMBOLIC` exam item, and by `exams-api` for an exercise check that timed out or was throttled (`GRADING_DEFERRED`). Consumer `exams-grader-symbolic`: batch size 1–2, ESM `MaximumConcurrency` 20, visibility 6 × grader timeout, DLQ with alarm. The grader writes the item score; when no symbolic or AI item remains pending, `exams-events` finalises the attempt and emits `exam.graded` (`final=true`) through the existing outbox.
- **`content-publish-q`** (ADR-0032): `{jobId}` referencing the `PUBLISHJOB#` item written by `content-admin-port`. Consumer `content-publisher`: ESM max concurrency 1, reserved concurrency 2, DLQ. It builds the lesson bundle, `catalog.json` and `outline.json` per locale (ADR-0034), context packs and the invalidation, updates the job status, emits `content.published` (outbox), and the completion handler writes the admin audit `outcome`.

## 4. Event catalogue

| detail-type | source | Key `data` fields | Producer | Consumers |
|---|---|---|---|---|
| `user.created` | qmath.profile | userId, locale, signUpMethod (email\|google\|microsoft\|apple), createdAt | profile (Cognito post-confirmation, outbox) | notifications (welcome), gamification (seed city), adaptive (init), analytics |
| `user.updated` | qmath.profile | userId, changed[] (locale, timezone, displayName) | profile | planner (timezone → reschedule), notifications (locale) |
| `user.consent.changed` | qmath.profile | userId, analytics, deviceSignals, marketingEmail, policyVersion | profile | analytics (consent cache), notifications (marketing opt-in) |
| `user.suspended` / `user.reinstated` | qmath.profile | userId, reasonCode, actor (adminId) | profile (via admin port) | tutor, billing (flag), notifications |
| `user.deletion.requested` **(added)** | qmath.profile | userId, erasureRequestId, requestedBy (self\|admin), executeAt | profile (outbox) | billing (cancel subscription now), planner (pause reminders), notifications (confirmation) |
| `user.deletion.cancelled` **(added)** | qmath.profile | userId, erasureRequestId, actor | profile | billing, planner |
| `user.deleted` | qmath.profile | userId, erasureRequestId, requestedBy, requestedAt | profile (outbox, at T + 7 d) | **all modules**: content, exams, tutor, analytics, adaptive, planner, notifications, gamification, billing |
| `gdpr.erasure.completed` | qmath.<module> | erasureRequestId, userId, module, deletedCounts{} | every module (outbox) | profile (gdpr-orchestrator) |
| `user.erasure.finalized` | qmath.profile | erasureRequestId, userId, finalizedAt | profile (direct, not outboxed) | admin (tracker view). `userId` is for observability only; nothing depends on this event for correctness, because the erasure ledger is written directly to the audit bucket (ADR-0029) |
| `user.export.requested` | qmath.profile | exportRequestId, userId | profile | every module holding user data |
| `gdpr.export.part.ready` | qmath.<module> | exportRequestId, module, s3Key, bytes | every module | profile (gdpr-orchestrator) |
| `user.export.ready` | qmath.profile | exportRequestId, userId, expiresAt | profile | notifications (email with no data and no link) |
| `content.published` | qmath.content | itemType (course\|lesson\|exercise\|visualization\|examQuestion\|examTemplate), itemId, version, courseId, topicIds[], locales[], contextPackKey?, publishJobId | content (`content-publisher` via `content-publish-q`, outbox; ADR-0032) | exams (question-bank projection), adaptive (topic graph), tutor (pack pre-warm and size validation) |
| `content.unpublished` | qmath.content | itemType, itemId, version | content | exams, adaptive, tutor |
| `lesson.completed` | qmath.content | userId, courseId, lessonId, topicIds[], timeSpentSec, completedAt, locale | content | adaptive, gamification, planner (habit), analytics |
| `exercise.attempted` | qmath.exams | userId, exerciseId, lessonId, topicIds[], attemptNo, answerType, gradingMode (auto\|symbolic\|ai), correct, score, maxScore, durationSec, hintsUsed | exams | adaptive, gamification, planner, analytics |
| `exam.started` | qmath.exams | userId, attemptId, templateId, courseId, mode, deadline, questionCount | exams | tutor (exam lock, TTL deadline + 15 min), analytics |
| `exam.submitted` | qmath.exams | userId, attemptId, reason (manual\|timeout), submittedAt, durationSec, pendingAiItems, pendingSymbolicItems | exams | tutor (release lock), analytics |
| `ai.grading.requested` | qmath.exams | requestId, kind (exercise\|exam), attemptId, userId, tier, items[{questionId, answerS3Key, gradingPackKey, maxScore, symbolicFinalCorrect?}] | exams | tutor (`tutor-ai-grading-q`) |
| `ai.grading.completed` | qmath.tutor | requestId, attemptId, status (COMPLETED\|NEEDS_REVIEW\|QUOTA_EXCEEDED\|PENDING_AI\|FAILED), items[{questionId, score, maxScore, provisional, confidence, feedbackS3Key}], modelPath (haiku\|haiku+sonnet\|fallback), promptVersion, inputTokens, outputTokens, costMicroUsd | tutor | exams |
| `exam.graded` | qmath.exams | userId, attemptId, templateId, courseId, score, maxScore, passed, durationSec, attemptNo, final, perTopic[{topicId, score, max}] | exams (outbox; `final=true` only when no `PENDING_SYMBOLIC` or AI item remains, ADR-0032. `passed` and `perTopic` exclude **provisional** AI scores until the calibration gate is met, ADR-0036) | adaptive, gamification, notifications (`final` only), planner (habit), analytics |
| `tutor.question.answered` | qmath.tutor | userId, conversationId, messageId, contextType, contextId, lessonVersion, topicIds[], route (R1\|R2\|R3\|OFFTOPIC\|REFUSED), model, promptVersion (ADR-0036), inputTokens, outputTokens, cacheReadTokens, costMicroUsd, latencyMs, difficultyTags[], outcome (no text) | tutor | adaptive (difficulty signals, FR-AI-05), analytics |
| `tutor.feedback.given` **(added)** | qmath.tutor | userId, messageId, contextId, rating (helpful\|not_helpful), reasonCode | tutor | analytics (router threshold tuning) |
| `ai.quota.exceeded` | qmath.tutor | userId, tier, window (daily\|monthly\|deep\|grading), resetsAt | tutor | notifications (in-app), analytics |
| `ai.spend.threshold.crossed` | qmath.tutor | month, pool (free\|paid\|total), thresholdPct (70\|85\|95\|100), spendUsd, capUsd | tutor | admin (dashboard), notifications (ops email) |
| `ai.circuit.changed` | qmath.tutor | profileId, state (OPEN\|HALF_OPEN\|CLOSED), reason | tutor | admin (health); drives `client.json` `tutor.available` |
| `ai.cap.changed` **(added)** | qmath.tutor | month, oldCapUsd, newCapUsd, pools{free,paid}, actorAdminId (or `admin-cost-snapshot` for the monthly ADR-0030 recompute) | tutor (on AppConfig deployment) | tutor (re-drive `PENDING_AI`), admin |
| `profile.mastery.updated` | qmath.adaptive | userId, courseId, topics[{topicId, mastery 0–1, delta}] | adaptive | planner (suggested sessions), tutor (personalisation hint), analytics |
| `recommendation.updated` | qmath.adaptive | userId, recommendationId, nextItem{type, id}, reasonCode | adaptive | notifications (in-app nudge, rate-limited) |
| `planner.item.completed` | qmath.planner | userId, itemId, itemType, completedAt | planner | gamification |
| `planner.reminder.due` | qmath.planner | userId, itemId, reminderId, kind (item\|digest), itemType, title (user-authored, ≤ 120 chars), dueAt, channels[], locale | planner | notifications |
| `study.streak.updated` | qmath.planner | userId, currentDays, longestDays, date | planner | gamification, adaptive (habits) |
| `study.streak.at-risk` | qmath.planner | userId, currentDays | planner | notifications |
| `achievement.unlocked` | qmath.gamification | userId, achievementId, category, unlockedAt, pointsAwarded | gamification | notifications, adaptive, analytics |
| `city.level.changed` | qmath.gamification | userId, previousLevel, level | gamification | notifications, analytics |
| `subscription.changed` | qmath.billing | userId, subscriptionId, previousTier, tier (free\|premium), status (active\|trialing\|past_due\|canceled\|incomplete), currentPeriodEnd, cancelAtPeriodEnd, changeReason, stripeEventId, stripeEventCreated | billing (outbox) | profile (claims model), tutor (quota tier), content (cookie entitlement), exams (entitlement), adaptive, notifications |
| `payment.failed` | qmath.billing | userId, invoiceId, attemptCount, nextAttemptAt | billing | notifications |
| `refund.issued` | qmath.billing | userId, refundId, amountMinor, currency, initiatedBy | billing | notifications |
| `config.deployed` | qmath.admin | profile (feature-flags\|maintenance\|ai-limits), version, modulesInMaintenance[] | admin-client-config (for `maintenance`: after the admin route writes the SSM parameter and `client.json`; server-side maintenance is no longer an AppConfig profile, ADR-0030) | analytics (annotation), admin |
| `platform.deployment.completed` **(added, optional)** | qmath.platform | module, env, sha, startedAt, finishedAt, result | CI (GitHub Actions) | admin (health page) |

`planner.reminder.due.title` is the only user-authored free text allowed on the bus. Notifications needs it to render the email, and it is capped at 120 chars. The 30-day archive stays inside the erasure window, and tombstones stop replays.

## 5. Producer / consumer matrix (summary)

| Module | Publishes | Consumes |
|---|---|---|
| profile | user.*, gdpr export/erasure orchestration events | subscription.changed, gdpr.erasure.completed, gdpr.export.part.ready |
| content | content.published, content.unpublished, lesson.completed, gdpr.* | subscription.changed, user.deleted, user.export.requested |
| exams | exercise.attempted, exam.started, exam.submitted, ai.grading.requested, exam.graded, gdpr.* | ai.grading.completed, content.(un)published, subscription.changed, user.deleted, user.export.requested |
| tutor | tutor.*, ai.*, gdpr.* | ai.grading.requested, exam.started, exam.submitted, subscription.changed, content.published, user.suspended/reinstated, user.deleted, user.export.requested |
| analytics | gdpr.* | user.consent.changed, user.deleted, user.export.requested + Firehose rule |
| adaptive | profile.mastery.updated, recommendation.updated, gdpr.* | see §3 |
| planner | planner.*, study.*, gdpr.* | see §3 |
| notifications | gdpr.* | see §3 |
| gamification | achievement.unlocked, city.level.changed, gdpr.* | see §3 |
| billing | subscription.changed, payment.failed, refund.issued, gdpr.* | user.suspended, user.deletion.*, user.deleted, user.export.requested |
| admin | config.deployed | ai.spend.threshold.crossed, ai.circuit.changed, user.erasure.finalized |

## 6. GDPR fan-out sequences

### 6.1 Erasure (FR-AUTH-04, FR-ADM-04, PRV-05)

```
Student DELETE /profile/v1/me (auth_time ≤ 5 min)    or    Admin DELETE /admin/v1/users/{id} + second-admin approve
  │
  ▼ profile-api
  1. Cognito AdminDisableUser + AdminUserGlobalSignOut (immediate; access tokens expire ≤ 15 min)
  2. Put DSR#{erasureRequestId} {status: SCHEDULED, participants: SSM /qmath/{env}/privacy/participants/*, executeAt: now+7d}
     + OUTBOX → user.deletion.requested
  3. Scheduler one-time schedule erasure-{id} at executeAt → profile-gdpr-orchestrator
  │
  ├─► billing: cancel Stripe subscription immediately (no renewal during grace)
  ├─► planner: pause reminders and delete schedules
  └─► notifications: confirmation email ("deletion scheduled; contact support to cancel")
  (Cancel within grace: admin POST /gdpr/requests/{id}/cancel → user.deletion.cancelled, AdminEnableUser)

T+7d  profile-gdpr-orchestrator: DSR status ERASING, OUTBOX → user.deleted
  │   fan-out (one rule per module, SQS, idempotent on erasureRequestId)
  ├─► content       delete PROGRESS# items                              ─┐
  ├─► exams         delete ATT# items + exam-artifacts/{userId}/*         │
  ├─► tutor         delete conversations, Q&A, counters, projections      │ each module writes
  ├─► adaptive      delete all items under PK                             │ TOMBSTONE#{userId} (35 d)
  ├─► planner       delete items, schedules, iCal token                   │ and emits (outbox)
  ├─► gamification  delete CITY, ACH#, LEDGER#                            │ gdpr.erasure.completed
  ├─► notifications delete inbox and prefs; keep SES suppression hash     │ {module, deletedCounts}
  ├─► billing       delete Stripe customer; SUB deleted; INV#/REF# kept   │
  │                 7 y with userId → customerRef (Bokföringslagen)       │
  └─► analytics     Iceberg DELETE curated WHERE pseudo_id=…, then delete ┘
                    pseudonym mapping (raw/ expires ≤ 30 d)
  │
  ▼ profile-gdpr-orchestrator (on each gdpr.erasure.completed: mark module done)
  all done → delete profile items + consent ledger (re-keyed proof kept per DPO decision)
           → PutObject audit bucket erasure-ledger/{qmathUserId}.json
               {erasureRequestId, erasedAt, stores[]}; Object Lock per-object retention ≈ 100 d
               (> PITR 35 d, Backup 90 d, archive 30 d); dedicated bucket-policy statement allows
               this role s3:PutObject on erasure-ledger/ only. FAIL-CLOSED: no ledger → no finalisation
           → Put ERASED#{qmathUserId} in the profile table (secondary copy)
           → Cognito AdminDeleteUser (LAST, only after the ledger write succeeded)
           → user.erasure.finalized {erasureRequestId, userId} (observability only), admin audit record
  Hourly gdpr-tracker-check: alarm on any module pending > 72 h; day-20 alarm on the 30-day legal deadline.

Restore (RB-01 step 4, RB-11 and any S3 restore; before cut-over): privacy-ledger-replay reads
erasure-ledger/ entries newer than the restore point and, for each qmathUserId:
  1. deletes the user's data in the restored tables;
  2. deletes the user's S3 prefixes (exam-artifacts/{userId}/*, exports);
  3. deletes any Cognito user re-created by RB-11;
  4. rewrites TOMBSTONE#{userId} items BEFORE any archive replay.
A CI step-order test covers RB-01, RB-11 and S3 restores (ADR-0029).
```

### 6.2 Export

```
POST /profile/v1/me/exports (auth_time ≤ 5 min) or admin POST /admin/v1/users/{id}/exports (step-up)
  → profile: DSR#{exportRequestId}, emits user.export.requested
  → each participant writes s3://qmath-{env}-gdpr-exports/staging/{id}/{module}.json
      (billing includes Stripe customer/subscription/invoice summary; analytics runs an Athena `privacy`
       workgroup query on curated by pseudoId and includes the pseudoId)
    and emits gdpr.export.part.ready {module, s3Key, bytes}
  → orchestrator: all parts present (or 72 h alarm) → zip qmath-export-{id}.zip (JSON + README sv/en) to exports/
  → user.export.ready → notifications email "your export is ready" (no data, no link)
  → student downloads in-app: GET /profile/v1/me/exports/{id} → presigned URL (15 min); objects expire after 7 d
```

## 7. Contract testing

- Each module declares `publishes[]` and `consumes[]` in `packages/contracts/modules/<module>.ts`. `QmathEventConsumer` builds rules only from declared types, so an undeclared consumer fails synth.
- CI validates producer fixtures against the schemas, checks backward compatibility against `main`, and runs consumer tests with fixtures generated from the schemas.
- Schema discovery runs in dev to catch undeclared events.
