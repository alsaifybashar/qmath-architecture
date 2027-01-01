# Qmath — Domain event contract

> Normative event catalogue and delivery contract. JSON Schemas live in `packages/contracts/events/<detail-type>.schema.json`; CI validates producer fixtures and generates `@qmath/events` types.
> Transport: per-module transactional outbox in Postgres, dispatched to `pgmq` queues ([ADR-0043](../adr/ADR-0043-managed-platform-vercel-supabase.md), [README](../README.md) §4.4). Event names, the envelope and every `data` field are unchanged from design v1.1. Earlier names that are **superseded**: `user.registered` → `user.created`; `account.deletion_requested` → `user.deletion.requested`; `account.deleted` → `user.deleted`; `privacy.*` → `user.export.*`, `gdpr.*`; `exam.ai_grading.requested` → `ai.grading.requested`; `tutor.answered` → `tutor.question.answered`; `ai.usage.threshold_crossed` → `ai.spend.threshold.crossed`; `ai.cap.raised` → `ai.cap.changed`; `city.updated` → `city.level.changed`; `habit.streak.updated` → `study.streak.updated`.

## 1. Envelope

Every event is one JSON document with routing fields `source = "qmath.<module>"` and `detail-type = "<entity>.<pastTenseVerb>"` (names kept from v1.1), plus `meta` and `data`. It is stored whole in the producer's outbox row and copied unchanged into each consumer's queue message.

```json
{
  "source": "qmath.exams",
  "detail-type": "exam.graded",
  "meta": {
    "eventId": "01JF8Z...ULID",
    "schemaVersion": 2,
    "occurredAt": "2026-12-01T10:00:00Z",
    "correlationId": "01JF8Y...",
    "causationId": "01JF8X...",
    "producer": "exams",
    "tenantId": "b2c"
  },
  "data": { }
}
```

Rules:
- **No direct PII.** No email, name or free text. `userId` is always the internal `qmathUserId` (from the `qm:uid` claim, itself sourced only from `profile.identity_map`; never the Supabase auth user ID; ADR-0026, ADR-0028). Use it and opaque IDs. Large or sensitive blobs go to Supabase Storage and are referenced by object key; fields named `s3Key`, `answerS3Key`, `feedbackS3Key` and `contextPackKey` keep their v1.1 names and hold Storage object keys.
- `data` must be ≤ 8 KB.
- Additive changes bump `schemaVersion`. Breaking changes need a new detail-type with a `.v2` suffix, published in parallel until every consumer has migrated.
- `tenantId` is always `b2c` at launch (C-01 readiness).
- A module may insert only into its own `outbox` table, and the insert function sets `source = qmath.<own module>`; the outbox `CHECK` constraint rejects any other source.

## 2. Delivery semantics

- **At-least-once, unordered.** Consumers must:
  - be idempotent on `meta.eventId` (insert into `<module>.processed_events` with `ON CONFLICT DO NOTHING` in the same transaction as the state change; rows kept 7 days);
  - apply version or time guards to state, for example ignoring an `exam.submitted` that arrives after `exam.graded`, or a `subscription.changed` whose `stripeEventCreated` is older than the stored one;
  - drop events for tombstoned users (`<module>.tombstones`, kept 35 days after erasure), so replays cannot resurrect data;
  - **skip external side effects** (email, push, in-app notifications, Stripe calls) when the message carries `replay-name`, because the idempotency window (7 d) is shorter than the outbox retention (30 d). State projections are still applied.
