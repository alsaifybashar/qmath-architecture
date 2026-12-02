# 03 — Compute, API & Integration

Scope: module decomposition, API front doors, Lambda functions, the REST route catalogue (the source for `contracts/api.md`), the EventBridge event catalogue (the source for `contracts/events.md`), async processing, timed exams, tutor streaming, Stripe, AppConfig flags and maintenance mode, failure isolation and scheduled jobs.
Skills applied: `aws-serverless` (form factor, HTTP front door, EventBridge capability, Scheduler vs Step Functions, concurrency, ESM settings) and `aws-messaging-and-streaming` (SQS/EventBridge patterns, DLQ policies, confused-deputy conditions, long polling, customer-managed keys).

Conventions used below:
- `{env}` is `dev` or `prod`, and every resource name is prefixed `qmath-{env}-`, which is left out of the tables.
- Auth values: `public`; `student` (student user-pool JWT via the HTTP API JWT authorizer, or the Cognito authorizer on REST); `student+tier` (JWT plus a server-side entitlement check, never only the token claim); `admin:<group>` (admin user-pool JWT plus a Cognito group check); `stripe-sig` (Stripe signature); `ical-token` (an opaque URL token); `iam` (SigV4, internal only).
- Every Lambda is **Event Functions · On-Demand, arm64**. TypeScript functions run on Node.js 22.x and the SymPy grader runs on Python 3.13. All traffic is bursty and drops to zero overnight, so neither Managed Instances nor Provisioned Concurrency is justified (NFR-04).

---

## 1. Summary

- **One API per module and one CDK stack per module (NFR-01, NFR-05).** Ten student-facing modules each own an **API Gateway HTTP API**. All of them are mounted on one regional custom domain, `origin-api.qmath.<tld>`, through API mappings (`profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`). Student traffic reaches them through the app CloudFront distribution as `https://app.qmath.<tld>/api/{module}/v1/...`. This keeps requests same-origin (no CORS preflights) and puts them behind the single CloudFront WAF; a CloudFront Function strips `/api`. The admin module has its own HTTP API behind `admin.qmath.<tld>/api/admin/v1/...` with an admin-pool JWT authorizer. The `execute-api` default endpoints are disabled.
- **Tutor is the one REST API.** It uses REST API **response streaming** (proxy integration in `STREAM` mode) to stream Bedrock `ConverseStream` tokens over HTTP chunked transfer, with a native Cognito authorizer, per-method throttling and an integration timeout raised to 120 s. This was chosen over WebSocket (stateful connection table, 128 KB frames, 10-minute idle disconnect) and over a Function URL behind CloudFront OAC (the function must verify JWTs itself, has no throttling, and the SPA must SHA-256-sign POST bodies). The cost difference is under USD 2/month at 10k students.
- **One "API Lambda" per module plus dedicated workers.** Each module has a single router Lambda for its synchronous routes (Powertools + a lightweight router). Async consumers, the streaming tutor function, the Python SymPy grader, the Stripe webhook receiver and each module's admin port are separate functions, so each gets its own IAM role, concurrency, timeout and failure domain. In total that is about 38 functions.
- **One classic custom EventBridge bus per environment, `domain-bus`, that carries IDs, not PII.** Each event has `source = qmath.<module>` and a dot-cased `detail-type`, inside a versioned envelope (`meta.eventId` as a ULID, `schemaVersion`, `correlationId`). Each consuming module has one rule feeding one **SQS queue with a DLQ**, consumed with `ReportBatchItemFailures` and a Powertools Idempotency check on `meta.eventId`. The bus has a 30-day **archive** for replay and a custom **schema registry**, `qmath.domain`, where JSON Schemas are maintained in the repo and enforced by contract tests in CI.
- **Timed exams auto-submit through EventBridge Scheduler one-time schedules.** Each attempt gets an `at()` schedule set to deadline + 15 s that targets an SQS queue, with `ActionAfterCompletion=DELETE`. The state transition is enforced server-side by a DynamoDB conditional write. This costs USD 0 (within the free 14M invocations/month), compared with about USD 10/month for Step Functions Standard at 10k students.
- **All Bedrock calls stay inside the tutor ("AI") module, which acts as the AI gateway.** AI grading of free-text and step-by-step answers flows `ai.grading.requested` → SQS → `tutor-ai-grader` (ESM `MaximumConcurrency` 5) → `ai.grading.completed` → exams. Quotas, the spend cap, the model router, Guardrails and the Bedrock circuit breaker therefore have one owner. A tutor or Bedrock outage leaves AI items "pending" while auto-graded items return immediately (NFR-02).
- **The Stripe webhook verifies, deduplicates, enqueues and returns 200.** Verification uses `Stripe-Signature` against the raw body with a 300 s tolerance. Deduplication is a conditional put on the event ID. The event then goes to an SQS FIFO queue grouped by customer. A processor re-fetches the subscription from Stripe, so event ordering never matters, then emits `subscription.changed`. Checkout and the Customer Portal are Stripe-hosted sessions created by the billing API.
- **AppConfig runs per module through the Lambda extension layer.** It holds feature flags and per-module maintenance mode (FR-ADM-06). Middleware returns `503 MAINTENANCE` per module. An AppConfig deployment event republishes a static `/config/client.json` to S3/CloudFront, which the SPA reads, so a disabled module degrades in the UI even when its API is down.
- **Bulkheads.** Reserved concurrency guarantees capacity to content and exams and caps tutor, AI grading and analytics. Every module has its own API, Lambda, table and queues. DynamoDB-backed circuit breakers protect the Bedrock and Stripe calls. Lessons are published as immutable JSON on S3/CloudFront, so they render even when the content API is unavailable.
- **Scheduled jobs use EventBridge Scheduler cron in `Europe/Stockholm` with no always-on workers.** They cover the analytics daily aggregation (Step Functions Standard with the native Athena integration), retention sweeps, the planner daily digest, streak-at-risk nudges, Stripe reconciliation and the GDPR erasure-tracker check. Compute and integration cost is about **USD 14/month at 1k** and **about USD 100/month at 10k** students, excluding Bedrock, DynamoDB and S3.

---

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| Regional API custom domain `origin-api.qmath.<tld>` | API Gateway custom domain (Regional, TLS 1.2), ACM cert in eu-north-1 | API mappings: `profile`, `content`, `exams`, `tutor` (REST), `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`. HTTP and REST APIs share one regional domain. Origin of the app CloudFront distribution's `/api/*` behaviour | platform/edge | NFR-01, NFR-03, NFR-06 |
| Admin API custom domain `origin-admin-api.qmath.<tld>` | API Gateway custom domain | Mapping `admin`. Origin of the admin distribution's `/api/*` behaviour (WAF IP allow-list) | admin | FR-ADM-01 |
| Module HTTP APIs (×9) | API Gateway HTTP API, `$default` stage, auto-deploy | JWT authorizer (issuer = student pool, audience = SPA client id). `disableExecuteApiEndpoint: true`. Stage throttling 200 rps / burst 400 (analytics 100/200). Access logs to CloudWatch in JSON. Integration timeout 12 s. Payload format 2.0 | each module | NFR-01, NFR-05, NFR-06 |
| Tutor REST API | API Gateway REST API, Regional, stage `v1` | Cognito user-pool authorizer (student pool). `POST /messages` uses Lambda proxy in `responseTransferMode: STREAM` with a 120 s integration timeout. Method throttling 20 rps / burst 40. Request validator on the body. X-Ray on | tutor | FR-AI-01, NFR-02 |
| Admin HTTP API | API Gateway HTTP API | JWT authorizer (issuer = admin pool). Route-level group check in the BFF. Throttling 20 rps | admin | FR-ADM-01..07, NFR-07 |
| Module API Lambdas | Lambda Node.js 22.x arm64 | 512 MB, timeout 10 s, Powertools (Logger, Tracer, Metrics, Idempotency, Parameters), AppConfig extension layer | each module | NFR-01, NFR-09 |
| `tutor-stream` | Lambda Node.js 22.x arm64, `streamifyResponse` | 512 MB, timeout 150 s, reserved concurrency 30. Bedrock `ConverseStream` through the EU inference profile. Guardrail in async streaming mode | tutor | FR-AI-01..05 |
| `tutor-ai-grader` | Lambda Node.js 22.x arm64 | 512 MB, timeout 180 s, reserved 5. SQS ESM batch 1, `MaximumConcurrency` 5 | tutor | FR-EXM-04, FR-AI-02/04 |
| `exams-grader-symbolic` | Lambda **Python 3.13** arm64, zip (SymPy + mpmath ≈ 60 MB) | 1,769 MB (1 vCPU), timeout 10 s, reserved 50. Invoked synchronously (`RequestResponse`) by `exams-api` and the auto-submit worker. Safe parser (no `sympify` on raw input), 2 s per-expression budget. SnapStart off at launch (see ADR-C7) | exams | FR-EXM-03 |
| Domain bus `domain-bus` | EventBridge custom bus (classic) | Customer-managed KMS key. Resource policy allows `PutEvents` only from the module roles in the same account. Archive `domain-archive` with 30-day retention. About 15 rules, one per consuming module | platform/integration | NFR-03, PRV-05 |
| Schema registry `qmath.domain` | EventBridge Schema Registry | JSONSchemaDraft4 schemas generated from `contracts/events/*.schema.json` by CDK. Discovery enabled in **dev only** | platform/integration | NFR-03, NFR-11 |
| Consumer queues `{module}-events-q` + `{module}-events-dlq` | SQS Standard | SSE-KMS (CMK), `enforceSSL`, long poll 20 s, visibility = 6 × function timeout, `maxReceiveCount` 5, DLQ retention 14 days, DLQ depth > 0 alarm | each consumer | NFR-02, NFR-09 |
| Bus delivery DLQ `domain-bus-target-dlq` | SQS | Rule-target DLQ. Policy limited to `events.amazonaws.com` with `aws:SourceArn` = rule ARNs and `aws:SourceAccount` | platform | NFR-02 |
| Exam auto-submit | EventBridge Scheduler, group `exam-autosubmit` | One-time `at()` per attempt, `FlexibleTimeWindow OFF`, `ActionAfterCompletion DELETE`, target SQS `exams-autosubmit-q`, retry for 24 h / 185 attempts, DLQ `exams-autosubmit-dlq` | exams | FR-EXM-01 |
| Planner reminders | EventBridge Scheduler, group `planner-reminders` | One-time schedule per reminder in the student's timezone, target SQS `planner-reminders-q` | planner | FR-PLN-02 |
| Cron jobs | EventBridge Scheduler, group `cron` | See flow F14. Timezone `Europe/Stockholm` | per owner | PRV-04, FR-PLN-02 |
| Analytics aggregation workflow | Step Functions Standard | Athena `StartQueryExecution.sync` (CTAS/INSERT into aggregates), then a Glue partition update. About 10 transitions per day | analytics | PRV-04, FR-ANL-03 |
| Stripe webhook receiver `billing-stripe-webhook` | Lambda Node.js 22.x | 256 MB, 10 s. Secret fetched via the Parameters and Secrets extension (5-minute cache) | billing | C-02, PRV-06 |
| Stripe event queue `billing-stripe-events.fifo` | SQS FIFO | `MessageGroupId` = Stripe customer ID, dedup ID = `evt_…` id, DLQ `.fifo`, `maxReceiveCount` 8 | billing | C-02 |
| Feature flags and maintenance | AWS AppConfig: application `qmath`, environment `{env}` | Profiles `feature-flags` (AppConfig Feature Flags type) and `maintenance` (JSON Schema validator). Strategy `AllAtOnce` for maintenance and `Linear10PercentEvery1Minute` for flags. Lambda extension polls every 45 s | admin (writes), all (read) | FR-ADM-06 |
| Client config publisher | Lambda + AppConfig extension → EventBridge (default bus) | On `ON_DEPLOYMENT_COMPLETE`, writes the sanitized `config/client.json` to the web bucket (CloudFront TTL 60 s) | admin | FR-ADM-06, NFR-02 |
| Module admin ports `{module}-admin-port` | Lambda (IAM invoke only) | Invoked synchronously by `admin-bff` with an explicit command contract. The resource policy allows only the `admin-bff` role | each module | FR-ADM-03/04/07, NFR-07 |
| Circuit-breaker state | DynamoDB items in the owning module's table | `CB#bedrock#<modelId>` and `CB#stripe`, with a TTL-based open window | tutor, billing | NFR-02 |
| Idempotency records | DynamoDB items `IDEMP#<key>` in each module table | Powertools Idempotency, TTL 7 days (Stripe: 30 days) | each module | NFR-02 |
| GDPR export bucket prefix | S3 (owned by data domain) | `exports/{exportRequestId}/{module}.json` with a 7-day lifecycle | profile | PRV-05, FR-ADM-04 |

