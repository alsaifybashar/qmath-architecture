# 04 — Data & Storage

> Scope: databases per module, DynamoDB key design, S3 buckets, content delivery storage, analytics lake, backup/restore, GDPR export/erasure across stores.
> Region: eu-north-1 for all stores. Environments: `dev`, `prod` (separate accounts). Resource names use `qmath-{env}-…`; S3 bucket names append `-{accountId}` to avoid global-namespace collisions.
> Verification note: Aurora DSQL availability in eu-north-1 and DSQL support for AWS Backup were checked against AWS documentation (Nov 2026). Unit prices below are US-East list prices from the AWS pricing pages. Stockholm prices are typically equal or up to ~10% higher, so **re-check them on the eu-north-1 pricing pages before you commit a budget**: [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/on-demand/), [DSQL pricing](https://aws.amazon.com/rds/aurora/dsql/pricing/), [S3 pricing](https://aws.amazon.com/s3/pricing/), [AWS Backup pricing](https://aws.amazon.com/backup/pricing/).

## 1. Summary

- **DynamoDB on-demand is the only operational database at launch, with one table per module (10 module tables plus 1 restricted pseudonym table).** It has $0 idle compute, needs no VPC or NAT, gives single-digit-ms key lookups, and supports PITR and AWS Backup natively. Every access pattern in the SRS is key-based per student or per content document (C-06, NFR-04, NFR-05).
- **Aurora Serverless v2 is rejected.** It needs a VPC (Lambda in the VPC plus interface endpoints or the Data API), it has resume latency after auto-pause, and its floor is about $45/month at 0.5 ACU if it does not pause. **Aurora DSQL is the designated future relational store.** It is available in eu-north-1, needs no VPC, uses IAM auth, costs $0 when idle and integrates with AWS Backup. Its future job is a tenancy/reporting module (universities, licences, classes, teacher dashboards) fed by domain events (C-01, NFR-03). It is not used at launch, so the team runs one data technology.
- **Tenant-ready keys from day one.** Every partition key starts with `T#{tenantId}#` (`tenantId = "b2c"` at launch), so IAM `dynamodb:LeadingKeys` and per-tenant export/erasure work later without a key migration (C-01).
- **CMS is versioned in DynamoDB, and published content is served as immutable JSON bundles from S3 through CloudFront.** Students never call an API to read a lesson. Content-hashed paths mean only a small catalog file is invalidated on publish. **Premium bundles sit under a path that requires CloudFront signed cookies**, which the content API issues per entitlement. Draft content lives in a separate bucket that is never exposed (FR-ADM-07, FR-LRN-01, C-02).
- **Exams never read the content table at runtime.** The exams module keeps its own projection of the question bank, built from `content.published` events. A content/CMS outage therefore cannot break exams (NFR-02), and answer keys never reach a public bucket.
- **AI quotas and the global spend cap are atomic DynamoDB conditional counters.** The flow is reserve, then reconcile. The global counter is write-sharded (8 shards) and its reads are cached for 30 s (FR-AI-02, FR-AI-04).
- **Analytics path: consented events go to Firehose, which writes Parquet to S3 `raw/` with date partitions.** Raw is kept 30 days, which matches the GDPR one-month erasure deadline. Nightly jobs aggregate into **Iceberg tables in `curated/`** (row-level DELETE is possible), kept 24 months. Fully anonymous product aggregates (k ≥ 10) can be kept indefinitely. **Pseudonym IDs are random UUIDs held only in a separate KMS-isolated table with no reverse index.** Deleting the mapping unlinks all lake data (PRV-03, PRV-04).
- **Backup: PITR (35 days) on every table, plus an AWS Backup daily plan** (35-day retention plus a monthly copy kept 90 days) into a vault with a customer-managed KMS key, Vault Lock and a **same-region cross-account copy** to a backup account. Cross-region copy is **off by default** because the SRS says student data is "stored" in eu-north-1. It can be enabled to eu-central-1 or eu-west-1 if the product owner or DPO accepts that EU-only reading. Documented restore runbook RTO is about 2 to 4 h, against a requirement of ≤ 1 working day (C-07, NFR-12).
- **Admin audit log: synchronous S3 PutObject (one object per action) into an Object Lock (Compliance, 400 days) bucket before the admin action is acknowledged, plus a queryable DynamoDB index.** Records contain no direct PII (opaque IDs only) (FR-ADM-02, NFR-07).
- **GDPR export and erasure run as an event-driven fan-out.** Every module owns an export handler and an erase handler. An erasure ledger lives for the backup-retention window and is re-applied after any restore. Backups expire naturally (≤ 90 days), which the privacy notice states (PRV-05, FR-AUTH-04, FR-ADM-04).

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| `qmath-{env}-profile` | DynamoDB on-demand | PK/SK + 2 GSIs; PITR; deletion protection; SSE CMK `qmath-data`; Streams off | auth/profile | FR-AUTH-01..04, PRV-01, PRV-05 |
| `qmath-{env}-learner-model` | DynamoDB on-demand | Mastery/progress/habits; 1 sparse GSI (class, future teachers); PITR | auth/profile (adaptive engine) | FR-ADP-01..03, FR-EXM-05, FR-PLN-04 |
| `qmath-{env}-content` | DynamoDB on-demand | Versioned docs (HEAD + immutable versions per locale); 2 GSIs; Streams NEW_IMAGE → EventBridge Pipe (outbox) | content/CMS | FR-ADM-07, FR-LRN-01, C-04 |
| `qmath-{env}-exams` | DynamoDB on-demand | Question-bank projection, templates, attempts; 1 GSI; Streams → Pipe (outbox for `exam.graded`) | exams | FR-EXM-01..05 |
| `qmath-{env}-tutor` | DynamoDB on-demand | Conversations/messages; TTL 12 months on messages | tutor | FR-AI-01, FR-AI-05 |
| `qmath-{env}-ai-quota` | DynamoDB on-demand | Per-user daily/monthly counters (TTL), sharded global spend counter | tutor (AI gateway) | FR-AI-02..04, FR-EXM-04 |
| `qmath-{env}-planner` | DynamoDB on-demand | Tasks/deadlines/habits; GSI for iCal token; sparse reminder GSI | planner | FR-PLN-01..04 |
| `qmath-{env}-gamification` | DynamoDB on-demand | City state + idempotent ledger (TTL 90 d) | gamification | FR-GAM-01 |
| `qmath-{env}-billing` | DynamoDB on-demand | Subscription state, Stripe IDs only; GSI Stripe customer → user; webhook idempotency TTL 30 d; Streams → Pipe (outbox `subscription.changed`) | billing | C-02, PRV-06 |
| `qmath-{env}-notifications` | DynamoDB on-demand | In-app inbox (TTL 90 d), preferences | notifications | FR-PLN-02 |
| `qmath-{env}-admin` | DynamoDB on-demand | Audit index (TTL 400 d), DSR requests, erasure ledger (TTL 100 d) | admin | FR-ADM-02..04, PRV-05 |
| `qmath-{env}-pseudonym` | DynamoDB on-demand | `userId → pseudoId` only; **no reverse GSI**; separate CMK `qmath-pseudo`; PITR | auth/profile (privacy) | PRV-03 |
| `qmath-{env}-student-spa-{acct}` | S3 | Private, OAC only, BPA on, versioning, noncurrent expire 30 d, SSE-S3 | frontend | C-03 |
| `qmath-{env}-admin-spa-{acct}` | S3 | Same as above, separate CloudFront distribution | admin | FR-ADM-01 |
| `qmath-{env}-content-assets-{acct}` | S3 | CMS working store (drafts, original uploads); **never a CloudFront origin**; versioning; noncurrent 180 d; SSE-KMS `qmath-data` | content/CMS | FR-ADM-07 |
| `qmath-{env}-content-published-{acct}` | S3 | CloudFront origin (OAC) for `/content/*` and `/media/*`; content-addressed immutable keys; versioning; noncurrent 90 d; SSE-S3 (bundles are non-personal) | content/CMS | FR-LRN-01/02, C-04 |
| `qmath-{env}-analytics-lake-{acct}` | S3 + Glue Data Catalog | `raw/` (Parquet, expire 30 d), `curated/` (Iceberg, 24 mo), `aggregate/` (anonymous, no expiry); SSE-KMS `qmath-analytics`; versioning **off** (so expiry really deletes) | analytics | FR-ANL-01..03, PRV-03/04 |
| `qmath-{env}-athena-results-{acct}` | S3 | Expire 7 d; SSE-KMS | analytics | FR-ANL-03 |
| Athena workgroups | Athena (engine v3) | `product-analytics` (10 GB/query cutoff, enforced settings), `etl`, `privacy`, `ops` | analytics / admin | FR-ANL-03, PRV-05 |
| Firehose `qmath-{env}-events` | Amazon Data Firehose | Direct PUT; Parquet conversion via Glue schema; prefix `raw/events/dt=!{timestamp:yyyy-MM-dd}/`; buffer 128 MB/900 s | analytics | FR-ANL-01 |
| `qmath-{env}-gdpr-exports-{acct}` | S3 | SSE-KMS; expire 7 d; versioning off; pre-signed GET ≤ 15 min | admin (privacy) | PRV-05, FR-ADM-04 |
| `qmath-{env}-audit-log-{acct}` | S3 Object Lock | Object Lock **Compliance** 400 d (dev: Governance 1 d); versioning (required); SSE-KMS `qmath-audit`; expire 730 d | admin | FR-ADM-02, NFR-07 |
| `qmath-{env}-backups-{acct}` | S3 | Monthly DynamoDB export-to-S3 of `content` (portable CMS escrow), schema/DDL dumps; versioning; Object Lock Governance 90 d; expire 400 d | platform | NFR-12 |
| `qmath-{env}-logs-{acct}` | S3 | S3 server access logs, CloudFront standard logs; SSE-S3 (required for access-log targets); expire 90 d | platform | NFR-09 |
| `aws-waf-logs-qmath-{env}-{acct}` | S3 | WAF logs (name prefix mandated by WAF); expire 90 d | security | NFR-06 |
| Backup plan `qmath-{env}-daily` | AWS Backup | Daily 02:00 UTC, retain 35 d; monthly retain 90 d; selection by tag `backup=daily`; copy to backup-account vault | platform | C-07, NFR-12 |
| Vault `qmath-{env}-vault` | AWS Backup | CMK `qmath-backup`; Vault Lock (Governance first, Compliance after the first restore test) | platform | NFR-12 |
| KMS CMKs | KMS | `qmath-data`, `qmath-pseudo`, `qmath-analytics`, `qmath-audit`, `qmath-backup`; annual rotation | security/platform | NFR-06 |

## 3. Connections & flows

1. **Lesson read (hot path).** Browser → CloudFront `app.qmath.<tld>/content/v1/{locale}/…` → S3 `content-published` (OAC, SigV4). HTTPS, sync, no API call. Premium paths `/content/v1/premium/*` require **CloudFront signed cookies**. The content Lambda issues them (`GET /content/session`, Cognito JWT authorizer) after checking the entitlement (billing tier mirrored in the profile). Cookie TTL is 1 h, renewed silently.
2. **Catalog read.** Browser → CloudFront `…/content/v1/{locale}/catalog.json` (Cache-Control `max-age=60, s-maxage=300`) → S3. The catalog lists each course's current `contentHash` path. All other bundle files are immutable (`max-age=31536000, immutable`).
3. **CMS authoring.** Admin SPA → API GW (admin JWT authorizer, admin pool) → content Lambda → DynamoDB `content` (sync). Media upload: Lambda returns a pre-signed PUT (5 min, `Content-Type` and `content-length-range` constrained) → browser PUT to `content-assets/drafts/{docId}/{uploadId}`.
4. **Publish.** Admin "publish" → content Lambda runs a `TransactWriteItems` on `content`. It checks `status = approved` and `reviewer ≠ author`, updates `HEAD.publishedVersion[locale]`, and writes `PUBLISHLOG#…`. DynamoDB Stream (NEW_IMAGE, filter `entity = PUBLISHLOG`) → EventBridge Pipe → bus `qmath-{env}-domain` detail-type **`content.published`** (async, an outbox so no event is lost).
5. **Bundle build.** EventBridge rule → SQS `content-bundler` (DLQ) → bundler Lambda. The Lambda reads published versions, pre-renders Markdown/LaTeX (KaTeX) to a JSON AST, and copies referenced media from `content-assets` to `content-published/media/{sha256}.{ext}`. It writes `content/v1/{locale}/courses/{courseId}/{contentHash}/…json`, then the new `catalog.json`, then calls CloudFront `CreateInvalidation` for `/content/v1/*/catalog.json` (1 path, wildcard). IAM role auth throughout.
6. **Question-bank projection.** `content.published` (questions) → SQS `exams-qbank` → exams Lambda → upsert `QB#` items in `exams`. Async, idempotent on `(questionId, version)`.
7. **Exam attempt.** SPA → API GW (student JWT) → exams Lambda. The Lambda picks questions from the projection, draws parameters with a stored seed and writes the `ATTEMPT` item (`deadlineAt`). Auto-submit is an EventBridge Scheduler one-time schedule at `deadlineAt` (owned by the exams/integration domain). Grading writes scores, and the stream filtered on `status = GRADED` → Pipe → **`exam.graded`**.
8. **Profile update.** `exam.graded`, `lesson.completed`, `exercise.answered`, `tutor.answered` → SQS `learner-model` → profile Lambda → conditional `UpdateItem` on `learner-model` (idempotent via a `lastEventIds` set or `EVT#` items with TTL 7 d).
9. **AI quota check.** Tutor or AI-grading Lambda → `ai-quota`. It runs a `TransactWriteItems` that adds `estCost` to the user's `D#` and `M#` items (condition `< tierLimit`) and to a random global shard `GLOBAL#SPEND#{0-7}` (condition `< capPerShard`). After the Bedrock call, an `UpdateItem` reconciles the actual cost. The global total is read via `BatchGetItem` of 8 shards, cached 30 s in Lambda memory. When the total reaches ≥ 100%, a flag is set in AppConfig.
10. **Gamification.** `lesson.completed`, `exam.graded` and `habit.streak.updated` → SQS → gamification Lambda → a `TransactWriteItems` (Put `LEDGER#{eventId}` with `attribute_not_exists`, plus Update `CITY` with a `version` check). Emits **`city.updated`**.
11. **Billing.** Stripe → API GW `/webhooks/stripe` (signature verified with the secret in Secrets Manager) → billing Lambda → Put `STRIPEEVT#{id}` (`attribute_not_exists`, TTL 30 d), then Update `SUB`. Stream → Pipe → **`subscription.changed`**, which is consumed by profile (entitlement mirror), ai-quota (tier) and content (cookie entitlement).
12. **Analytics ingest.** SPA (batched, consent-gated) → API GW `/events` → ingest Lambda. The Lambda checks the consent state (`profile` GetItem, 5-min in-memory cache), maps `userId → pseudoId` (`pseudonym` GetItem; creates one on first use), strips direct identifiers and calls `PutRecordBatch` → Firehose → Parquet → `analytics-lake/raw/events/dt=…/`. Async from the learner's view, and failures are dropped/logged without touching learning flows (FR-ANL-01).
13. **Nightly curation.** EventBridge Scheduler 03:30 UTC → Step Functions → Athena (`etl` workgroup): `INSERT INTO curated.daily_activity` / `curated.ux_funnel` (Iceberg) from yesterday's raw partition, `aggregate.*` k-anonymous rollups, `OPTIMIZE … REWRITE DATA` weekly, `VACUUM` weekly.
14. **Admin action + audit.** Admin Lambda → (1) `s3:PutObject` to `audit-log/{yyyy}/{mm}/{dd}/{ulid}.json` with Object Lock retention inherited from the bucket default (sync, must succeed before the action proceeds) → (2) performs the action → (3) Put `AUDIT#` index item into `admin`.
15. **GDPR export.** Student or admin → privacy API → `admin` Put `DSR#{id}` → event **`privacy.export.requested`** → each module's export handler writes `gdpr-exports/staging/{dsrId}/{module}.json` and emits **`privacy.export.part.completed`** → the aggregator (Step Functions) zips to `gdpr-exports/exports/{dsrId}/qmath-export.zip` → **`privacy.export.ready`** → notifications email "your export is ready" (no link). In-app, after re-authentication, the privacy API mints a pre-signed GET with 5-min validity.
16. **GDPR erasure.** **`privacy.erasure.requested`** → per-module erase handlers (see §5). Each emits **`privacy.erasure.part.completed`**. The orchestrator writes `ERASED#{userId}` to `admin` (TTL 100 d), closes the DSR and writes an audit record.
17. **Backup.** AWS Backup → DynamoDB tables and the `content-assets`/`content-published` buckets daily, copied cross-account to `qmath-backup` vault in eu-north-1. Backup service role only.

## 4. Security & IAM boundaries

- **One IAM execution role per module Lambda**, scoped to its own table ARN(s) and `/index/*`. No module can read another module's table. Cross-module data moves only via events or APIs (NFR-01, NFR-02).
- **Tenant isolation hook:** policies include `dynamodb:LeadingKeys` `StringLike` `T#${tenant}#*` for future tenant-scoped roles (teacher/university APIs). At launch every role is pinned to `T#b2c#*` except platform/erasure roles.
- **Pseudonym table:** only `ingest` (GetItem/PutItem with `attribute_not_exists`) and `privacy-erasure`/`privacy-export` (GetItem/DeleteItem) may use the table or the `qmath-pseudo` key. Athena/analyst roles get **no** access, so re-identification is not possible from the lake (PRV-03).
- **Analytics lake:** analysts (Identity Center permission set `QmathAnalyst`, MFA) can read `curated/` and `aggregate/` only through the `product-analytics` workgroup. `raw/` is readable only by the ETL role. Lake Formation is not needed at launch; IAM prefix scoping is enough.
- **S3:** Block Public Access on at account and bucket level. ACLs disabled (BucketOwnerEnforced). Bucket policies deny `aws:SecureTransport = false`. CloudFront access uses OAC with an `AWS:SourceArn` condition on the distribution ARN. Draft/assets buckets deny all CloudFront principals explicitly.
- **Audit bucket:** Object Lock Compliance. The bucket policy allows `PutObject` only from the admin Lambda role and the security log reader, and denies `s3:PutBucketObjectLockConfiguration` and `s3:DeleteObjectVersion` for every principal (Compliance mode enforces immutability anyway).
- **Exports bucket:** only the privacy Lambdas may write. GET happens only via pre-signed URLs from the privacy role, with the `s3:signatureAge` condition ≤ 300000 ms.
- **Encryption at rest:** DynamoDB uses CMK `qmath-data` (the pseudonym table uses `qmath-pseudo`). S3 uses SSE-KMS with S3 Bucket Keys to cut KMS request cost, except public bundles, SPA and log buckets (SSE-S3). The backup vault uses `qmath-backup`, whose key policy grants the backup account for cross-account copy. **In transit:** TLS 1.2+ everywhere (SDK default, CloudFront TLSv1.2_2021).
- **Secrets:** Stripe webhook secret and CloudFront signed-cookie private key (key group) in Secrets Manager, rotated annually or on compromise. No DB passwords exist (DynamoDB uses IAM, and future DSQL uses IAM auth tokens).
- **Backup protection:** Vault Lock, plus a cross-account copy into a separate `qmath-backup` account (only the AWS Backup service and break-glass role have access), protects against ransomware or a compromised prod account. Deletion protection is on for all prod tables, and `RemovalPolicy.RETAIN` is set in CDK.
- **Observability on storage:** CloudTrail data events for the `audit-log`, `gdpr-exports` and `pseudonym` table only (cost-aware). S3 server access logs for `content-assets` and `gdpr-exports`. CloudWatch alarms on DynamoDB `ThrottledRequests`, `SystemErrors` and `UserErrors` spikes.

## 5. Data stores & events

### 5.1 Database selection per domain

| Domain | Access pattern | DynamoDB on-demand | Aurora Serverless v2 | Aurora DSQL | Decision |
|---|---|---|---|---|---|
| Content/CMS (versioning, states, bilingual) | Get doc + versions, list by course, review queue; tiny volume | Fits (HEAD + version items, GSIs) | Overkill, VPC | Good fit relationally | **DynamoDB** (one tech; reads go to S3 bundles anyway) |
| Student profile & mastery | Per-user get/update, high write rate | Ideal | — | OK, OCC conflicts on hot rows | **DynamoDB** |
| Exams (bank, params, attempts) | Per-user attempts, per-course bank | Ideal | — | OK | **DynamoDB** |
| Planner | Per-user lists, token lookup, time-bucket sweep | Ideal | — | OK | **DynamoDB** |
| Gamification (city) | Per-user document + idempotent ledger | Ideal | — | OK | **DynamoDB** |
| Billing/subscription | Per-user, Stripe-ID lookup, idempotency | Ideal (transactions) | — | OK | **DynamoDB** |
| Tutor Q&A logs | Append per user, TTL | Ideal (TTL free deletes) | — | No TTL | **DynamoDB** |
| AI quotas + global cap | Atomic counters, conditional | Ideal | — | OCC contention on global row | **DynamoDB** |
| Consent records | Per-user current state + history | Ideal | — | OK | **DynamoDB** (profile table) |
| Admin audit log | Append-only, immutable | Not immutable | — | Not immutable | **S3 Object Lock** + DynamoDB index |
| Future: tenants/licences/classes/teacher reporting | Joins, ad-hoc filters, roster queries | Weak | VPC, idle cost | **Best fit** | **DSQL later**, event-fed |

Aurora Serverless v2 is rejected on idle cost and VPC complexity: Lambdas in a VPC need interface endpoints (about $7–8 per endpoint per AZ per month) or the RDS Data API, and auto-pause has resume latency. DSQL is kept for the future because it removes both problems. Its limits are no extensions, no triggers and optimistic concurrency, and none of these block reporting workloads. Early teacher dashboards can also be served from the `learner-model` class GSI plus Athena `curated/` aggregates before DSQL is introduced.

### 5.2 DynamoDB tables

All tables use: on-demand capacity, **table-level `MaxReadRequestUnits`/`MaxWriteRequestUnits` set as a cost guardrail** (for example 2,000/1,000 at launch), PITR 35 days, deletion protection in prod, Standard table class (switch `tutor` to Standard-IA if it exceeds about 50 GB), tags `module=…` and `backup=daily`, and table name injected into the Lambda via env var. Key notation: `T#{t}` = tenant (`b2c`), `U#{uid}` = Cognito `sub`, IDs are ULIDs (time-sortable).

**`qmath-{env}-profile`** (auth/profile)
| Item | PK | SK | Notes |
|---|---|---|---|
| Profile | `T#{t}#U#{uid}` | `PROFILE` | displayName, locale, emailHash, status (active/suspended), tier mirror, createdAt |
| Consent state | `T#{t}#U#{uid}` | `CONSENT` | map purpose → {granted, version, ts} |
| Consent history | `T#{t}#U#{uid}` | `CONSENTLOG#{ts}` | append-only proof of consent (PRV-01) |
| Settings | `T#{t}#U#{uid}` | `SETTINGS` | theme, notification prefs |
- GSI1 `GSI1PK = T#{t}#EMAIL#{sha256(lower(email))}`, `GSI1SK = U#{uid}`: admin exact search by email (the hash avoids storing the email in two places; the email itself lives in Cognito).
- GSI2 (sparse) `GSI2PK = T#{t}#STATUS#suspended`, `GSI2SK = {updatedAt}`: admin list of suspended accounts.
- Patterns: get my profile and consent (1 Query `PK`); admin search by email; consent check by ingest (GetItem `CONSENT`).

**`qmath-{env}-learner-model`** (adaptive)
| Item | PK | SK | Notes |
|---|---|---|---|
| Skill mastery | `T#{t}#U#{uid}` | `SKILL#{courseId}#{skillId}` | p(mastery), attempts, correct, lastSeen, model params |
| Lesson progress | `T#{t}#U#{uid}` | `LESSON#{courseId}#{lessonId}` | status, timeSpent, completions |
| Daily habit | `T#{t}#U#{uid}` | `DAY#{yyyy-mm-dd}` | minutes, events, streak contribution |
| Exam summary | `T#{t}#U#{uid}` | `EXAM#{attemptId}` | score, pass, duration (from `exam.graded`) |
| Summary/recommendation | `T#{t}#U#{uid}` | `SUMMARY` | strengths, weaknesses, nextTopic (precomputed for the dashboard) |
| Event dedup | `T#{t}#U#{uid}` | `EVT#{eventId}` | TTL 7 d |
- GSI1 (sparse, future teachers) `GSI1PK = T#{t}#CLASS#{classId}`, `GSI1SK = U#{uid}#SKILL#{skillId}`: populated only when a student is enrolled in a class.
- Patterns: dashboard = Query `PK` with `begins_with(SK,'SKILL#{course}')` + Get `SUMMARY`; `DAY#` range for habit chains.

**`qmath-{env}-content`** (CMS)
| Item | PK | SK | Notes |
|---|---|---|---|
| Doc head | `T#{t}#DOC#{docId}` | `HEAD` | type (course/module/lesson/viz/question/examTemplate), courseId, order, per-locale `{draftV, reviewV, publishedV, status}`, authorId, reviewerId, `version` (optimistic lock) |
| Doc version | `T#{t}#DOC#{docId}` | `V#{000123}#{locale}` | immutable; Markdown+LaTeX body inline if < 300 KB, else `bodyS3Key` in `content-assets/versions/`; widget refs; changeNote |
| Review comment | `T#{t}#DOC#{docId}` | `REVIEW#{ts}` | reviewer notes |
| Publish log | `T#{t}#DOC#{docId}` | `PUBLISHLOG#{ts}` | triggers outbox stream |
- GSI1 `GSI1PK = T#{t}#STATUS#{status}#{locale}`, `GSI1SK = {updatedAt}`: review queue and draft lists (HEAD items only).
- GSI2 `GSI2PK = T#{t}#COURSE#{courseId}`, `GSI2SK = {type}#{order}`: course tree for the CMS editor.
- Stream: NEW_IMAGE → Pipe (filter `SK begins_with PUBLISHLOG`) → `content.published`.
- Bilingual: each locale has an independent version and state, so the Swedish translation can lag English without blocking publish. The bundler marks missing locales so the client can fall back to the other language.

**`qmath-{env}-exams`**
| Item | PK | SK | Notes |
|---|---|---|---|
| Question (projection) | `T#{t}#QB#{courseId}` | `Q#{topicId}#{questionId}` | type, difficulty, paramSpec (ranges/constraints), answerSpec (SymPy expr, tolerance, units), contentVersion |
| Exam template | `T#{t}#QB#{courseId}` | `TPL#{templateId}` | durationSec, blueprint (topic × count × difficulty) |
| Attempt | `T#{t}#U#{uid}` | `ATT#{attemptId}` | templateId, seed, status (OPEN/SUBMITTED/GRADING/GRADED), startedAt, deadlineAt, score, pass |
| Attempt question | `T#{t}#U#{uid}` | `ATT#{attemptId}#Q#{nn}` | questionId, drawn params, student answer, auto/AI grade, step feedback (keeps each item < 400 KB) |
| AI grading job | `T#{t}#U#{uid}` | `ATT#{attemptId}#AIJOB#{nn}` | status, tokens, cost |
- GSI1 (sparse) `GSI1PK = T#{t}#TPL#{templateId}`, `GSI1SK = {submittedAt}`: per-template statistics and future teacher views.
- Patterns: draw questions = Query `QB#{course}` `begins_with Q#{topic}` (cached in Lambda); load attempt = Query `PK` `begins_with ATT#{id}`; my attempts = Query `begins_with ATT#` with a projection filter.
- Stream NEW_IMAGE → Pipe (filter `status = GRADED` on `ATT#` root) → `exam.graded`. No TTL (attempts are part of the student record until erasure).

**`qmath-{env}-tutor`**
| Item | PK | SK | Notes |
|---|---|---|---|
| Conversation | `T#{t}#U#{uid}` | `CONV#{convId}` | lessonId/exerciseId context, title, createdAt, `expiresAt` |
| Message | `T#{t}#U#{uid}` | `MSG#{convId}#{ts}` | role, text (LaTeX), modelId, tokensIn/Out, costMicroUsd, difficulty tags, `expiresAt` |
- TTL `expiresAt` = +12 months (retention to be confirmed with the DPO; PRV-04). Patterns: list conversations, load a conversation (`begins_with MSG#{convId}`). Learning-difficulty signals go out as the `tutor.answered` event (no raw text) to the learner model.

**`qmath-{env}-ai-quota`**
| Item | PK | SK | Notes |
|---|---|---|---|
| User daily | `T#{t}#U#{uid}` | `D#{yyyy-mm-dd}` | requests, tokens, costMicroUsd; TTL +3 d |
| User monthly | `T#{t}#U#{uid}` | `M#{yyyy-mm}` | same; TTL +40 d |
| Global spend shard | `GLOBAL#SPEND#{0..7}` | `M#{yyyy-mm}` | costMicroUsd; TTL +400 d |
| Global config cache | `GLOBAL#CAP` | `M#{yyyy-mm}` | capMicroUsd, state (OK/WARN/BLOCKED) |
- Tier limits come from AppConfig, not this table. The global shard is not tenant-prefixed on purpose because it is a platform-level cap. A future per-tenant cap adds `T#{t}#SPEND#{n}`.

**`qmath-{env}-planner`**
| Item | PK | SK | Notes |
|---|---|---|---|
| Task / to-do | `T#{t}#U#{uid}` | `TASK#{taskId}` | title, due, done, courseId, `remindAt` |
| Deadline / exam date | `T#{t}#U#{uid}` | `DL#{yyyy-mm-dd}#{id}` | type, title |
| iCal token | `T#{t}#U#{uid}` | `ICAL` | tokenHash, createdAt (rotatable) |
- GSI1 `GSI1PK = ICAL#{sha256(token)}` → resolves the feed request to the user (the token itself is never stored).
- GSI2 (sparse) `GSI2PK = REMIND#{yyyy-mm-ddThh}#{shard 0..3}`, `GSI2SK = {uid}#{taskId}`: hourly reminder sweep. Attributes are removed after sending. Habit chains are read from `learner-model DAY#` via an API (not duplicated).

**`qmath-{env}-gamification`**
| Item | PK | SK | Notes |
|---|---|---|---|
| City | `T#{t}#U#{uid}` | `CITY` | level, grid/buildings JSON (< 50 KB), resources, `version` |
| Achievement | `T#{t}#U#{uid}` | `ACH#{achId}` | unlockedAt |
| Ledger | `T#{t}#U#{uid}` | `LEDGER#{eventId}` | points delta; TTL 90 d (idempotency + debugging) |

**`qmath-{env}-billing`**
| Item | PK | SK | Notes |
|---|---|---|---|
| Subscription | `T#{t}#U#{uid}` | `SUB` | tier, status, currentPeriodEnd, cancelAtPeriodEnd, stripeCustomerId, stripeSubscriptionId |
| Invoice ref | `T#{t}#U#{uid}` | `INV#{stripeInvoiceId}` | amount, currency, status, date (no card data; PRV-06) |
| Refund ref | `T#{t}#U#{uid}` | `REF#{stripeRefundId}` | amount, adminId |
| Webhook dedup | `STRIPEEVT#{eventId}` | `EVT` | TTL 30 d |
- GSI1 `GSI1PK = STRIPECUS#{customerId}` → user (webhook routing). Stream → Pipe (filter `SK = SUB`) → `subscription.changed`.

**`qmath-{env}-notifications`**: `T#{t}#U#{uid}` / `N#{ulid}` (title, body i18n key, read flag, TTL 90 d); `T#{t}#U#{uid}` / `PREFS`.

**`qmath-{env}-admin`**
| Item | PK | SK | Notes |
|---|---|---|---|
| Audit index | `AUDIT#{yyyy-mm}` | `{ts}#{ulid}` | adminId, action, targetUserId, s3Key; TTL 400 d |
| Audit by target | GSI1 `T#{t}#U#{uid}` | `{ts}` | "who touched this account" |
| DSR request | `DSR#{dsrId}` | `META` | type (export/erase), userId, status, per-module status map, deadline (+30 d) |
| Erasure ledger | `ERASED` | `U#{uid}` | erasedAt; **TTL 100 d** (> max backup retention 90 d) |
- GSI2 `GSI2PK = DSR#STATUS#{status}`, `GSI2SK = {createdAt}`: open DSR queue and SLA alarms.

**`qmath-{env}-pseudonym`**: `PK = U#{uid}` (tenant prefix `T#{t}#U#{uid}`), attribute `pseudoId` (random UUIDv4), `createdAt`. **No GSI, no Streams.** Not exported to the lake.

### 5.3 S3 buckets: configuration summary

| Bucket | Versioning | Lifecycle | Encryption | Public access | Notes |
|---|---|---|---|---|---|
| student-spa / admin-spa | On | Noncurrent expire 30 d; abort MPU 1 d | SSE-S3 | BPA; OAC only | `index.html` `no-cache`; hashed assets immutable; rollback = re-point to previous build prefix `builds/{gitSha}/` |
| content-assets | On | Noncurrent → expire 180 d; `drafts/` orphan cleanup by job; abort MPU 1 d | SSE-KMS + Bucket Key | BPA; no CloudFront | AWS Backup daily |
| content-published | On | Noncurrent expire 90 d; old `courses/*/{hash}/` superseded bundles expired by bundler after 30 d via tag `superseded=true` | SSE-S3 | BPA; OAC only | AWS Backup daily (rebuildable from `content` anyway) |
| analytics-lake | **Off** | `raw/` expire 30 d; `curated/` objects removed by Iceberg `VACUUM` (snapshots 7 d) and a 24-month row-retention DELETE job; `aggregate/` no expiry | SSE-KMS + Bucket Key | BPA | Partition projection on `dt`; no crawlers |
| athena-results | Off | Expire 7 d | SSE-KMS | BPA | |
| gdpr-exports | Off | `staging/` expire 1 d, `exports/` expire 7 d | SSE-KMS | BPA | Pre-signed GET 5 min |
| audit-log | On (required) | Expire current at 730 d; noncurrent 1 d | SSE-KMS | BPA | Object Lock Compliance default 400 d |
| backups | On | Expire 400 d | SSE-KMS | BPA | Object Lock Governance 90 d |
| logs, aws-waf-logs-* | Off | Expire 90 d | SSE-S3 | BPA | Contain IPs (personal data) |

### 5.4 Content delivery decision

Lessons are delivered as **static JSON bundles via CloudFront, not through an API**. That gives zero Lambda cost per lesson view, edge latency, and lessons that keep working when every backend module is down (NFR-02). Layout:

```
/content/v1/{locale}/catalog.json                                  (s-maxage 300, invalidated on publish)
/content/v1/{locale}/courses/{courseId}/{contentHash}/course.json   (immutable)
/content/v1/{locale}/courses/{courseId}/{contentHash}/lessons/{lessonId}.json
/content/v1/premium/{locale}/courses/{courseId}/{contentHash}/…    (signed cookies required)
/media/{sha256}.{ext}                                               (immutable)
```
Invalidation is one wildcard path per publish, far below the 1,000 free paths per month. Exam questions and answer specs are **never** placed in bundles. Practice exercises may include worked solutions (non-graded).

### 5.5 Analytics storage

- **Schema:** Glue database `qmath_{env}_analytics`. Table `raw_events` (Parquet, Snappy) with columns `pseudo_id, session_id, event_name, ts, course_id, lesson_id, props map<string,string>, device struct<…consented signals…>`. Partition `dt` uses **partition projection** (no crawler cost). Firehose uses this table's schema for record format conversion.
- **Client batching:** the client batches up to about 4 KB of events per Firehose record, because Firehose bills each record rounded up to 5 KB.
- **Curated (Iceberg, Glue catalog):** `curated.daily_activity` (pseudo_id, dt, course, minutes, events, completions), `curated.ux_funnel` (pseudo_id, dt, screen, action counts), `curated.tutor_topics` (pseudo_id, dt, topic, count). Partitioned `month(dt)`. Iceberg supports `DELETE WHERE pseudo_id = …` for erasure and 24-month retention.
- **Aggregate (anonymous):** `aggregate.ux_daily` and similar, with no pseudo_id, suppressed when the group size is < 10. Kept indefinitely.
- **Workgroups:** `product-analytics` (enforce workgroup config, results to `athena-results/product/`, `BytesScannedCutoffPerQuery` 10 GB), `etl` (Step Functions role), `privacy` (DSR jobs only), `ops` (logs/CUR).
- **Retention policy (proposed; DPO to confirm):** raw 30 d; curated 24 months; anonymous aggregates unlimited; tutor messages 12 months; notifications 90 d.

### 5.6 Backup & restore

| Store | Mechanism | RPO | Retention |
|---|---|---|---|
| All DynamoDB tables | PITR | ~seconds (latest restorable ≈ now − 5 min) | 35 d |
| All DynamoDB tables | AWS Backup daily + monthly, cross-account copy (same region) | 24 h | 35 d daily, 90 d monthly |
| content-assets, content-published | S3 versioning + AWS Backup for S3 daily | 24 h / per-object | 35 d |
| content table | Monthly DynamoDB export-to-S3 → `backups/` | 30 d | 400 d (CMS escrow, portable JSON) |
| SPA buckets | Versioning + rebuild from Git via pipeline | n/a | 30 d noncurrent |
| analytics-lake | **Not backed up**: raw is transient by design, curated rebuildable within raw retention, aggregates small (versioning off). Accept the loss risk. | — | — |
| audit-log | Object Lock (immutability is the protection) | — | 400 d locked |
| Cognito user pool | No native backup: nightly export of user attributes (no passwords) to `backups/` by the auth domain; federated users re-link | 24 h | 35 d |

**Cross-region copy:** technically allowed in AWS Backup (eu-north-1 → eu-central-1, for example). It is **off by default** because SRS §1 says student data is "stored and processed in eu-north-1". It is an ADR for the PO/DPO. Single-region protection is still strong: S3 and DynamoDB are multi-AZ, and the cross-account copy covers account compromise.

**Restore runbook (target ≤ 4 h, requirement ≤ 1 working day):**
1. Declare the incident and set AppConfig maintenance mode for the affected module (FR-ADM-06). Its writes stop and other modules keep running.
2. Identify the restore point (PITR timestamp just before the corruption, or an AWS Backup recovery point).
3. Restore to a **new table** `qmath-prod-{module}-r{yyyymmddhhmm}`. Use PITR `RestoreTableToPointInTime`, or AWS Backup restore from the local vault (or from the backup-account vault after first copying it back to prod). Re-apply the CMK, PITR and tags (restores do not carry over PITR, TTL, streams, autoscaling or tags: re-enable TTL and Streams explicitly).
4. **Replay the erasure ledger:** run the `privacy-reapply-erasure` Lambda against the restored table for every `ERASED#` user with `erasedAt` after the restore point.
5. Validate with smoke queries (row counts by item type, sample users) and a reconciliation job against events since the restore point, if needed.
6. Cut over by updating CDK context `tableOverrides.{module}` to the restored name and deploying the module stack only (the Lambda env var changes). Later, `cdk import` the restored table into the stack or keep the override until the next maintenance window.
7. Clear maintenance mode, write an audit record and do a post-mortem. Keep the old table for 7 d, then delete it.
- S3: restore objects via versioning (remove delete marker or copy a prior version), or AWS Backup S3 restore to a new bucket, then sync. Content can also be rebuilt by re-running the bundler on all published docs (`content.republish.requested`).
- **Quarterly restore drill** in the dev account using dev's own backups (prod student data must never enter dev), plus an annual prod drill restoring to a side table that is deleted afterwards. Record the measured RTO.

### 5.7 GDPR export & erasure per store

| Store | Export | Erasure |
|---|---|---|
| Cognito (auth domain) | Attributes | `AdminDeleteUser` (last step) |
| profile | All items under PK | Delete all items under PK |
| learner-model | All items | Delete all items under PK |
| exams | Attempts + answers | Delete `ATT#…` items |
| tutor | Conversations/messages | Delete all items |
| ai-quota | Monthly usage | Delete user items (global shards hold no user data) |
| planner | Tasks/deadlines | Delete all items; iCal token is thereby revoked |
| gamification | City, achievements | Delete all items |
| billing | Subscription, invoice refs | Cancel the subscription; delete `SUB`. **Invoice refs are retained** with userId replaced by a pseudonymous `customerRef` for the bookkeeping retention period (Swedish Bokföringslagen, 7 years; legal-obligation basis). Stripe customer deletion via API (Stripe keeps its own legally required records) |
| notifications | Inbox | Delete; SES suppression entry kept (legitimate interest; email hash) |
| pseudonym | pseudoId included in export | Run lake deletion first, then delete the mapping |
| analytics-lake | `privacy` workgroup query on `curated` by pseudoId → CSV | Iceberg `DELETE` on curated tables. Raw expires within ≤ 30 d (inside the GDPR one-month window). Aggregates are anonymous |
| content-assets | n/a (authored by staff) | n/a |
| audit-log | Records about the user (admin view) | **Not erased** (Object Lock; legal-obligation/legitimate-interest basis; opaque IDs only) |
| Backups / PITR | n/a | Not modifiable; expire within ≤ 90 d; erasure ledger re-applied on any restore; stated in the privacy notice |
| CloudWatch Logs | n/a | No PII-in-logs rule; retention 30 d |

### 5.8 Events (data-relevant)

Emitted (outbox via Streams + Pipes): `content.published`, `exam.graded`, `subscription.changed`.
Emitted (direct PutEvents): `exam.submitted`, `lesson.completed` (client-reported via content API), `tutor.answered`, `city.updated`, `ai.spend.threshold.crossed`, `privacy.export.requested`, `privacy.export.part.completed`, `privacy.export.ready`, `privacy.erasure.requested`, `privacy.erasure.part.completed`, `privacy.erasure.completed`, `content.republish.requested`.
Consumed: learner-model ← `exam.graded`, `lesson.completed`, `exercise.answered`, `tutor.answered`; gamification ← `lesson.completed`, `exam.graded`, `habit.streak.updated`; exams ← `content.published`; profile/ai-quota/content ← `subscription.changed`; every module ← `privacy.*.requested`.

## 6. Cost drivers

Assumptions at 1k registered students: 300 DAU, about 500 DynamoDB writes and 1,500 reads (eventually consistent, ≤ 4 KB) per DAU per day. About 60% consent to analytics, about 1,000 events per consenting DAU per day. 15 GB content/media. 10k is 10× the 1k figures. Prices are US-East list prices (see the verification note), so add about 10% for Stockholm.

| Service / item | 1k students (USD/mo) | 10k students (USD/mo) | Notes |
|---|---|---|---|
| DynamoDB writes (WRU $0.625/M) | ~3 (4.5 M) | ~28 (45 M) | Largest DB driver; transactions cost 2× |
| DynamoDB reads (RRU $0.125/M) | ~1 | ~8 | Eventual consistency halves the cost |
| DynamoDB storage ($0.25/GB) + PITR ($0.20/GB) | ~1 (2 GB) | ~9 (20 GB) | Tutor messages dominate |
| Streams + EventBridge Pipes (3 tables) | <1 | ~1 | |
| AWS Backup (DynamoDB warm $0.10/GB, S3 $0.05/GB, cross-account copy) | ~3 | ~12 | |
| S3 storage (all buckets, Standard) | ~2 (≈50 GB) | ~10 (≈350 GB) | Lake raw is capped by 30-day expiry |
| S3 requests | ~1 | ~5 | Mostly CloudFront misses + Firehose PUTs |
| Firehose (ingest $0.031/GB with 5 KB rounding + Parquet conversion) | ~1 | ~6 | Batching is essential |
| Athena ($5/TB scanned) + Glue catalog | ~2 | ~10 | Partition projection, curated Iceberg, 10 GB cutoff |
| KMS (5 CMKs × $1 + requests, Bucket Keys) | ~6 | ~9 | Mostly fixed |
| CloudFront content delivery (bundle/media bytes only) | ~0–2 | ~10 | Within the always-free 1 TB at 1k; networking domain owns the totals |
| CloudTrail data events (3 resources) | <1 | ~2 | Scoped |
| **Data & storage subtotal** | **≈ $20–25** | **≈ $110–120** | No always-on resources |

Avoided costs: Aurora Serverless v2 non-paused floor of about $45/month at 0.5 ACU plus interface endpoints of about $7–8 each per AZ per month. DSQL, if it is added later at low traffic, would be about $0–5/month (100k DPU and 1 GB free per month; then $8 per million DPU and about $0.33/GB-month).

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| DynamoDB table throttling or a hot key | One module | On-demand, ULID/uid keys spread partitions, global spend counter sharded ×8, reminder GSI sharded ×4; per-table max-throughput guard alarms |
| Runaway cost (bug loop) | Bill | Table `MaxWrite/ReadRequestUnits` caps, Budgets and anomaly alarms, SQS DLQs stop poison loops |
| CMS/content API down | Authors only | Students read immutable bundles from CloudFront/S3; exams use their own projection |
| Bundler fails | New publishes delayed | SQS retries + DLQ alarm; old catalog stays valid (atomic catalog swap, written last) |
| Bad publish (wrong content) | Students see bad lesson | Re-publish the prior version (HEAD pointer) → new bundle; S3 versioning; ≤ 5 min CloudFront TTL on catalog |
| Event lost between DB write and EventBridge | Profile/gamification drift | Streams + Pipes outbox for critical events; idempotent consumers; nightly reconciliation for learner-model |
| Firehose/analytics outage | Analytics gap only | Ingest Lambda fails open (drops events and logs a metric); learning unaffected (FR-ANL-01) |
| Accidental delete or corruption | One module's table or bucket | Deletion protection, PITR 35 d, AWS Backup, S3 versioning; runbook §5.6 |
| Prod account compromise or ransomware | All data | Cross-account Vault-Locked backup copy; Object Lock audit; MFA-only humans; SCP denying `DeleteBackupVault`/`DeleteTable` in prod except the break-glass role |
| Regional outage (eu-north-1) | Total | Accepted (99.5% best effort, single region). If the PO allows an EU cross-region backup copy, restore into eu-central-1 in about 1 day (would need a re-deploy of all stacks there) |
| Restored table contains erased users | GDPR breach | Mandatory erasure-ledger replay step before cutover |
| Iceberg metadata growth or small files | Athena cost and latency | Weekly `OPTIMIZE` + `VACUUM`; Firehose 900 s buffers |

## 8. eu-north-1 availability notes

- **Verified available:** Aurora DSQL (single-Region clusters; Stockholm is also listed for multi-Region peering), with AWS Backup support for DSQL.
- **Expected available, confirm during the CDK spike:** DynamoDB (PITR, TTL, Streams, on-demand max-throughput, AWS Backup advanced features for cross-account copy), EventBridge Pipes, Data Firehose with record format conversion, Glue Data Catalog, Athena engine v3 with Iceberg DML, S3 Object Lock, AWS Backup for S3 and cross-account copy.
- **Unverified, with fallback:** **S3 Tables** (managed Iceberg). If it is not in eu-north-1, or is costlier, use **self-managed Iceberg on a general-purpose bucket via the Glue catalog + Athena** (the default in this design). **Aurora PostgreSQL Express configuration** (no-VPC Aurora) region availability is unverified, which is not relevant since Aurora is rejected.
- CloudFront is global. Its ACM certificate must be in us-east-1 (metadata only, no student data). Edge caches hold only non-personal content bundles. Premium-cookie validation happens at the edge, and no personal data is cached.
- Cross-region backup copy targets inside the EU (eu-central-1, eu-west-1, eu-north-1's peers) are all supported if enabled later.

## 9. Diagram notes

- **Group "eu-north-1 / prod account / Data layer"** containing:
  - Sub-group "DynamoDB (on-demand, PITR)": 11 module tables (`profile`, `learner-model`, `content`, `exams`, `tutor`, `ai-quota`, `planner`, `gamification`, `billing`, `notifications`, `admin`) and a separately boxed `pseudonym` (red/"restricted" style, own KMS key icon).
  - Sub-group "S3 – delivery": `student-spa`, `admin-spa`, `content-published` (edges from the two CloudFront distributions via OAC; premium path labelled "signed cookies").
  - Sub-group "S3 – private": `content-assets`, `gdpr-exports`, `audit-log` (lock icon, "Object Lock Compliance 400 d"), `backups`, `logs`, `aws-waf-logs-*`.
  - Sub-group "Analytics lake": Firehose → `analytics-lake` (zones `raw/` 30 d, `curated/` Iceberg 24 mo, `aggregate/`) ↔ Glue Data Catalog ↔ Athena workgroups (`product-analytics`, `etl`, `privacy`); `athena-results`.
  - Sub-group "Protection": AWS Backup plan → `qmath-prod-vault` (KMS) → dashed edge "cross-account copy (same region)" to a **separate account box "qmath-backup"**. Optional dotted edge "cross-region (EU, PO decision)" to eu-central-1.
  - KMS keys as small icons attached: `qmath-data`, `qmath-pseudo`, `qmath-analytics`, `qmath-audit`, `qmath-backup`.
- **Edges:**
  - Each module Lambda → its own table (solid, sync).
  - `content`, `exams`, `billing` tables → "Streams → Pipes" → EventBridge bus (async; label detail-types).
  - Bundler Lambda: `content` + `content-assets` → `content-published` → CloudFront invalidation.
  - Ingest Lambda → `profile` (consent) and `pseudonym` → Firehose.
  - Admin Lambda → `audit-log` (sync, "before action") and `admin` table.
  - Privacy orchestrator (Step Functions) → fan-out events → all module tables; → `gdpr-exports`; Athena `privacy` workgroup → `curated`.
- **Future (greyed) node:** "Aurora DSQL – tenancy & reporting (teacher dashboards)" fed by EventBridge.

## 10. ADR candidates

1. **Primary operational database.** Options: DynamoDB on-demand / Aurora Serverless v2 / Aurora DSQL / mix. **Recommendation: DynamoDB on-demand for all launch modules.** Rationale: $0 idle, no VPC, every pattern is key-based, native TTL, Streams, PITR and Backup, one technology for a small team. DSQL is held for future relational reporting.
2. **Table topology.** Options: single-table for all modules / one table per module. **Recommendation: one table per module** (single-table design *within* a module). Rationale: independent deploy, failure isolation and IAM boundaries (NFR-01/02). The cost difference is nil with on-demand.
3. **Tenant-ready key prefix.** Options: add tenancy later / `tenantId` attribute only / `T#{tenant}#` PK prefix now. **Recommendation: prefix now.** Rationale: enables `LeadingKeys` isolation and per-tenant export with no migration (C-01).
4. **Content delivery.** Options: content API (Lambda + DynamoDB) / static S3 bundles via CloudFront / Vercel. **Recommendation: S3 JSON bundles + CloudFront, signed cookies for premium.** Rationale: near-zero cost per view, edge latency, survives backend outages.
5. **Exams' access to the question bank.** Options: read the content table directly / read private S3 bundle / own projection via events. **Recommendation: own projection.** Rationale: failure isolation, no answer keys in public paths.
6. **Analytics table format.** Options: plain Parquet only / Iceberg (Glue) for curated / S3 Tables / Redshift Serverless. **Recommendation: raw Parquet (30 d) + curated Iceberg via Glue on a GP bucket.** Rationale: row-level DELETE for GDPR and retention, no always-on compute. S3 Tables can be revisited if it is available in Stockholm.
7. **Pseudonymization.** Options: hashed userId / HMAC with secret / random UUID mapping table. **Recommendation: random UUID in an isolated table, no reverse index.** Rationale: deleting the mapping unlinks the data, and the ID cannot be recomputed from the userId.
8. **Erasure vs backups.** Options: per-user crypto-shredding keys / rewriting backups / let backups expire plus a re-apply ledger. **Recommendation: expiry (≤ 90 d) + erasure ledger replay on restore.** Rationale: standard regulator-accepted practice, without the KMS cost and complexity of per-user keys.
9. **Cross-region backup copy.** Options: none / EU region copy. **Recommendation: none at launch; cross-account same-region copy instead.** The PO/DPO decides whether "EU" satisfies the residency clause. If yes, enable copy to eu-central-1 (cost about +$0.02/GB transfer plus storage).
10. **Audit log store.** Options: CloudWatch Logs / DynamoDB / Firehose → S3 / direct S3 Object Lock. **Recommendation: direct S3 PutObject with Object Lock Compliance + DynamoDB index.** Rationale: synchronous, immutable, low volume. Firehose would add buffering and lossy failure modes.
11. **Outbox for critical events.** Options: emit after write / DynamoDB Streams + Pipes. **Recommendation: Streams + Pipes for `content.published`, `exam.graded`, `subscription.changed`;** emit directly elsewhere.

## 11. Interfaces with other domains / open risks

- **Compute/integration:** needs EventBridge Pipes from 3 table streams, SQS queues and DLQs listed in §3, a Step Functions privacy orchestrator, EventBridge Scheduler for exam auto-submit, nightly ETL and the hourly reminder sweep. Lambdas get table names via env vars and CDK `tableOverrides` context (restore runbook).
- **Networking/edge:** CloudFront behaviours `/content/*` and `/media/*` → `content-published` (OAC), `/content/v1/premium/*` with a trusted key group (signed cookies), catalog TTL 300 s, and an invalidation permission for the bundler role. Admin distribution → `admin-spa` only.
- **Security:** CMK key policies; `qmath-backup` account creation (adds a 4th account to the Organizations baseline); SCPs protecting backups/tables; CloudTrail data events scope; Macie is optional (scan `content-assets` and `gdpr-exports` quarterly, cost-aware).
- **Auth:** Cognito has no native backup, so the auth domain must own a nightly attribute export and the re-creation procedure. Erasure order: modules first, Cognito `AdminDeleteUser` last.
- **AI domain:** must use the `ai-quota` reserve/reconcile contract and per-model price table (AppConfig). Bedrock model invocation logging must stay **off**, or if enabled, target a lake prefix covered by retention and erasure.
- **Billing:** confirm Swedish bookkeeping retention for invoice references with an accountant.
- **Open risks:**
  1. Retention periods (raw 30 d, tutor 12 mo, curated 24 mo, audit 400 d/730 d) need DPO sign-off.
  2. The residency interpretation for the cross-region backup copy.
  3. Exam integrity: instantiated parameters are stored server-side, but the client sees questions during an attempt. Anti-cheat is out of scope.
  4. Teacher dashboards at scale may need DSQL earlier than year 3, so watch for GSI fan-out queries.
  5. Unverified eu-north-1 prices and S3 Tables availability.
  6. The CloudFront signed-cookie key pair is a new secret to rotate.
  7. Lessons over 400 KB with heavy widgets must use the `bodyS3Key` path, which needs CMS editor support.