- **Dispatch:** `platform.dispatch_outbox()` runs every 10 s (`pg_cron`). It locks unpublished outbox rows (`FOR UPDATE SKIP LOCKED`, oldest first, 500 per run), looks up subscribers in `platform.subscriptions` (§3), sends one `pgmq` message per subscribing queue, and sets `published_at`, all in one transaction. A crash before commit leaves the rows unpublished for the next run, so nothing is lost and duplicates are possible.
- **Consumption:** each consumer route `POST /api/internal/consumers/{module}` is triggered every 30 s by `pg_cron` through `pg_net`, and also right after dispatch when either of its queues was empty, so a `config.deployed` takes effect within seconds. It reads up to 10 messages with a visibility timeout of 60 s, handles each in its own transaction, and archives (`pgmq.archive`) every handled message. A failed message becomes visible again after the timeout. Each run first drains the module's `{module}_config` queue (`config.deployed` only, §3), always, and reads `{module}_events` only when the module is not in maintenance. Events wait in their queue during maintenance, so they are neither lost nor counted toward the dead-letter limit (ADR-0046).
- **Dead letters:** a message whose `read_ct` exceeds 5 is moved to its queue's dead-letter queue, `{module}_events_dlq` or `{module}_config_dlq` (a `pgmq` queue, kept 14 days) and an alert fires when any dead-letter queue is non-empty. An operator puts it back with RB-07.
- **Backlog alerts:** outbox lag (oldest unpublished row) > 15 min; queue age (oldest message) above a per-queue threshold: events 15 min, config 5 min (a stuck config queue keeps a module in or out of maintenance), AI grading 6 h, symbolic grading 10 min.
- **Replay:** outbox rows are kept 30 days. RB-07 re-enqueues rows to chosen consumer queues with `replay-name` set in the message headers. Consumers skip side effects for them (above).
- **Non-critical events** use the same outbox; the difference for critical events is only that the outbox row **must** be written in the same transaction as the state change (§2.1). There is no direct publish path.

### 2.1 Transactional outbox (ADR-0010)

| Event | Producer schema |
|---|---|
| `subscription.changed` | billing |
| `exam.graded` | exams |
| `content.published` | content |
| `user.deletion.requested`, `user.deleted` | profile |
| `gdpr.erasure.completed` | every module |

1. The producer writes the business change and the `<module>.outbox` row (`event_id`, `source`, `detail_type`, `envelope jsonb`, `created_at`, `published_at null`) in **one Postgres transaction**.
2. The dispatcher (§2) publishes the row to every subscribing queue and sets `published_at`.
3. If the dispatcher is down, rows accumulate and are published on recovery; the outbox-lag alert pages after 15 min. Rows are kept 30 days, so critical events survive a dispatcher outage of that length.
4. Tests in `packages/modules` assert that every critical event is written inside the same transaction as its state change.

## 3. Subscriptions and queues

| Element | Name | Notes |
|---|---|---|
| Outbox | `<module>.outbox` | One per module; retention 30 d (`retention-sweep`) |
| Subscription table | `platform.subscriptions(detail_type, queue, filter jsonb)` | Generated from `packages/contracts/modules/*.ts` by a migration; CI fails if the table and the declarations differ |
| Consumer queue | `{module}_events` | One `pgmq` queue per consuming module |
| Config queue | `{module}_config` | One per module that consumes `config.deployed`. Receives only `config.deployed`, never through `{module}_events`; drained before the events queue even in maintenance (ADR-0046) |
| Dead-letter queue | `{module}_events_dlq`, `{module}_config_dlq` | One per consumer queue and per config queue |
| Dispatcher | `platform.dispatch_outbox()` | `pg_cron` every 10 s |

One subscription set per consuming module. Where a row lists `config.deployed`, that subscription targets the module's `{module}_config` queue, not the events queue named in the row (ADR-0046):