### 2.1 Lambda function inventory

| Function | Runtime | Mem MB | Timeout | Reserved conc. | Trigger |
|---|---|---|---|---|---|
| `profile-api` | node22 | 512 | 10 s | 50 | HTTP API |
| `profile-events` | node22 | 256 | 30 s | – | SQS `profile-events-q` (subscription.changed, gdpr.*) |
| `profile-gdpr-orchestrator` | node22 | 512 | 60 s | – | SQS (gdpr.erasure.completed, gdpr.export.part.ready) + Scheduler hourly check |
| `profile-cognito-triggers` | node22 | 256 | 5 s | – | Cognito post-confirmation, pre-token-generation (owned with the auth domain) |
| `content-api` | node22 | 512 | 10 s | **100** | HTTP API |
| `content-publisher` | node22 | 1024 | 120 s | 2 | Invoked by the admin port on publish; builds immutable JSON bundles to S3 and invalidates paths |
| `content-events` | node22 | 256 | 30 s | – | SQS |
| `exams-api` | node22 | 512 | 10 s | **100** | HTTP API |
| `exams-grader-symbolic` | python3.13 | 1769 | 10 s | 50 | Sync invoke |
| `exams-autosubmit` | node22 | 512 | 60 s | – | SQS `exams-autosubmit-q` (ESM max conc 10) |
| `exams-events` | node22 | 512 | 60 s | – | SQS (ai.grading.completed, content.published, subscription.changed, user.deleted) |
| `tutor-api` | node22 | 512 | 10 s | 20 | REST API (non-streaming routes) |
| `tutor-stream` | node22 | 512 | 150 s | **30 (cap)** | REST API streaming |
| `tutor-ai-grader` | node22 | 512 | 180 s | **5 (cap)** | SQS `tutor-ai-grading-q`, max conc 5 |
| `tutor-events` | node22 | 256 | 30 s | – | SQS (exam.started/submitted, subscription.changed, user.deleted) |
| `analytics-ingest` | node22 | 256 | 5 s | **30 (cap)** | HTTP API → Firehose `PutRecordBatch` |
| `analytics-transform` | node22 | 256 | 60 s | – | Firehose transformation (pseudonymize domain events) |
| `analytics-events` | node22 | 256 | 60 s | – | SQS (user.deleted, user.consent.changed) |
| `adaptive-api` | node22 | 512 | 10 s | – | HTTP API |
| `adaptive-engine` | node22 | 512 | 60 s | – | SQS `adaptive-events-q` (batch 10, max conc 10) |
| `planner-api` | node22 | 512 | 10 s | – | HTTP API (including the public iCal route) |
| `planner-reminders` | node22 | 256 | 30 s | – | SQS `planner-reminders-q` |
| `planner-jobs` | node22 | 512 | 300 s | – | Scheduler cron (digest, streak-at-risk) |
| `planner-events` | node22 | 256 | 30 s | – | SQS |
| `notifications-api` | node22 | 256 | 10 s | – | HTTP API |
| `notifications-dispatcher` | node22 | 512 | 60 s | – | SQS `notifications-events-q` (max conc 5, sized to the SES send rate) |
| `notifications-ses-feedback` | node22 | 256 | 30 s | – | SES event destination → EventBridge default bus → SQS |
| `gamification-api` | node22 | 512 | 10 s | – | HTTP API |
| `gamification-engine` | node22 | 512 | 60 s | – | SQS (max conc 10) |
| `billing-api` | node22 | 512 | 10 s | 20 | HTTP API |
| `billing-stripe-webhook` | node22 | 256 | 10 s | 20 | HTTP API route (`POST /webhooks/stripe`) |
| `billing-stripe-processor` | node22 | 512 | 30 s | 5 | SQS FIFO |
| `billing-events` / `billing-jobs` | node22 | 512 | 300 s | – | SQS (user.deleted) / Scheduler (daily reconciliation) |
| `admin-bff` | node22 | 1024 | 25 s | 10 | Admin HTTP API |
| `admin-client-config` | node22 | 256 | 30 s | 1 | AppConfig deployment event |
| `{module}-admin-port` (×8) | node22 | 512 | 20 s | – | IAM invoke from `admin-bff` |

The concurrency budget assumes a 1,000-concurrency account quota. Reserved concurrency totals 443, which leaves 557 unreserved (the minimum is 100). New accounts can start with a very low Lambda concurrency quota, so a quota increase to ≥ 1,000 in both dev and prod is a **pre-deployment step**. `Σ ESM MaximumConcurrency ≤ reserved` is enforced in a CDK Aspect.

---

## 3. Connections & flows

### 3.1 Numbered flows

1. **SPA → module API.** Browser → CloudFront `app.qmath.<tld>/api/*` (WAF: managed rules plus a 300 req/5 min/IP rate rule) → CloudFront Function (strips `/api`, adds `x-qmath-origin` secret header) → `origin-api.qmath.<tld>/{module}/v1/...` → HTTP API JWT authorizer (student pool, `aud` = SPA client) → module API Lambda. Sync HTTPS. The CloudFront cache policy is `CachingDisabled` except for the routes marked *cacheable* in 3.2.
2. **Admin SPA → admin API.** `admin.qmath.<tld>/api/*` (WAF IP allow-list) → `origin-admin-api.qmath.<tld>/admin/v1/...` → JWT authorizer (admin pool) → `admin-bff`. The BFF checks the `cognito:groups` claim against its route policy, writes an audit record (S3 Object Lock bucket via Firehose `admin-audit`) **before** and **after** the call, then calls `lambda:Invoke` (IAM) on the target `{module}-admin-port`. Sync.
3. **Tutor streaming.** SPA `fetch()` with `ReadableStream` → CloudFront `/api/tutor/*` (origin response timeout 60 s, which applies between chunks, keep-alive 60 s) → REST API Cognito authorizer → `tutor-stream` (STREAM proxy). The function loads the lesson or exercise context from the published content bundle on S3 or its local cache and checks the in-exam lock, the AppConfig flag `tutor.enabled`, the per-user quota and the global spend cap (conditional `UpdateItem` reservations). It also checks the circuit breaker, routes to a model and calls Bedrock `ConverseStream` (EU inference profile) with a Guardrail. Tokens stream back as SSE-formatted `text/event-stream` chunks (`event: token|done|error`). When the stream ends, the function writes the Q&A to the tutor table (TTL), reconciles actual token cost and emits `tutor.question.answered`.
4. **Exercise answer check (sync).** `POST /exams/v1/exercises/{id}/attempts` → `exams-api`. MC, true/false and numeric answers (tolerance plus unit normalization) are graded in-process. Symbolic answers go to `exams-grader-symbolic` (sync invoke, 10 s), with a fallback response of `{"status":"GRADING_DEFERRED"}` that is retried async if the grader fails. Step and free-text answers return `202` and send `ai.grading.requested` to the bus. Every attempt emits `exercise.attempted` (after AI items, on completion).
5. **Exam start → auto-submit.** `POST /exams/v1/exams` → generate a randomized instance (seeded PRNG for numeric parameters, stored in the attempt) → `PutItem` attempt `{status: ACTIVE, deadline}` → Scheduler `CreateSchedule exam-<attemptId>` at `deadline + 15 s` (target `exams-autosubmit-q`, input `{attemptId, userId}`) → emit `exam.started`. A manual submit performs the conditional update `ACTIVE→SUBMITTED` and a best-effort `DeleteSchedule`. When the schedule fires, `exams-autosubmit` performs the same conditional update with `reason=timeout`, which is a no-op if the attempt is already submitted. Answer autosaves (`PUT …/answers/{q}`) are rejected with `409 EXAM_CLOSED` once `now > deadline + 15 s`. A `GET` on an expired ACTIVE attempt also lazily triggers the submit, which acts as a self-healing backstop.
6. **Exam grading.** After a submit, the auto-gradable items are graded in `exams-autosubmit` or `exams-api`, with symbolic items going to the Python grader. If AI items exist, the module emits `ai.grading.requested` with S3 keys for the answers (it never sends inline answer text larger than 8 KB) and stores `status: GRADING_AI`. Otherwise it emits `exam.graded {final: true}`. A partial result `exam.graded {final: false}` is emitted immediately so dashboards update.
7. **Async AI grading.** Bus rule `tutor-ai-grading` → `tutor-ai-grading-q` → `tutor-ai-grader` (batch 1, max conc 5). The grader checks the requesting user's AI quota (the exam counts against the quota per FR-EXM-04) and the circuit breaker, then calls `Converse` with a rubric prompt and JSON output. It writes the step feedback to S3 and emits `ai.grading.completed`. If the breaker is open or Bedrock is throttling, the grader returns a batch item failure and sets the message visibility to 300–900 s with jitter. After 5 receives the message goes to the DLQ, and a daily redrive job plus an alarm handle it. If the quota is exhausted, the grader emits `ai.grading.completed {status: QUOTA_EXCEEDED}` and exams marks those items "needs self-review". `exams-events` consumes `ai.grading.completed`, finalizes the result and emits `exam.graded {final: true}`.
8. **Stripe Checkout.** SPA → `POST /billing/v1/checkout-session {priceId, locale}`. `billing-api` gets or creates the Stripe customer (metadata `qmathUserId`; idempotency key `cust-<userId>`), then calls `checkout.sessions.create` with `mode=subscription`, `client_reference_id=userId`, `locale=sv|en`, `success_url=/billing/success?session_id={CHECKOUT_SESSION_ID}`, `cancel_url` and `subscription_data.metadata.qmathUserId`, and returns `{url}`. The SPA redirects to the Stripe-hosted page, so no card data touches Qmath (PRV-06). On return, the SPA polls `GET /billing/v1/subscription` until the webhook has updated the entitlement, with a 30 s maximum before showing a "processing" state.
9. **Stripe Customer Portal.** `POST /billing/v1/portal-session` → `billingPortal.sessions.create({customer, return_url})` → `{url}`. Cancellation, plan change, payment method and invoices are all handled by Stripe and reflected back through webhooks.
10. **Stripe webhook.** Stripe → `app.qmath.<tld>/api/billing/v1/webhooks/stripe` (a WAF exception path for the Stripe body size; optionally an IP set of Stripe webhook IPs) → HTTP API route **without** a JWT authorizer → `billing-stripe-webhook`. The function takes the raw body (base64-decoded if `isBase64Encoded`, and **never** re-serialized JSON) and calls `stripe.webhooks.constructEvent(raw, sig, secret, tolerance=300)`; on failure it returns `400`. It then does a conditional `PutItem IDEMP#stripe#<evt.id>` (TTL 30 days); if the item exists it returns `200` (duplicate). Next it sends a message to `billing-stripe-events.fifo` (group = customer ID, dedup = event ID) and returns `200` in under 1 s. `billing-stripe-processor` handles `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed` and `charge.refunded`. For each it **re-fetches** the subscription from the Stripe API and writes the entitlement only if the stored `stripeUpdatedAt` is older (a version guard). It emits `subscription.changed`, `payment.failed` or `refund.issued`. Stripe retries non-2xx responses for up to 3 days, and the daily reconciliation job catches anything missed.
11. **Domain event publish and consume.** A producer Lambda calls `PutEvents` (batches of up to 10 entries) on `domain-bus` **after** its DynamoDB write commits. For events that must not be lost (`exam.graded`, `subscription.changed`, `user.deleted`, `gdpr.erasure.completed`), the write and the event go through a **transactional outbox**: an `OUTBOX#` item is written in the same `TransactWriteItems`, and a DynamoDB Stream on that table, filtered to `OUTBOX#`, publishes the event through a small `{module}-outbox-relay` Lambda. Rule → SQS (async; EventBridge retries for up to 24 h, then to the target DLQ) → ESM (batch 10, window 1 s, `ReportBatchItemFailures`) → consumer with idempotency on `detail.meta.eventId`.
12. **Analytics ingest.** SPA → `POST /analytics/v1/events` with `fetch(..., {keepalive: true})`. `navigator.sendBeacon` is **not** used because it cannot send the `Authorization` header. `analytics-ingest` validates the schema and size (≤ 50 events, ≤ 64 KB) and drops non-essential categories unless the `consent` claim or cached consent allows them (PRV-01/02). It replaces `sub` with the per-user random `pseudoId` from a cached lookup (PRV-03), calls Firehose `PutRecordBatch` and returns `202`. The SPA drops events after one retry, so an analytics failure never blocks the UI (FR-ANL-01). A domain-bus rule `analytics-domain-to-firehose` (the target is Firehose directly, with the transformation Lambda swapping `userId` for `pseudoId`) captures the learning events.
13. **GDPR erasure fan-out (PRV-05, FR-AUTH-04, FR-ADM-04).** `DELETE /profile/v1/me` (requires `auth_time` within the last 5 minutes and a typed confirmation) or the admin `DELETE /admin/v1/users/{id}` calls `profile-api`. That disables the Cognito user (`AdminDisableUser`), creates an `ERASURE#<id>` tracker listing the required modules, and emits `user.deleted` (through the outbox). Every module consumer deletes the user's data and emits `gdpr.erasure.completed {module}`. Planner deletes the user's Scheduler schedules. Billing cancels the subscription immediately and deletes the Stripe customer. Analytics deletes the `pseudoId` mapping, so the S3 Parquet rows become anonymous, and purges raw events still in the hot prefix. `profile-gdpr-orchestrator` marks each module done; when all are done it calls `AdminDeleteUser`, deletes the profile and emits `user.erasure.finalized`. An hourly Scheduler check alarms on any tracker older than 72 h. Exports follow the same pattern with `user.export.requested` → `gdpr.export.part.ready` → the orchestrator zips the parts and emits `user.export.ready` → notifications sends an email with an in-app link (presigned URL, 24 h).
14. **Scheduled jobs (EventBridge Scheduler, group `cron`, `Europe/Stockholm`):**

| Schedule | Cron | Target | Purpose |
|---|---|---|---|
| `analytics-daily-aggregate` | `cron(15 2 * * ? *)` | Step Functions `analytics-aggregate` | Athena CTAS of the previous day's raw events into aggregates (PRV-04, FR-ANL-03) |
| `retention-sweep` | `cron(30 3 * * ? *)` | Lambda per module (`{module}-jobs`, input `{job:"retention"}`) | Removes what TTL or S3 lifecycle cannot cover: tutor Q&A beyond the retention window that is still referenced, exam free-text answers in S3 after N months, unverified accounts after 30 days, expired iCal tokens (PRV-04) |
| `planner-daily-digest` | `cron(30 6 * * ? *)` | `planner-jobs` | Queries a GSI on `dueDate` for today's items and enqueues one `planner.reminder.due {kind: digest}` per opted-in user |
| `streak-at-risk` | `cron(0 19 * * ? *)` | `planner-jobs` | Users with an active streak and no activity today → `study.streak.at-risk` |
| `stripe-reconcile` | `cron(0 4 * * ? *)` | `billing-jobs` | Lists Stripe subscriptions updated in the last 48 h, diffs them against the table and repairs plus emits `subscription.changed` |
| `gdpr-tracker-check` | `rate(1 hour)` | `profile-gdpr-orchestrator` | Alarms on erasure or export trackers older than 72 h |
| `dlq-redrive-ai` | `cron(0 5 * * ? *)` | `tutor-jobs` | `StartMessageMoveTask` from `tutor-ai-grading-dlq` when the breaker is closed |
| `ai-spend-snapshot` | `rate(1 hour)` | `tutor-jobs` | Publishes the spend gauge metric and emits `ai.spend.threshold.crossed` once per threshold. Monthly counters use the key `SPEND#yyyy-mm`, so **no reset job** is needed |

15. **Feature flags and maintenance.** An admin calls `PUT /admin/v1/maintenance/{module}`. `admin-bff` writes the audit record, calls `CreateHostedConfigurationVersion`, then `StartDeployment` (strategy `AllAtOnce`, with a CloudWatch alarm rollback monitor). The Lambda extension in every function picks up the change within about 45 s, and the per-module middleware returns `503 {code:"MAINTENANCE", module, until, message_en, message_sv}` with `Retry-After`. Admin and health routes are exempt. An AppConfig → EventBridge extension notifies `admin-client-config`, which republishes `client.json` (flags safe for clients, plus maintenance per module) to S3, and the SPA re-polls it every 60 s.
16. **Notifications.** `notifications-events-q` → `notifications-dispatcher` writes in-app items to the notifications table (TTL 90 days). For email-enabled kinds it renders a template in the user's locale and calls SES `SendEmail` (configuration set with an event destination to EventBridge). ESM max concurrency 5 plus a token bucket in the code keeps it under the SES send quota. Bounces and complaints go to `notifications-ses-feedback`, which adds the address to the suppression list.