| Queue | Consumer | Subscribed detail-types |
|---|---|---|
| `profile_events` | profile | `subscription.changed`, `gdpr.erasure.completed`, `gdpr.export.part.ready`, `config.deployed` |
| `content_events` | content | `subscription.changed`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `exams_events` | exams | `ai.grading.completed`, `content.published`, `content.unpublished`, `subscription.changed`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `tutor_ai_grading` | tutor (AI grader) | `ai.grading.requested` |
| `tutor_events` | tutor | `exam.started`, `exam.submitted`, `subscription.changed`, `content.published`, `user.suspended`, `user.reinstated`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `analytics_events` | analytics | `user.consent.changed`, `user.deleted`, `user.export.requested`, and the learning events `lesson.completed`, `exercise.attempted`, `exam.started`, `exam.submitted`, `exam.graded`, `tutor.question.answered`, `tutor.feedback.given`, `achievement.unlocked`, `city.level.changed`, `profile.mastery.updated`, `user.created`, `ai.quota.exceeded`, `config.deployed` (pseudonymised on consumption into `analytics.events_raw`) |
| `adaptive_events` | adaptive | `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `tutor.question.answered`, `achievement.unlocked`, `study.streak.updated`, `content.published`, `content.unpublished`, `subscription.changed`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `planner_events` | planner | `lesson.completed`, `exercise.attempted`, `exam.graded`, `user.updated`, `profile.mastery.updated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `notifications_events` | notifications | `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`, `user.deletion.requested`, `user.deletion.cancelled`, `user.export.ready`, `user.inactivity.warned`, `planner.reminder.due`, `study.streak.at-risk`, `exam.graded` (filter `data.final=true`), `achievement.unlocked`, `city.level.changed` (filter `data.level=7`), `recommendation.updated`, `ai.quota.exceeded`, `ai.spend.threshold.crossed`, `subscription.changed`, `payment.failed`, `refund.issued`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `gamification_events` | gamification | `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `planner.item.completed`, `study.streak.updated`, `profile.mastery.updated`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `billing_events` | billing | `user.suspended`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.export.requested`, `config.deployed` |
| `admin_events` | admin | `ai.spend.threshold.crossed`, `ai.circuit.changed`, `user.erasure.finalized`, `content.published` (completes the CMS publish job and writes its audit `outcome`, ADR-0045), `config.deployed` |