### 3.2 REST route catalogue (source for `contracts/api.md`)

Public base URL: `https://app.qmath.<tld>/api/{module}` (student) and `https://admin.qmath.<tld>/api/admin` (admin). All bodies are JSON (`application/json; charset=utf-8`) except where noted. Errors use RFC 9457 `application/problem+json` with `code` (for example `MAINTENANCE`, `QUOTA_EXCEEDED`, `EXAM_CLOSED`, `TIER_REQUIRED`, `TUTOR_UNAVAILABLE`, `BILLING_UNAVAILABLE`). Lists paginate by cursor (`?cursor=&limit=` ≤ 50). Mutating routes accept `Idempotency-Key`, which is mandatory on `POST /exams/v1/exams`, `/submit`, `/checkout-session` and `/refunds`. Locale comes from `Accept-Language` (`en`, `sv`).

#### profile (HTTP API, auth/profile module)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | student | Profile: displayName, locale, timezone, theme, tier, consent, createdAt |
| PATCH | `/v1/me` | student | Update displayName, locale (`en`/`sv`), timezone, theme. Emits `user.updated` |
| GET | `/v1/me/consent` | student | Current consent categories and policy version |
| PUT | `/v1/me/consent` | student | Set `{analytics, deviceSignals, marketingEmail, policyVersion}`. Emits `user.consent.changed` (PRV-01) |
| POST | `/v1/me/exports` | student | Request a GDPR data export. Returns `202 {exportRequestId}` (PRV-05) |
| GET | `/v1/me/exports/{exportRequestId}` | student | Export status and presigned download URL when ready |
| DELETE | `/v1/me` | student (`auth_time` ≤ 5 min) | Self-service account erasure. Returns `202 {erasureRequestId}` (FR-AUTH-04) |
| GET | `/v1/me/erasure/{erasureRequestId}` | student | Erasure status (works until finalization) |

Sign-up, sign-in, federation, MFA and password reset go straight from the SPA to Cognito (auth domain) and have no Qmath routes.

#### content (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/courses` | public, *cacheable 5 min* | Course catalogue for a locale (also mirrored as static `/content/{locale}/catalog.json`) |
| GET | `/v1/courses/{courseId}` | public, *cacheable 5 min* | Course outline: chapters, lessons, free/premium flags |
| GET | `/v1/courses/{courseId}/lessons/{lessonId}` | student+tier | Lesson body (Markdown, LaTeX, widget manifest) of the published version. Free lessons are also served statically from the CDN |
| GET | `/v1/lessons/{lessonId}/exercises` | student+tier | Exercise stems and metadata (no answers or solutions) |
| GET | `/v1/access` | student | Returns CloudFront signed cookies for `/content-premium/*` scoped to the tier (24 h); see ADR-C9 |
| PUT | `/v1/progress/lessons/{lessonId}` | student | Upsert progress `{status: started\|completed, timeSpentSec, lastSection}`. The first `completed` emits `lesson.completed` |
| GET | `/v1/progress` | student | Progress per course (completed lessons, percentages) |
| GET | `/v1/progress/courses/{courseId}` | student | Detailed per-lesson progress for a course |

#### exams (HTTP API; practice exercises and simulated exams)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/exercises/{exerciseId}/attempts` | student+tier | Submit an exercise answer. Sync grading (MC, true/false, numeric, symbolic) returns `200 {correct, score, feedback}`. AI-graded types return `202 {attemptId, status: GRADING_AI}` |
| GET | `/v1/exercises/{exerciseId}/attempts` | student | The student's attempt history for an exercise |
| GET | `/v1/exercise-attempts/{attemptId}` | student | Poll an async (AI) exercise attempt result with step feedback |
| GET | `/v1/exam-templates` | student | Available practice exams (`?courseId=`), with duration, question count, premium flag |
| POST | `/v1/exams` | student+tier, Idempotency-Key | Start an exam `{templateId \| practiceSet:{itemIds[]}, mode: timed\|adaptive}`. Returns attemptId, server `deadline`, randomized questions (no answers). Creates the auto-submit schedule. Emits `exam.started` |
| GET | `/v1/exams` | student | Attempt history (score, passed, duration, date) |
| GET | `/v1/exams/{attemptId}` | student | Attempt state: status, remaining seconds (server clock), saved answers |
| PUT | `/v1/exams/{attemptId}/answers/{questionId}` | student | Autosave one answer. Returns `409 EXAM_CLOSED` after deadline + grace |
| POST | `/v1/exams/{attemptId}/submit` | student, Idempotency-Key | Manual submit (idempotent). Emits `exam.submitted` |
| GET | `/v1/exams/{attemptId}/result` | student | Result: per-question score, step feedback, `gradingStatus: COMPLETE\|GRADING_AI\|PARTIAL` |
| GET | `/v1/exams/{attemptId}/review` | student | Post-exam review with solutions (only after `SUBMITTED`) |

#### tutor (REST API, stage `v1`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/conversations` | student | Create a conversation bound to a context `{contextType: lesson\|exercise\|examReview, contextId, locale}`. Rejected during an active exam (`409 IN_EXAM`) |
| GET | `/v1/conversations` | student | List the student's conversations (`?contextId=`) |
| GET | `/v1/conversations/{conversationId}` | student | Messages (questions and LaTeX answers) |
| POST | `/v1/conversations/{conversationId}/messages` | student+tier | **Streaming.** Ask a question and receive a `text/event-stream` of tokens. Checks quota and spend cap; `429 QUOTA_EXCEEDED` or `503 TUTOR_UNAVAILABLE` are sent before the stream opens |
| DELETE | `/v1/conversations/{conversationId}` | student | Delete a conversation (privacy) |
| POST | `/v1/messages/{messageId}/feedback` | student | Thumbs up/down plus an optional reason (quality signal) |
| GET | `/v1/quota` | student | Remaining daily and monthly AI quota for the tier (tutor plus AI grading) |

#### analytics (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/events` | student | Batch of client interaction events (≤ 50, ≤ 64 KB). Consent-gated, then Firehose. Returns `202` |
| POST | `/v1/anonymous-events` | public, WAF rate-limited 60/5 min/IP | Pre-login essential technical events only (errors, performance), with no identifiers |

#### adaptive (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/dashboard` | student | Smart dashboard: progress over time, strengths and weaknesses per topic, study habits, streak summary (FR-ADP-03) |
| GET | `/v1/recommendations` | student | Ranked "study next" items (topic, lesson, exercise set, exam practice) with reasons |
| POST | `/v1/recommendations/{recommendationId}/dismiss` | student | Dismiss or snooze a recommendation |
| GET | `/v1/mastery` | student | Mastery per topic (`?courseId=`) |
| POST | `/v1/practice-sets` | student+tier | Build an adaptive practice set `{courseId, size, focus: weak\|mixed}` and return item IDs to pass to `POST /exams/v1/exams` or exercises |

#### planner (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/items` | student | Items in a range (`?from=&to=&type=`) covering tasks, deadlines, exam dates and study sessions |
| POST | `/v1/items` | student | Create an item `{type, title, dueAt, courseId?, reminders:[{offsetMin, channels}]}`. Creates the Scheduler reminders |
| PATCH | `/v1/items/{itemId}` | student | Update an item (re-schedules reminders) |
| DELETE | `/v1/items/{itemId}` | student | Delete an item and its schedules |
| POST | `/v1/items/{itemId}/complete` | student | Mark done. Emits `planner.item.completed` and may update the streak |
| GET | `/v1/habits` | student | Habit chain: daily activity calendar, current and longest streak (FR-PLN-04) |
| GET | `/v1/ical-feed` | student | Current feed URL (shows whether one exists; the token is shown only on creation) |
| POST | `/v1/ical-feed` | student | Create or rotate the feed token (256-bit random, stored as SHA-256). Returns the URL once |
| DELETE | `/v1/ical-feed` | student | Revoke the feed |
| GET | `/v1/ical/{token}.ics` | ical-token (public route), *cacheable 15 min* | `text/calendar` feed for Google, Outlook and Apple (FR-PLN-03) |

#### notifications (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/inbox` | student | In-app notifications, newest first |
| GET | `/v1/inbox/unread-count` | student | Badge count (the SPA polls every 60 s while visible) |
| POST | `/v1/inbox/{notificationId}/read` | student | Mark one as read |
| POST | `/v1/inbox/read-all` | student | Mark all as read |
| GET | `/v1/preferences` | student | Channel preferences per kind (reminders, digest, achievements, exam results, billing) |
| PUT | `/v1/preferences` | student | Update preferences |
| POST | `/v1/unsubscribe` | public (signed token) | RFC 8058 one-click `List-Unsubscribe-Post` target |

#### gamification (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/city` | student | City state: level, buildings, population, available build points |
| POST | `/v1/city/placements` | student | Place or upgrade a building with earned points `{buildingType, x, y}` (validated server-side) |
| GET | `/v1/achievements` | student | Unlocked and next attainable achievements with progress |
| GET | `/v1/points` | student | Points ledger summary (earned by source: lessons, exercises, exams, streaks) |

#### billing (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/plans` | public, *cacheable 1 h* | Plans and prices in SEK (from config mirrored from Stripe Prices) |
| GET | `/v1/subscription` | student | Current entitlement `{tier, status, currentPeriodEnd, cancelAtPeriodEnd}` from DynamoDB (never calls Stripe) |
| POST | `/v1/checkout-session` | student, Idempotency-Key | Create a Stripe Checkout Session (subscription). Returns `{url}` |
| POST | `/v1/portal-session` | student | Create a Stripe Customer Portal session. Returns `{url}` |
| POST | `/v1/webhooks/stripe` | stripe-sig | Stripe webhook receiver (no JWT) |

#### admin (HTTP API, admin pool; groups `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | admin:any | Admin identity, groups, MFA method |
| GET | `/v1/users` | admin:support | Search users (`?q=` email prefix, userId, Stripe customer) |
| GET | `/v1/users/{userId}` | admin:support | User overview: profile, tier, last activity, flags (no learning content) |
| POST | `/v1/users/{userId}/suspend` | admin:support | Suspend `{reason}`: Cognito disable, global sign-out, emits `user.suspended` |
| POST | `/v1/users/{userId}/reinstate` | admin:support | Reinstate. Emits `user.reinstated` |
| POST | `/v1/users/{userId}/exports` | admin:support | GDPR export on behalf of the user |
| DELETE | `/v1/users/{userId}` | admin:super | GDPR erasure (same fan-out as self-service) |
| GET | `/v1/gdpr/requests` | admin:support | Export and erasure trackers with per-module status |
| GET | `/v1/users/{userId}/billing` | admin:finance | Subscription, invoices and charges (read through Stripe) |
| POST | `/v1/users/{userId}/refunds` | admin:finance, Idempotency-Key | Issue a refund `{chargeId, amount?, reason}` through the Stripe API. Emits `refund.issued` |
| POST | `/v1/users/{userId}/subscription/cancel` | admin:finance | Cancel immediately or at period end |
| POST | `/v1/users/{userId}/complimentary` | admin:super | Grant a complimentary premium tier until a date |
| GET | `/v1/cms/courses` | admin:cms-editor | List courses (all states) |
| POST | `/v1/cms/courses` | admin:cms-editor | Create a course (bilingual fields `title.en`, `title.sv`) |
| GET / PUT | `/v1/cms/courses/{courseId}` | admin:cms-editor | Read or update course metadata and structure |
| POST | `/v1/cms/courses/{courseId}/lessons` | admin:cms-editor | Create a lesson |
| GET | `/v1/cms/items/{itemId}` | admin:cms-editor | Any content item (lesson, exercise, visualization, exam question, exam template) |
| GET | `/v1/cms/items/{itemId}/versions` | admin:cms-editor | Version history |
| POST | `/v1/cms/items/{itemId}/versions` | admin:cms-editor | Save a new draft version (Markdown, LaTeX, widget refs per locale) |
| GET | `/v1/cms/items/{itemId}/versions/{version}` | admin:cms-editor | Read a version (diffable) |
| POST | `/v1/cms/items/{itemId}/versions/{version}/submit` | admin:cms-editor | draft → review |
| POST | `/v1/cms/items/{itemId}/versions/{version}/approve` | admin:cms-reviewer | review → approved (the reviewer must not be the author) |
| POST | `/v1/cms/items/{itemId}/versions/{version}/reject` | admin:cms-reviewer | review → draft with comments |
| POST | `/v1/cms/items/{itemId}/versions/{version}/publish` | admin:cms-reviewer | approved → published (bundle build, CDN invalidation, `content.published`) |
| POST | `/v1/cms/items/{itemId}/unpublish` | admin:cms-reviewer | Withdraw. Emits `content.unpublished` |
| POST | `/v1/cms/assets/upload-url` | admin:cms-editor | Presigned S3 PUT for images and widget bundles (content type and size limited) |
| GET | `/v1/cms/items/{itemId}/versions/{version}/preview` | admin:cms-editor | Rendered preview payload |
| GET / POST | `/v1/cms/question-bank` | admin:cms-editor | List or create exam questions (answer key, tolerance, units, symbolic form, rubric for AI) |
| PUT | `/v1/cms/question-bank/{questionId}` | admin:cms-editor | Update a question (versioned like the other items) |
| GET | `/v1/flags` | admin:super | Current feature flags (AppConfig) |
| PUT | `/v1/flags/{flagKey}` | admin:super | Set a flag and its attributes, then deploy |
| GET | `/v1/maintenance` | admin:support | Maintenance state per module |
| PUT | `/v1/maintenance/{module}` | admin:super | Enable or disable maintenance `{enabled, until, message_en, message_sv}` |
| GET | `/v1/health` | admin:support | Per-module health: alarm states, p95 latency, 5xx rate, DLQ depths, breaker states |
| GET | `/v1/costs` | admin:super | Month-to-date AWS cost (Cost Explorer, cached 6 h) and AI spend versus cap |
| GET / PUT | `/v1/ai/spend-cap` | admin:super | Read or set the global monthly AI cap and per-tier quotas |
| GET | `/v1/ops/dlqs` | admin:super | DLQ list with depths and sample message IDs |
| POST | `/v1/ops/dlqs/{queue}/redrive` | admin:super | `StartMessageMoveTask` back to the source queue |
| POST | `/v1/ops/event-replays` | admin:super | Start an EventBridge archive replay `{from, to, ruleArns[]}` |
| GET | `/v1/audit` | admin:super | Query the admin audit log (`?actor=&target=&from=&to=`, through Athena) |

---

## 4. Security & IAM boundaries

- **Callers.** Student routes accept only student-pool JWTs: the HTTP API JWT authorizer checks `iss`, `aud` and `exp`, and the REST tutor API uses a Cognito authorizer. The admin API accepts only admin-pool JWTs, is reachable only through the admin distribution (WAF IP allow-list) and the admin domain, and the BFF re-checks groups per route. The student pool cannot call admin routes because the issuer differs (FR-ADM-01). Public routes are limited to the catalogue, plans, iCal (token), unsubscribe (HMAC-signed token), anonymous events (WAF rate-limited) and the Stripe webhook (signature).
- **Origin bypass.** `disableExecuteApiEndpoint` is set on every API. The `origin-api` custom domain is still publicly resolvable, so CloudFront injects the `x-qmath-origin` secret, which is rotated monthly through Secrets Manager plus CloudFront config. The module middleware rejects requests without it (`403`). Stage throttling is the backstop.
- **Entitlements.** The tier comes from the module's own copy of the entitlement (kept current by `subscription.changed`), not only from the JWT custom claim. The claim (added by the pre-token-generation trigger) is a UI hint only, because token lifetime would otherwise leave a cancelled user premium for up to an hour.
- **Least privilege.** Each function has its own role. API Lambdas can only reach their own module's table (`dynamodb:*Item`/`Query` on table and GSI ARNs), `events:PutEvents` on `domain-bus` with the condition `events:source = qmath.<module>`, and `appconfig:GetLatestConfiguration` / `StartConfigurationSession` for their profile. `tutor-*` are the only roles with `bedrock:InvokeModel*` / `Converse*` on the EU inference-profile ARNs and `bedrock:ApplyGuardrail`. `billing-*` are the only roles with the Stripe secrets. `admin-bff` is the only role with `lambda:InvokeFunction` on the `*-admin-port` functions, `appconfig:StartDeployment`, `events:StartReplay` and `sqs:StartMessageMoveTask`. Scheduler roles can only `sqs:SendMessage` to their target queue. `exams-api` has `scheduler:CreateSchedule`/`DeleteSchedule` only on `schedule/exam-autosubmit/*` plus `iam:PassRole` on its Scheduler role.
- **Resource policies.** SQS queue policies allow `events.amazonaws.com` / `scheduler.amazonaws.com` with `aws:SourceArn` (rule or schedule-group ARN) **and** `aws:SourceAccount`, to prevent the confused-deputy problem. The bus policy denies `PutEvents` from principals outside the account. Admin-port functions have no Function URL and allow only the `admin-bff` role.
- **Encryption.** TLS 1.2+ everywhere (CloudFront, custom domains, SDK). SQS uses SSE-KMS with a per-environment CMK `alias/qmath-messaging`. The EventBridge bus and archive use a CMK. Scheduler uses a CMK for schedule payloads. Lambda environment variables use the default key and hold no secrets.
- **Secrets.** Secrets Manager holds `billing/stripe-api-key` (restricted key: Checkout, Portal, subscriptions read, refunds, customers), `billing/stripe-webhook-secret`, `edge/origin-verify-secret` and `analytics/pseudo-salt`. They are read through the Parameters and Secrets Lambda extension with a 5-minute cache. There are separate Stripe accounts or keys for dev (test mode) and prod (live). The SPA receives only the Stripe publishable key, through `client.json`, and only if it is needed.
- **Input hardening.** The SymPy grader never calls `sympify`/`eval` on user input. It uses a whitelisted tokenizer and grammar to build the expression tree, with a size limit (2 KB) and a per-expression CPU budget. Tutor prompts treat lesson context as data, and Guardrails are applied to input and output. Analytics payloads are schema-validated and capped.
- **Events carry no direct PII.** There are no emails or names, only `userId` (Cognito `sub`) and IDs. The 30-day archive retention therefore stays within the GDPR erasure window, and replay after an erasure is safe because consumers drop events for tombstoned users (`TOMBSTONE#<userId>` kept 35 days in each module).
- **Admin audit.** Every admin route writes a before/after record (actor sub, groups, IP, route, target, payload hash, outcome) to Firehose `admin-audit`, which delivers to S3 with Object Lock (owned by the security domain) (NFR-07).

---

## 5. Data stores & events

### 5.1 Stores owned or used by this domain
- Per-module DynamoDB tables (owned by each module, designed by the data domain) also hold `IDEMP#`, `OUTBOX#`, `CB#`, `TOMBSTONE#` and `SPEND#`/`QUOTA#` (tutor) items.
- SQS: `{module}-events-q` and DLQs, `exams-autosubmit-q`, `tutor-ai-grading-q`, `planner-reminders-q`, `billing-stripe-events.fifo`, `notifications-ses-feedback-q`.
- EventBridge: `domain-bus`, archive `domain-archive` (30 days), registry `qmath.domain`, Scheduler groups `exam-autosubmit`, `planner-reminders` and `cron`.
- AppConfig: `qmath/{env}/feature-flags` and `qmath/{env}/maintenance`.