Internal messages that are **not** domain events (sent straight to a module's own `pgmq` queue, never through the outbox): raw Stripe events (`billing_stripe`, `{stripeEventId}`), Resend bounce and complaint webhooks (`notifications_feedback`), and:
- **`exams_symbolic`** (ADR-0032): `{attemptId, userId, questionId, kind (exam|exercise), answerS3Key?}` sent by the exams routes and the `exam-autosubmit` job for every `PENDING_SYMBOLIC` exam item (symbolic answers, and step-by-step answers whose final answer code can check, ADR-0047), and by the exercise route for a check that timed out (`GRADING_DEFERRED`). The consumer calls the SymPy grader function, at most 20 messages in flight, visibility 6 × grader timeout, dead-letter queue with alert. The grader result is written to the item; a step-by-step answer whose final answer is not correct moves on to AI grading through `exams_ai_requests`; when no symbolic or AI item remains pending, exams finalises the attempt and emits `exam.graded` (`final=true`) through the outbox.
- **`exams_ai_requests`** (README §5.4): `{attemptId, userId, kind (exam|exercise), correlationId, questionIds?, symbolicFinalCorrect?}` sent by the exams routes and the `exam-autosubmit` job in the submit transaction when an attempt has `GRADING_AI` items, and by the `exams-symbolic` job when a final answer check sends an item on to AI (ADR-0047). `questionIds` names the exam items to request (without it, every waiting item), so each item is requested once; `symbolicFinalCorrect: false` is passed on to `ai.grading.requested`. Sending it from the submit transaction means a Storage outage never blocks a submit. The `exams-ai-requests` job writes each waiting answer to `exam-artifacts/{userId}/{attemptId}/{questionId}.json`, then emits `ai.grading.requested` (outbox) and archives the message in one transaction. It retries, dead-letters after five reads, and reads nothing while its Storage breaker is open.
- **`content_publish`** (ADR-0032): `{jobId}` referencing the `content.publish_jobs` row, or `{catalog: true}` to write only the search files and catalogues again (README §5.2). One publisher at a time (advisory lock). It builds the lesson bundle, `catalog.json`, `search.json`, `outline.json` and `formulas.json` per locale, the context packs and the cache purge, updates the job status, emits `content.published` (outbox), and the admin completion handler writes the audit `outcome`.

Timers that were Scheduler schedules in v1.1 are now rows plus jobs: exam auto-submit (`exams.attempts.deadline`, `exam-autosubmit`), planner reminders (`planner.reminders.due_at`, `planner-reminders`) and the erasure grace (`profile.dsr.execute_at`, `erasure-execute`) (README §7).

## 4. Event catalogue

| detail-type | source | Key `data` fields | Producer | Consumers |
|---|---|---|---|---|
| `user.created` | qmath.profile | userId, locale, signUpMethod (email\|google\|microsoft\|apple), createdAt | profile (access-token hook on first sign-in, outbox) | notifications (welcome), gamification (seed city), adaptive (init), analytics |
| `user.updated` | qmath.profile | userId, changed[] (locale, timezone, displayName) | profile | planner (timezone → reschedule), notifications (locale) |
| `user.consent.changed` | qmath.profile | userId, analytics, deviceSignals, marketingEmail, policyVersion | profile | analytics (consent cache), notifications (marketing opt-in) |
| `user.suspended` / `user.reinstated` | qmath.profile | userId, reasonCode, actor (adminId) | profile (via its admin interface) | tutor, billing (flag), notifications |
| `user.deletion.requested` **(added)** | qmath.profile | userId, erasureRequestId, requestedBy (self\|admin; an erasure that the inactivity job starts says `admin`, because no student asked and the tracker allows no other value), executeAt | profile (outbox) | billing (cancel subscription now), planner (pause reminders), notifications (confirmation) |
| `user.deletion.cancelled` **(added)** | qmath.profile | userId, erasureRequestId, actor | profile | billing, planner, notifications (cancellation email) |
| `user.deleted` | qmath.profile | userId, erasureRequestId, requestedBy, requestedAt | profile (outbox, at T + 7 d) | **all modules**: content, exams, tutor, analytics, adaptive, planner, notifications, gamification, billing |
| `gdpr.erasure.completed` | qmath.<module> | erasureRequestId, userId, module, deletedCounts{} | every module (outbox) | profile (gdpr-orchestrator) |
| `user.erasure.finalized` | qmath.profile | erasureRequestId, userId, finalizedAt | profile (direct, not outboxed) | admin (tracker view). `userId` is for observability only; nothing depends on this event for correctness, because the erasure ledger is written directly to the audit bucket (ADR-0029) |
| `user.export.requested` | qmath.profile | exportRequestId, userId | profile | every module holding user data |
| `gdpr.export.part.ready` | qmath.<module> | exportRequestId, module, s3Key, bytes | every module | profile (gdpr-orchestrator) |
| `user.export.ready` | qmath.profile | exportRequestId, userId, expiresAt | profile | notifications (email with no data and no link) |
| `user.inactivity.warned` **(added)** | qmath.profile | userId, erasureStartsAt | profile (`profile-inactivity` job, daily, outbox) | notifications (one email and one inbox message; IDs and a time only) |
| `content.published` | qmath.content | itemType (course\|lesson\|exercise\|visualization\|examQuestion\|examTemplate), itemId, version, courseId, topicIds[], locales[], contextPackKey?, difficulty? (easy\|medium\|hard; only for `exercise`, never for `examQuestion`; absent counts as medium, LRN-57), publishJobId | content (publisher via `content_publish`, outbox; ADR-0032) | exams (question-bank projection), adaptive (topic graph), tutor (pack pre-warm and size validation), admin (publish-job completion, ADR-0045) |
| `content.unpublished` | qmath.content | itemType, itemId, version | content | exams, adaptive (stops recommending the item) |
| `lesson.completed` | qmath.content | userId, courseId, lessonId, topicIds[], timeSpentSec, completedAt, locale | content | adaptive, gamification, planner (habit), analytics |
| `exercise.attempted` | qmath.exams | userId, exerciseId, lessonId, topicIds[], attemptNo, answerType, gradingMode (auto\|symbolic\|ai), correct, score, maxScore, durationSec, hintsUsed | exams | adaptive, gamification, planner, analytics |
| `exam.started` | qmath.exams | userId, attemptId, templateId, courseId, mode, deadline, questionCount | exams | tutor (exam lock, TTL deadline + 15 min), analytics |
| `exam.submitted` | qmath.exams | userId, attemptId, reason (manual\|timeout), submittedAt, durationSec, pendingAiItems, pendingSymbolicItems | exams | tutor (release lock), analytics |
| `ai.grading.requested` | qmath.exams | requestId, kind (exercise\|exam), attemptId, userId, tier, items[{questionId, answerS3Key, gradingPackKey, maxScore, symbolicFinalCorrect?}] | exams (only for answers whose final answer is wrong or cannot be checked in code; a correct final answer gets full marks without AI. The grading pack holds the answer key and the step-by-step solution, ADR-0047) | tutor (`tutor_ai_grading`) |
| `ai.grading.completed` | qmath.tutor | requestId, attemptId, status (COMPLETED\|NEEDS_REVIEW\|QUOTA_EXCEEDED\|PENDING_AI\|FAILED), items[{questionId, score, maxScore, provisional, confidence, feedbackS3Key}], modelPath (haiku\|haiku+sonnet\|fallback), promptVersion, inputTokens, outputTokens, costMicroUsd | tutor (ADR-0047: the grade is final. `NEEDS_REVIEW` and `modelPath: fallback` are no longer emitted and `provisional` is always `false`; the schema keeps them so the change stays compatible. Exams copies the per-step feedback from `feedbackS3Key` into its own rows. `QUOTA_EXCEEDED` and `FAILED` are sent only after the retry window: an error is retried for 5 reads of `tutor_ai_grading` and then parked as `PENDING_AI`, a request without budget is parked at once, and a parked request gets at most 7 daily re-drives (`ai.cap.changed` re-drives not counted); invalid input is `FAILED` at once. They make the items `NOT_GRADED`) | exams |
| `exam.graded` | qmath.exams | userId, attemptId, templateId, courseId, score, maxScore, passed, durationSec, attemptNo, final, perTopic[{topicId, score, max}] | exams (outbox; `final=true` only when no `PENDING_SYMBOLIC`, `GRADING_AI` or `PENDING_AI` item remains, ADR-0032; an AI item still in its retry window (up to about 7 days, ADR-0047) keeps the attempt non-final. `score`, `passed` and `perTopic` include AI scores when they arrive and leave out `NOT_GRADED` items; an attempt left with `maxScore` 0 is not passed, ADR-0047. `passed` uses the template's `passRatio`. A later `final=true` for the same attempt (for example after a replay) is a **correction**: it replaces stored grades, while points, achievements, streak and habit credit and notifications happen once per `attemptId`, ADR-0045) | adaptive, gamification, notifications (`final` only), planner (habit), analytics |
| `tutor.question.answered` | qmath.tutor | userId, conversationId, messageId, contextType, contextId, lessonVersion, topicIds[], route (R1\|R2\|R3\|OFFTOPIC\|REFUSED), model, promptVersion (ADR-0036), inputTokens, outputTokens, cacheReadTokens, costMicroUsd, latencyMs, difficultyTags[], outcome (no text) | tutor | adaptive (difficulty signals, FR-AI-05), analytics |
| `tutor.feedback.given` **(added)** | qmath.tutor | userId, messageId, contextId, rating (helpful\|not_helpful), reasonCode | tutor | analytics (router threshold tuning) |
| `ai.quota.exceeded` | qmath.tutor | userId, tier, window (daily\|monthly\|deep\|grading), resetsAt | tutor | notifications (in-app), analytics |
| `ai.spend.threshold.crossed` | qmath.tutor | month, pool (free\|paid\|total), thresholdPct (70\|85\|95\|100), spendUsd, capUsd | tutor | admin (dashboard), notifications (ops email) |
| `ai.circuit.changed` | qmath.tutor | profileId, state (OPEN\|HALF_OPEN\|CLOSED), reason | tutor | admin (health); drives `client.json` `tutor.available` |
| `ai.cap.changed` **(added)** | qmath.tutor | month, oldCapUsd, newCapUsd, pools{free,paid}, actorAdminId (or `ai-cap-recompute` for the monthly ADR-0030 recompute) | tutor (on a new `tutor.ai_limits` version) | tutor (re-drive `PENDING_AI`), admin |
| `profile.mastery.updated` | qmath.adaptive | userId, courseId, topics[{topicId, mastery 0–1, delta}] | adaptive | planner (suggested sessions), gamification (strong topics), tutor (personalisation hint), analytics |
| `recommendation.updated` | qmath.adaptive | userId, recommendationId, nextItem{type, id}, reasonCode | adaptive | notifications (in-app nudge, rate-limited) |
| `planner.item.completed` | qmath.planner | userId, itemId, itemType, completedAt | planner | gamification |
| `planner.reminder.due` | qmath.planner | userId, itemId, reminderId, kind (item\|digest), itemType, title (user-authored, ≤ 120 chars), dueAt, channels[], locale | planner | notifications |
| `study.streak.updated` | qmath.planner | userId, currentDays, longestDays, date | planner | gamification, adaptive (habits) |
| `study.streak.at-risk` | qmath.planner | userId, currentDays | planner | notifications |
| `achievement.unlocked` | qmath.gamification | userId, achievementId, category, unlockedAt, pointsAwarded | gamification | notifications, adaptive, analytics |
| `city.level.changed` | qmath.gamification | userId, previousLevel, level. The level of the student's island of this week (ADR-0059), once per rise; the name is kept from the city | gamification | notifications (level 7), analytics |
| `subscription.changed` | qmath.billing | userId, subscriptionId, previousTier, tier (free\|premium), status (active\|trialing\|past_due\|canceled\|incomplete), currentPeriodEnd, cancelAtPeriodEnd, changeReason, stripeEventId, stripeEventCreated (for changeReason `complimentary`, a grant in billing's own table: stripeEventId is the grant ID and stripeEventCreated the grant change time) | billing (outbox) | profile (claims model), tutor (quota tier), content (cookie entitlement), exams (entitlement), adaptive, notifications |
| `payment.failed` | qmath.billing | userId, invoiceId, attemptCount, nextAttemptAt | billing | notifications |
| `refund.issued` | qmath.billing | userId, refundId, amountMinor, currency, initiatedBy | billing | notifications |
| `config.deployed` | qmath.admin | profile (feature-flags\|maintenance\|ai-limits), version, modulesInMaintenance[] (the full set) | admin (after the admin route writes `admin.flags`, `admin.maintenance` or `tutor.ai_limits` through the tutor admin interface) | analytics (annotation), admin, and every module with student routes (its own `<module>.maintenance_state` copy, README §4.5) |
| `platform.deployment.completed` **(added, optional)** | qmath.platform | module, env, sha, startedAt, finishedAt, result | CI (GitHub Actions) | admin (health page) |

`planner.reminder.due.title` is the only user-authored free text allowed in an event. Notifications needs it to render the email, and it is capped at 120 chars. Outbox rows (30 d) stay inside the erasure window, erasure deletes the user's outbox rows in each module, and tombstones stop replays.

## 5. Producer / consumer matrix (summary)

| Module | Publishes | Consumes |
|---|---|---|
| profile | user.*, gdpr export/erasure orchestration events | subscription.changed, gdpr.erasure.completed, gdpr.export.part.ready, config.deployed |
| content | content.published, content.unpublished, lesson.completed, gdpr.* | subscription.changed, user.deleted, user.export.requested, config.deployed |
| exams | exercise.attempted, exam.started, exam.submitted, ai.grading.requested, exam.graded, gdpr.* | ai.grading.completed, content.(un)published, subscription.changed, user.deleted, user.export.requested, config.deployed |
| tutor | tutor.*, ai.*, gdpr.* | ai.grading.requested, exam.started, exam.submitted, subscription.changed, content.published, user.suspended/reinstated, user.deleted, user.export.requested, config.deployed |
| analytics | gdpr.* | user.consent.changed, user.deleted, user.export.requested + learning events (§3) |
| adaptive | profile.mastery.updated, recommendation.updated, gdpr.* | see §3 |
| planner | planner.*, study.*, gdpr.* | see §3 |
| notifications | gdpr.* | see §3 |
| gamification | achievement.unlocked, city.level.changed, gdpr.* | see §3 |
| billing | subscription.changed, payment.failed, refund.issued, gdpr.* | user.suspended, user.deletion.*, user.deleted, user.export.requested, config.deployed |
| admin | config.deployed | ai.spend.threshold.crossed, ai.circuit.changed, user.erasure.finalized, content.published |

## 6. GDPR fan-out sequences

### 6.1 Erasure (FR-AUTH-04, FR-ADM-04, PRV-05)

```
Student DELETE /profile/v1/me (auth_time ≤ 5 min)    or    Admin DELETE /admin/v1/users/{id} + second-admin approve (or the requester after 24 h while there is one admin, ADR-0048)
  │
  ▼ profile
  1. Supabase Auth admin: ban the auth user (banned_until) + sign out all sessions (access tokens expire ≤ 1 h)
  2. Insert profile.dsr {status: GRACE, participants: platform.privacy_participants, execute_at: now+7d}
     + outbox → user.deletion.requested            (same transaction)
  │
  ├─► billing: cancel Stripe subscription immediately (no renewal during grace); one that Stripe created after the
  │            request stays, and a request whose cancellation billing has kept (35 d) cancels nothing
  ├─► planner: pause reminders
  └─► notifications: confirmation email ("deletion scheduled; contact support to cancel"), unless the request is
               already over when the email is sent
  (Cancel within grace: admin POST /gdpr/requests/{id}/cancel → user.deletion.cancelled, unban;
   planner resumes reminders and keeps the cancellation 35 d, so that a late or replayed request changes nothing;
   notifications sends one email ("the deletion is cancelled; your account stays"), unless a newer request is open.
   It keeps the IDs and times of requests and cancellations 35 d and checks them just before each of these emails)

T+7d  erasure-execute job (hourly): dsr status IN_PROGRESS, outbox → user.deleted
  │   fan-out (one queue per module, idempotent on erasureRequestId)
  ├─► content       delete progress, lesson_notes, marks and positions   ─┐
  ├─► exams         delete attempts + exam-artifacts/{userId}/*            │
  ├─► tutor         delete conversations, Q&A, counters, projections       │ each module, in one transaction,
  ├─► adaptive      delete all rows for userId                             │ deletes rows (incl. its outbox rows
  ├─► planner       delete items, reminders, iCal token, erasure pause     │ for userId), writes a tombstone
  ├─► gamification  delete city, islands, focus time, goal, awards, ledger │ (35 d) and an outbox row
  ├─► notifications delete inbox, prefs, erasure events; keep suppression  │ gdpr.erasure.completed
  ├─► billing       delete Stripe customer; subscription deleted;          │ {module, deletedCounts}
  │                 invoice refs kept 7 y with userId → customerRef        │
  │                 (Bokföringslagen)                                      │
  └─► analytics     delete curated rows WHERE pseudo_id = …, then the     ─┘
                    pseudonym mapping (raw rows expire ≤ 30 d)
  │
  ▼ profile (on each gdpr.erasure.completed: mark module done)
  all done → delete profile rows + consent log (re-keyed proof kept per DPO decision)
           → PutObject s3://qmath-{env}-audit/erasure-ledger/{qmathUserId}.json (Bedrock account, eu-north-1)
               {erasureRequestId, erasedAt, stores[]}; Object Lock per-object retention ≈ 100 d
               (> Supabase backups 7 d, off-site dumps 35 d, outbox 30 d). The runtime role may only
               s3:PutObject on erasure-ledger/. FAIL-CLOSED: no ledger → no finalisation
           → insert profile.erased(user_id) (secondary copy)
           → Supabase Auth admin deleteUser (LAST, only after the ledger write succeeded)
           → user.erasure.finalized {erasureRequestId, userId} (observability only), admin audit record
  Hourly gdpr-tracker-check: alert on any module pending > 72 h; day-20 alert on the 30-day legal deadline.

Restore (RB-01 step 4, RB-05, and any Storage restore; before cut-over): the ledger replay reads
erasure-ledger/ entries newer than the restore point and, for each qmathUserId:
  1. deletes the user's rows in the restored database;
  2. deletes the user's Storage objects (exam-artifacts/{userId}/*, exports);
  3. deletes the auth user if the restored auth schema still holds it;
  4. rewrites the tombstones BEFORE any outbox replay.
A test covers the step order (ADR-0029 intent).
```

**Inactivity (PRV-04, README §11.5).** The daily `profile-inactivity` job (`profile.inactivity_job`, which runs `profile.inactivity_run`; `profile.inactivity_sweep` is a wrapper that returns only the warned and erasure counts) works in three steps. Suspended accounts are never warned or erased by it, and neither are accounts on a paid plan (`profile.users.tier`, projected from `subscription.changed`: the guard trusts that copy, an accepted limit), because the erasure would cancel the plan. Each account in steps 2 and 3 runs in its own sub-transaction: one that fails is counted and skipped, and the rest go on. The job stores the last counts in `profile.inactivity_runs` and, when any account failed, calls `/api/internal/jobs/profile-inactivity`, which raises the profile alert (Sentry). An account that keeps failing keeps its place in the order, so more than `p_limit` (500) permanently failing accounts could hold up the rest: the limit is accepted, as the alert fires on the first failure. A suspension that is still in force at a daily run drops the warning, so reinstatement then starts the 30 days again; one that ends before the next run does not (`moderate()` in profile does not clear the column).
1. It clears a warning when the student has been active since (`last_active_at` or `auth.users.last_sign_in_at` is newer than the warning), when the account is suspended, when an erasure is open, so that a cancelled erasure cannot restart from the old warning, or when the account is on a paid plan. This step is one bulk update.
2. It starts an erasure for each account whose warning is 30 UTC days old, that is still inactive and on the free plan: the same tracker, ban and `user.deletion.requested` as above (`requestedBy: admin`), then the 7-day grace. It locks the account (advisory lock, then its Auth row, then its profile row), skips it without waiting when one is taken, and re-checks activity under the locks.
3. It warns each free-plan account with no activity for 24 months and no open erasure, with the same locks in the same order as step 2: it sets `inactivity_warned_at` and emits `user.inactivity.warned {userId, erasureStartsAt}`. `erasureStartsAt` is the start of the UTC day 30 days after the warning; notifications turns the event into one email and one inbox message that name that date.
The erasure starts even if the warning email bounced or was dead-lettered. Support can cancel a started erasure as usual; the account is warned again after the next daily run if it is still inactive.

### 6.2 Export

```
POST /profile/v1/me/exports (auth_time ≤ 5 min) or admin POST /admin/v1/users/{id}/exports (step-up)
  → profile: profile.dsr row {kind: export}, outbox → user.export.requested
  → each participant writes gdpr-exports/staging/{id}/{module}.json (Supabase Storage, private)
      (billing includes the Stripe customer/subscription/invoice summary; analytics queries curated
       tables by pseudoId and includes the pseudoId)
    and emits gdpr.export.part.ready {module, s3Key, bytes}
  → profile: all parts present (or 72 h alert) → zip qmath-export-{id}.zip (JSON + README sv/en) to exports/
  → user.export.ready → notifications email "your export is ready" (no data, no link)
  → student downloads in-app: GET /profile/v1/me/exports/{id} → signed URL (15 min); objects expire after 7 d
```

## 7. Contract testing

- Each module declares `publishes[]` and `consumes[]` in `packages/contracts/modules/<module>.ts`. The `platform.subscriptions` migration is generated from these declarations; CI fails when they differ, and the outbox insert function rejects a `detail-type` the module does not declare.
- CI validates producer fixtures against the schemas, checks backward compatibility against `main`, and runs consumer tests with fixtures generated from the schemas.
- An integration test in the database job publishes one fixture per detail-type through the dispatcher and asserts that it reaches exactly the declared queues.