### 5.2 Bus layout and delivery contract
- **Buses.** `domain-bus` holds all application events. The **default bus** receives AWS service events only (AppConfig deployment, SES feedback, Step Functions failures, Scheduler). There is no cross-account bus, because dev and prod are separate accounts with separate buses.
- **Envelope.** `source: "qmath.<module>"`, `detail-type: "<entity>.<pastTenseVerb>"`, and the detail:
  ```json
  { "meta": { "eventId": "01JF…ULID", "schemaVersion": 1, "occurredAt": "2026-11-30T10:00:00Z",
              "correlationId": "…", "causationId": "…", "producer": "exams-api" },
    "data": { … } }
  ```
  Payloads must be ≤ 8 KB (the bus limit is 256 KB), with large blobs held in S3 and referenced by key. Breaking changes require a new `detail-type` suffix (`.v2`), and additive changes bump `schemaVersion`.
- **Routing.** One rule per consuming module, matching `source` + `detail-type` lists, targets that module's SQS queue. The rule retry policy has a maximum event age of 24 h and 185 retries, with the target DLQ `domain-bus-target-dlq`. Consumer ESMs use batch 10, a 1 s window, `ReportBatchItemFailures`, `maxReceiveCount` 5 and an alarm on DLQ messages > 0 for 5 minutes.
- **Delivery semantics.** Delivery is at-least-once and unordered. Consumers are idempotent on `meta.eventId` and use `occurredAt`/version guards for state (for example, they ignore an `exam.submitted` that arrives after `exam.graded`).
- **Replay.** The admin route or a runbook calls `StartReplay` from `domain-archive` to specific rule ARNs. Consumer idempotency records expire after 7 days, so replays that are older than that reprocess the events, which is the intended way to rebuild read models. Replayed events carry `replay-name`, and consumers can log or branch on it.
- **Schema registry.** Schemas are authored in `contracts/events/` and deployed to `qmath.domain` by CDK. CI validates producer fixtures against them and generates TypeScript types (`@qmath/events`). Discovery is on in dev to catch undeclared events.

### 5.3 Event catalogue

| detail-type | source | Key `data` fields | Producer | Consumers |
|---|---|---|---|---|
| `user.created` | qmath.profile | userId, locale, signUpMethod (email\|google\|microsoft\|apple), createdAt | profile (Cognito post-confirmation) | notifications (welcome), gamification (seed city), adaptive (init profile), analytics (Firehose) |
| `user.updated` | qmath.profile | userId, changed[] (locale, timezone, displayName) | profile | planner (timezone → reschedule), notifications (locale) |
| `user.consent.changed` | qmath.profile | userId, analytics, deviceSignals, marketingEmail, policyVersion | profile | analytics (consent cache), notifications (marketing opt-in) |
| `user.suspended` / `user.reinstated` | qmath.profile | userId, reasonCode, actor (adminId) | profile (via admin port) | tutor, billing (flag only), notifications |
| `user.deleted` | qmath.profile | userId, erasureRequestId, requestedBy (self\|admin), requestedAt | profile (outbox) | **all modules**: content, exams, tutor, analytics, adaptive, planner, notifications, gamification, billing |
| `gdpr.erasure.completed` | qmath.<module> | erasureRequestId, userId, module, deletedCounts | every module | profile (gdpr-orchestrator) |
| `user.erasure.finalized` | qmath.profile | erasureRequestId, finalizedAt (no userId needed beyond tombstones) | profile | admin (tracker view) |
| `user.export.requested` | qmath.profile | exportRequestId, userId | profile | all modules holding user data |
| `gdpr.export.part.ready` | qmath.<module> | exportRequestId, module, s3Key, bytes | every module | profile (gdpr-orchestrator) |
| `user.export.ready` | qmath.profile | exportRequestId, userId, expiresAt | profile | notifications |
| `content.published` | qmath.content | itemType (course\|lesson\|exercise\|visualization\|examQuestion\|examTemplate), itemId, version, courseId, topicIds[], locales[] | content | exams (question bank read model), adaptive (topic graph), tutor (context cache) |
| `content.unpublished` | qmath.content | itemType, itemId, version | content | exams, adaptive, tutor |
| `lesson.completed` | qmath.content | userId, courseId, lessonId, topicIds[], timeSpentSec, completedAt, locale | content | adaptive, gamification, planner (habit chain), analytics |
| `exercise.attempted` | qmath.exams | userId, exerciseId, lessonId, topicIds[], attemptNo, answerType, gradingMode (auto\|symbolic\|ai), correct, score, maxScore, durationSec, hintsUsed | exams | adaptive, gamification, planner, analytics |
| `exam.started` | qmath.exams | userId, attemptId, templateId, courseId, mode, deadline, questionCount | exams | tutor (in-exam lock), analytics |
| `exam.submitted` | qmath.exams | userId, attemptId, reason (manual\|timeout), submittedAt, durationSec, pendingAiItems | exams | tutor (release lock), analytics |
| `ai.grading.requested` | qmath.exams | requestId, kind (exercise\|exam), attemptId, userId, tier, items[{questionId, answerS3Key, rubricRef, maxScore}] | exams | tutor (`tutor-ai-grading-q`) |
| `ai.grading.completed` | qmath.tutor | requestId, attemptId, status (COMPLETED\|QUOTA_EXCEEDED\|FAILED), items[{questionId, score, feedbackS3Key}], model, inputTokens, outputTokens | tutor | exams |
| `exam.graded` | qmath.exams | userId, attemptId, templateId, courseId, score, maxScore, passed, durationSec, attemptNo, final, perTopic[{topicId, score, max}] | exams (outbox) | adaptive, gamification, notifications (`final` only), planner (habit), analytics |
| `tutor.question.answered` | qmath.tutor | userId, conversationId, messageId, contextType, contextId, topicIds[], model, inputTokens, outputTokens, costMicroUsd, latencyMs, difficultyTags[] (no text) | tutor | adaptive (difficulty signals, FR-AI-05), analytics |
| `ai.quota.exceeded` | qmath.tutor | userId, tier, window (daily\|monthly), resetsAt | tutor | notifications (in-app), analytics |
| `ai.spend.threshold.crossed` | qmath.tutor | month, thresholdPct (50\|80\|100), spendUsd, capUsd | tutor | admin (dashboard), notifications (ops email to the admin list). The ops SNS topic is set by observability |
| `ai.circuit.changed` | qmath.tutor | modelId, state (OPEN\|HALF_OPEN\|CLOSED), reason | tutor | admin (health), and drives the SPA tutor banner through `client.json` |
| `profile.mastery.updated` | qmath.adaptive | userId, courseId, topics[{topicId, mastery 0–1, delta}] | adaptive | planner (suggested sessions), tutor (personalisation hint), analytics |
| `recommendation.updated` | qmath.adaptive | userId, recommendationId, nextItem {type, id}, reasonCode | adaptive | notifications (in-app nudge, rate-limited) |
| `planner.item.completed` | qmath.planner | userId, itemId, itemType, completedAt | planner | gamification |
| `planner.reminder.due` | qmath.planner | userId, itemId, reminderId, kind (item\|digest), itemType, title, dueAt, channels[], locale | planner | notifications |
| `study.streak.updated` | qmath.planner | userId, currentDays, longestDays, date | planner | gamification, adaptive (habits) |
| `study.streak.at-risk` | qmath.planner | userId, currentDays | planner | notifications |
| `achievement.unlocked` | qmath.gamification | userId, achievementId, category, unlockedAt, pointsAwarded | gamification | notifications, adaptive (achievements in profile), analytics |
| `city.level.changed` | qmath.gamification | userId, previousLevel, level | gamification | notifications, analytics |
| `subscription.changed` | qmath.billing | userId, subscriptionId, previousTier, tier (free\|premium), status (active\|trialing\|past_due\|canceled\|incomplete), currentPeriodEnd, cancelAtPeriodEnd, changeReason, stripeEventId | billing (outbox) | profile (tier claim source), tutor (quota tier), content (entitlement), exams (entitlement), adaptive, notifications, analytics |
| `payment.failed` | qmath.billing | userId, invoiceId, attemptCount, nextAttemptAt | billing | notifications |
| `refund.issued` | qmath.billing | userId, refundId, amountMinor, currency, initiatedBy | billing | notifications |
| `config.deployed` | qmath.admin | profile (feature-flags\|maintenance), version, modulesInMaintenance[] | admin-client-config | analytics (annotation), admin |

Internal, off-bus messages (direct SQS, not domain events): the exam auto-submit trigger, the planner reminder trigger, Stripe raw events and SES feedback.

---

## 6. Cost drivers

Assumptions: at 1k registered students, about 500 MAU, about 3M API requests/month (including analytics), 30k tutor answers (15 s average stream), 50k symbolic checks, 2k AI-graded items and 300k domain events. 10k is ×10. Prices are eu-north-1 list prices, approximate, to be verified with the Pricing API before publishing. Free tiers are applied where they are permanent (Lambda 400k GB-s plus 1M requests, SQS 1M, Scheduler 14M, Step Functions 4k transitions).

| Item | 1k USD/mo | 10k USD/mo | Notes |
|---|---|---|---|
| API Gateway HTTP APIs (×10) | 3.0 | 30 | About USD 1.0–1.1 per million requests. Separate APIs per module cost nothing extra |
| API Gateway REST (tutor) | 0.2 | 1.5 | About USD 3.5 per million plus streaming. The volume is small |
| Lambda: API handlers and consumers | 1.0 | 15 | 512 MB arm64, about 80 ms average. Mostly within the free tier at 1k |
| Lambda: `tutor-stream` | 3.0 | 30 | Billed for wall-clock time spent waiting on Bedrock (30k × 15 s × 0.5 GB). Biggest compute line; see ADR-C3 |
| Lambda: Python grader | 0.4 | 4 | 1.77 GB × 300 ms average (warm) |
| Lambda: AI grader | 0.2 | 2 | Bedrock cost is in the AI domain |
| EventBridge custom events | 0.3 | 3 | USD 1 per million. Rules → SQS delivery is free |
| EventBridge archive and replay | <0.1 | 0.5 | KB-sized events |
| Schema registry | 0 | 0 | Discovery only in dev (5M events/month free) |
| SQS (≈15 queues, including idle ESM long-polling) | 3.5 | 6 | Each idle Lambda SQS ESM makes about 0.5–0.7M receive calls/month, so idle polling dominates at 1k. This is the price of the per-consumer queue isolation |
| EventBridge Scheduler | 0 | 0 | About 20k exam and 50k reminder schedules/month at 1k, and about 700k at 10k: within the 14M free tier |
| Step Functions (analytics aggregation) | 0 | 0.1 | About 300 transitions/month |
| AppConfig | 0.5 | 2 | Extension polls every 45 s only while execution environments are warm |
| Secrets Manager | 1.6 | 2 | 4 secrets plus cached reads |
| CloudWatch Logs from these functions (observability domain) | 2 | 15 | JSON, INFO level, 30-day retention. Debug sampling 1% |
| X-Ray (5% sampling) | 0 | 2 | |
| **Total compute and integration** | **≈ 14** | **≈ 113** | Excludes Bedrock, DynamoDB, S3, CloudFront, WAF, Firehose/Athena, SES and Cognito |
| Option: SnapStart on the Python grader | (+5–8) | (+5–8) | Snapshot cache charge for about 1.7 GB, always cached. Enable only if the p95 of `Check answer` exceeds 2 s |
| Option: Step Functions instead of Scheduler for auto-submit | (+1) | (+10) | About 4 transitions per exam × 100k exams. Rejected |

---

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| Bedrock throttling, outage or EU capacity issue | Tutor answers and AI grading only | Per-model DynamoDB circuit breaker opens after ≥ 5 throttles or 5xx in 60 s, stays open 60 s, then half-opens with one probe (conditional write). Router fallback is Sonnet → Haiku → `503 TUTOR_UNAVAILABLE`. `tutor-stream` reserved concurrency 30 caps both spend and account-concurrency use. AI grading messages wait in SQS (visibility backoff) while exams show `GRADING_AI` and auto-graded scores. The SPA hides the tutor panel when `client.json` has `tutor.available=false`. Lessons and exams are unaffected (NFR-02) |
| AI spend cap reached | AI features for everyone | The conditional spend reservation denies calls, so the tutor returns `429 QUOTA_EXCEEDED` (global) and grading emits `QUOTA_EXCEEDED` items marked for self-review. The admin is alerted at 50, 80 and 100% |
| Stripe outage or latency | Checkout, portal and admin refunds | 5 s timeouts, `maxNetworkRetries: 2`, a breaker (`CB#stripe`), and `503 BILLING_UNAVAILABLE` with a UI banner. Entitlement reads come from DynamoDB, so existing subscribers keep access. Webhooks are retried by Stripe for 3 days and the daily reconciliation repairs drift |
| Missed or out-of-order Stripe webhook | One user's entitlement | The processor re-fetches the subscription from Stripe, applies a version guard and reconciles nightly. FIFO per customer serialises processing |
| Content API down | Premium lesson fetch (if served by the API) | Published bundles are static on S3/CloudFront with signed cookies valid for 24 h, so lessons still render. Progress writes are queued in the SPA (`localStorage`) and retried |
| Exams API or Lambda error during an exam | Active attempts | Answers autosave locally and re-sync. The server deadline is authoritative. Scheduler auto-submit works independently of the API (SQS → worker). Exams has 100 reserved concurrency, so it cannot be starved by tutor or analytics bursts |
| Scheduler delivery failure | Auto-submit or a reminder is late | Scheduler retries for 24 h, then sends to the DLQ with an alarm. Lazy submit on the next `GET`. Reminders are best-effort and the digest is a second path |
| SymPy pathological input (hang or memory blow-up) | One request | Per-expression CPU budget, 2 KB input cap, 10 s function timeout, reserved 50. The grader returns `UNDETERMINED`, which is treated as a manual or AI review fallback |
| Poison event in a consumer | One consumer's queue | `ReportBatchItemFailures` → DLQ after 5 receives, an alarm, admin redrive. Other consumers of the same event are unaffected (separate queues) |
| EventBridge to SQS delivery failure (KMS or policy misconfiguration) | One rule | Rule target DLQ plus a `FailedInvocations` alarm. Replay from the archive after the fix |
| Producer crash after the DB write and before `PutEvents` | Lost event | Transactional outbox for critical events. Non-critical events (analytics-only) accept rare loss |
| Analytics pipeline failure (Firehose or ingest) | Analytics only | Separate API, reserved cap 30, and the SPA fires and forgets. Learning flows never wait on analytics (FR-ANL-01) |
| A module's DynamoDB throttling or hot partition | That module | On-demand tables per module, SDK adaptive retry, and the module's own API returns `503` while others continue |
| AppConfig unavailable | Flag refresh | The extension serves the last cached config. A cold start with no config falls back to defaults bundled in code (all modules enabled, the tutor flag on) |
| Lambda account concurrency exhaustion | Everything unreserved | Reserved concurrency guarantees content and exams and caps the noisy functions. An alarm fires at 80% of `ConcurrentExecutions` |
| Maintenance mode left on by mistake | One module | The `until` field auto-expires in middleware, the admin health page highlights it, and the change is audit-logged |

**Frontend graceful degradation contract.** The SPA loads `client.json` at boot and every 60 s. Each module UI sits behind an error boundary and a feature check: the tutor panel, gamification city, recommendations and notifications badge are optional and collapse to a placeholder. The lesson renderer, exercise checker and exam runner are core and get retries with backoff plus local persistence. Every `503` with `code=MAINTENANCE` shows the bilingual module message.

---

## 8. eu-north-1 availability notes

| Service or feature | Status for eu-north-1 | Fallback |
|---|---|---|
| API Gateway HTTP, REST and WebSocket APIs, custom domains, mixed HTTP+REST mappings on one regional domain | Available | – |
| **REST API response streaming** (`STREAM` transfer mode, integration timeout > 29 s) | Recent feature; **verify in eu-north-1 before the build** | Lambda Function URL (`RESPONSE_STREAM`) behind CloudFront with OAC for Lambda. The function verifies the Cognito JWT with `aws-jwt-verify`, and the SPA sends the `x-amz-content-sha256` header on POST |
| Lambda arm64, Node.js 22, Python 3.13, response streaming through Function URLs | Available | – |
| Lambda SnapStart for Python | Verify the region and pricing | Lazy imports, 1,769 MB memory, accept the cold start |
| Lambda Web Functions (new form factor) | Not assumed; verify | Stay on Event Functions (ADR-C3) |
| EventBridge custom bus, archive and replay, Schema Registry, Scheduler | Available (classic). The **new custom event bus (`eventsv2`)** is unverified in this region | Classic bus (chosen) |
| Step Functions Standard with the Athena `.sync` integration | Available | – |
| AppConfig and the Lambda extension layer (arm64 ARN for eu-north-1) | Available. Pin the eu-north-1 layer ARN | – |
| SES (sending, configuration sets, event destinations) | Available in eu-north-1 | eu-west-1 (EU) if a feature is missing |
| Bedrock Claude | Through the **EU cross-region inference profile** (`eu.anthropic…`) from eu-north-1. Owned by the AI domain | Inference stays in EU regions only (PRV-07) |
| Stripe | Processes card data on Stripe's side (EU entity). Qmath stores only customer and subscription IDs | – |

---

## 9. Diagram notes

**Containers or groups**
- *Edge* (from the edge domain): CloudFront `app` (with the `/api/*` behaviour and CloudFront Function), CloudFront `admin` (`/api/*`), and WAF.
- *API layer, eu-north-1*: the custom domain `origin-api` holding ten mapping nodes: nine HTTP APIs and one REST API (tutor, labelled "streaming"). The custom domain `origin-admin-api` holds the admin HTTP API. JWT authorizer icons are attached: student pool to the student APIs, admin pool to the admin API.
- *One box per module* (10 boxes plus the admin box), each holding its API Lambda, worker Lambdas, its DynamoDB table and its SQS queue and DLQ. The exams box also contains the Python grader, the `exam-autosubmit` Scheduler group and `exams-autosubmit-q`. The tutor box contains `tutor-stream`, `tutor-ai-grader`, `tutor-ai-grading-q` and a Bedrock icon (outside the region box, labelled "EU inference profile"). The billing box contains the webhook Lambda, the `stripe-events.fifo` queue and the processor. The planner box contains the `planner-reminders` Scheduler group.
- *Integration backbone*: the `domain-bus` (centre), the archive, the schema registry, the target DLQ and the `cron` Scheduler group.
- *Config*: AppConfig (flags and maintenance) with dotted lines to every Lambda box, plus `admin-client-config` → S3 `client.json`.
- *External*: Stripe (Checkout, Portal, Webhooks) and the SES → student email.

**Edges** (solid = sync, dashed = async)
1. SPA → CloudFront → `origin-api` → module API (solid, "JWT").
2. Admin SPA → admin CF → admin API → `admin-bff` → `*-admin-port` (solid, "IAM invoke").
3. SPA ⇠ tutor REST ⇠ `tutor-stream` ⇄ Bedrock (solid, "SSE stream").
4. Every module Lambda → `domain-bus` (dashed, "PutEvents"). `domain-bus` → each module's queue (dashed, labelled with the main detail-types).
5. `exams-api` → Scheduler `exam-autosubmit` → `exams-autosubmit-q` → `exams-autosubmit` (dashed).
6. `exams` → bus `ai.grading.requested` → `tutor-ai-grading-q` → `tutor-ai-grader` → Bedrock. Grader → bus `ai.grading.completed` → exams.
7. `exams-api` → `exams-grader-symbolic` (solid, "sync invoke").
8. Stripe → CF → billing API → `billing-stripe-webhook` → `stripe-events.fifo` → processor → bus `subscription.changed`. `billing-api` → Stripe (Checkout and Portal sessions). Browser ⇄ Stripe hosted pages.
9. `user.deleted` fan-out: a single bold edge from bus to "all modules" with the return edge `gdpr.erasure.completed` → profile orchestrator.
10. Analytics: `analytics-ingest` → Firehose. bus → Firehose (rule target) via the transform Lambda.
11. Cron Scheduler → Step Functions (analytics), `planner-jobs`, `billing-jobs`, retention sweepers.
12. `notifications-dispatcher` → SES → student. SES events → default bus → `notifications-ses-feedback`.

A separate small diagram should show the **timed-exam sequence** (start → schedule → manual submit or timeout → grade → AI → graded) and the **Stripe sequence**.

---

## 10. ADR candidates

| # | Decision | Options considered | Recommendation | Rationale |
|---|---|---|---|---|
| ADR-C1 | API topology | (a) one shared HTTP API with route ownership; (b) one HTTP API per module on a shared custom domain; (c) one Lambdalith API | **(b)** | Independent deploy, throttling, logs and rollback per module (NFR-01/05). No cost difference (pay per request). The 300-route limit per API is never shared. A shared API (a) couples deployments across stacks |
| ADR-C2 | HTTP vs REST | HTTP API everywhere; REST everywhere; mixed | **HTTP API by default, REST only for the tutor** | HTTP API is about 70% cheaper with a native JWT authorizer. WAF is applied at CloudFront instead. REST is used only where its exclusive feature (response streaming) is needed |
| ADR-C3 | Tutor streaming transport | REST API streaming; Function URL + CloudFront OAC; API GW WebSocket; Lambda Web Functions | **REST API response streaming**, with Function URL + OAC as the fallback if the region lacks it | Managed Cognito auth and throttling before invoke, a plain HTTP `fetch` stream, no connection table. WebSocket adds state, a 10-minute idle disconnect and a 128 KB frame limit for a request/response pattern. The Function URL path pushes auth and rate-limiting into code and needs POST body hashing for OAC. Web Functions (Node server, active-CPU billing) could cut the largest Lambda line, Bedrock wait time, by about 70%: revisit at 10k if `tutor-stream` exceeds USD 30/month and the form factor is GA in eu-north-1 |
| ADR-C4 | Event bus | Classic custom bus + rules → SQS; new custom event bus (`eventsv2`) with subscribers; SNS + SQS | **Classic custom bus** at launch, with migration through bus bridging later | Every needed feature (archive and replay, schema registry, CMK, target DLQ, SQS targets) is proven in eu-north-1 and in CDK L2. The new bus's regional availability and CDK support are unverified. The event contract is bus-agnostic, so migration is a routing change |
| ADR-C5 | Consumer buffering | Rule → Lambda direct (async invoke + on-failure destination); rule → SQS → Lambda | **SQS per consuming module** | Concurrency control (`MaximumConcurrency`), redrive, depth metrics and isolation. Costs about USD 3–4/month in idle polling, which is acceptable. Direct invoke remains an option for low-value consumers if cost pressure appears |
| ADR-C6 | Timed exam auto-submit | Scheduler one-time schedule; Step Functions Standard Wait; DynamoDB TTL; cron sweeper every minute | **Scheduler `at()` + SQS + conditional write** | About USD 0 compared with about USD 10/month for Step Functions at 10k. Second-level precision versus TTL's up-to-48 h lag. A sweeper running every minute would cost about 43k invocations/month and add lag. Deletion is automatic |
| ADR-C7 | SymPy grader packaging and cold start | zip on-demand; container image; SnapStart; Provisioned Concurrency | **zip, 1,769 MB, lazy import, SnapStart off at launch** | SymPy fits the zip limit. Provisioned Concurrency is always-on cost. SnapStart adds about USD 5–8/month, so enable it only if the `Check answer` p95 exceeds 2 s |
| ADR-C8 | Where Bedrock calls live | Each module calls Bedrock; a central AI gateway (tutor module) | **Tutor module is the only Bedrock caller**, with AI grading through events | One owner for quotas, the spend cap, Guardrails, the breaker and model routing (FR-AI-02..04). Exams survive a tutor outage |
| ADR-C9 | Premium lesson delivery | API Lambda per lesson; CloudFront signed cookies on static bundles | **Signed cookies + static bundles** | Lessons stay readable through API outages (NFR-02) and Lambda cost is near zero. Exam questions and answers are never static. Cookie revocation is limited by the 24 h TTL, which is acceptable for lesson text |
| ADR-C10 | Stripe integration | Webhook → Lambda (verify) → SQS FIFO; Stripe Event Destinations to Amazon EventBridge (partner source) | **Webhook + signature verification + FIFO** | Works independently of Stripe's partner-event regional support. Verification and idempotency are explicit and testable. The EventBridge destination is an option to revisit, as it would remove the secret |
| ADR-C11 | Admin access to module data | Admin reads module tables directly; per-module admin routes on a shared admin API; BFF + IAM-invoked admin ports | **BFF + admin ports** | Preserves data ownership, gives one audit choke point (NFR-07) and a single admin authorizer. Ports are deployed with their module |
| ADR-C12 | Critical event publishing | Publish after commit; transactional outbox through DynamoDB Streams | **Outbox for the 4 critical events**, direct publish elsewhere | Exactly-once intent for money, GDPR and grades without the cost on chatty events |
| ADR-C13 | GDPR erasure orchestration | Step Functions with task tokens; Durable Functions; event choreography + tracker | **Choreography + tracker + hourly check** | Modules stay decoupled and new modules just subscribe. The tracker's list of required modules is config. Step Functions would centralize knowledge of every module |

---

## 11. Interfaces with other domains / open risks

**Interfaces**
- **Edge/Security:** `/api/*` behaviours on both distributions, the CloudFront Function (strip `/api` plus the origin-verify header), WAF rules (rate limits; Stripe path exemption from body-size rules; anonymous-events limit), origin timeouts (tutor 60 s), signed-cookie key group for `/content-premium/*`, cache behaviours for the cacheable routes and `client.json`. Admin audit Firehose and Object Lock bucket. KMS keys `qmath-messaging` and `qmath-bus`.
- **Auth (Cognito):** two pools and app clients (the JWT authorizer audiences), groups in the admin pool, the post-confirmation trigger → `profile` (emits `user.created`), the pre-token-generation trigger adding `tier` and `consent` hints, `AdminDisableUser`/`AdminDeleteUser`/`AdminUserGlobalSignOut` rights for the profile and admin ports.
- **Data:** per-module table key designs must include `IDEMP#`, `OUTBOX#` (plus a stream with a filter), `CB#`, `TOMBSTONE#`, and the exams GSI by status/deadline and the planner GSI by `dueDate`. PITR and Backup apply to all tables. S3 buckets: content bundles, exam answers and AI feedback, exports.
- **AI:** model router policy, quota and spend tables (owned by the tutor module), Guardrail IDs, EU inference-profile ARNs, the rubric prompt contract for AI grading, and the token-to-cost table used for the spend reservation.
- **Analytics:** Firehose stream names, the transformation Lambda contract (`userId` → `pseudoId`), the pseudoId mapping location (profile or analytics) and its deletion on `user.deleted`, the Athena aggregation SQL owned by analytics.
- **Observability:** alarms (DLQ depth > 0, rule `FailedInvocations`, Scheduler `TargetErrorCount`, 5xx rate per API, p95 latency, `ConcurrentExecutions` > 80%, breaker open, AI spend thresholds), dashboards per module, X-Ray groups.
- **CI/CD:** a stack per module plus `platform-integration` (bus, archive, registry, cron group, AppConfig app) and `platform-api-domain` (custom domains and mappings). Each module stack imports the bus ARN and domain name through SSM parameters, **not** CloudFormation exports, to keep stacks independently deployable. CI runs contract tests against `contracts/api.md` (OpenAPI 3.1 per module) and `contracts/events`.

**Open risks**
1. **REST API streaming and SnapStart Python availability in eu-north-1** are unverified. The fallbacks are defined (§8).
2. **The Lambda concurrency quota in fresh accounts** may be far below 1,000, and the reservations (443) fail to deploy until it is raised. File the increase before the first prod deploy.
3. **CloudFront origin response timeout of 60 s** between stream chunks: the tutor must emit a heartbeat comment (`: ping`) every 15 s while Bedrock is "thinking" (extended reasoning).
4. **Scheduler quota** (default 1M schedules per account): at 10k students × 10 active reminders plus exam schedules this is about 120k, which is fine. Monitor it.
5. **Idle SQS polling cost** grows linearly with the number of consumer queues. Keep to one queue per consuming module, not one per event type.
6. **Event schema governance:** without CI enforcement, the bus becomes an untyped coupling point. Registry and contract tests are mandatory before more producers are added.
7. **Entitlement latency** after Checkout depends on webhook delivery, which is usually under 5 s. The SPA polls and shows a "processing" state; a manual "refresh entitlement" (`GET /billing/v1/subscription?sync=true`, rate-limited to 1/min) calls Stripe directly.
8. **Exam integrity:** the tutor in-exam lock depends on `exam.started` reaching the tutor module, normally in under 1 s. The resulting gap of a few seconds is accepted; a synchronous cross-module check was rejected because it would couple the tutor to exams availability.
9. The **USD 3,000 infrastructure ceiling** in the SRS is unconfirmed. Nothing here depends on it.
