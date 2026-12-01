# Qmath — AWS Architecture

> Status: **integrated design v1.0** (2026-12-01). It merges the eight specialist designs in `working/` (01–08), applies the lead's binding decisions, and records every significant choice as an ADR in [`adr/`](adr/README.md).
> Requirements: [`../../SRS.md`](../../SRS.md). Traceability: [`traceability.md`](traceability.md). Contracts: [`contracts/api.md`](contracts/api.md), [`contracts/events.md`](contracts/events.md). Cost: [`cost-estimate.md`](cost-estimate.md).
> Where this document and a `working/` file disagree, **this document and the ADRs win**. The working files are background reading only.

---

## 1. Purpose and scope

This is the starting point for developers who build, deploy and operate Qmath, a bilingual (en/sv) web learning platform for university mathematics. It describes:

- the AWS accounts, environments and the edge and network layout,
- the 11 application modules: their APIs, Lambdas, data stores, events and failure behaviour,
- the cross-cutting concerns: security and privacy (GDPR), resilience and DR, observability, delivery, cost,
- the open questions that the product owner (PO), the DPO and legal must answer.

**In scope:** everything in AWS (eu-north-1 plus the us-east-1 edge control plane and the EU Bedrock inference regions), plus the external integrations: Stripe, Google, Microsoft and Apple sign-in, and GitHub Actions.
**Out of scope:** application code, UI design, native apps and PWA (C-03), and Vercel. Vercel is permitted by the SRS but not used: the frontends run on S3 and CloudFront.

### 1.1 How to read this

1. Read §2 (principles) and §3 (system overview), then open the diagram file [`qmath-aws-architecture.drawio`](qmath-aws-architecture.drawio), which has 10 pages:

| Page | Name | Use it with |
|---|---|---|
| 1 | System overview | §3 |
| 2 | Accounts & environments | §3.2, §13.1, §14 |
| 3 | Network & edge security | §3.3, §11.1 |
| 4 | Identity & authorization | §5.1, §11.2 |
| 5 | Learning core (content & exams) | §5.2, §5.3 |
| 6 | AI tutor | §5.4 |
| 7 | Event-driven integration | §4.3, [`contracts/events.md`](contracts/events.md) |
| 8 | Analytics pipeline | §5.5 |
| 9 | Data & backup | §4.4, §12 |
| 10 | Observability & cost controls | §13, [`cost-estimate.md`](cost-estimate.md) |

2. Go to **your module's section in §5**. Each one lists responsibilities, routes, Lambdas, stores, events, failure behaviour and the SRS IDs it covers.
3. Use [`contracts/api.md`](contracts/api.md) and [`contracts/events.md`](contracts/events.md) as the normative interface definitions. CI enforces them (§14.4).
4. Before you change a decision, read the matching ADR and supersede it with a new one.

Naming convention: every resource is `qmath-{env}-{module}-{name}` (`{env}` = `dev` | `prod`). S3 bucket names end in `-{accountId}`. The domain placeholder is `qmath.<tld>`.

---

## 2. Architecture principles

1. **Serverless and pay-per-use only (NFR-04).** No NAT Gateway, ALB, provisioned database, ElastiCache, interface endpoint or always-on container. Every component costs about USD 0 when idle, apart from a few fixed fees: KMS keys, Secrets Manager, CloudFront plans, WAF and posture tooling.
2. **A module owns its API, Lambdas, table and queues (NFR-01, NFR-05).** No module reads another module's table. Data moves between modules only through events (asynchronous) or admin ports (IAM-invoked, admin plane only).
3. **Failures stay inside the module (NFR-02).** Each module has its own API, its own reserved or capped concurrency, its own queue and DLQ, and circuit breakers on external calls. Lessons are static files, so they render when every backend is down. A tutor or Bedrock outage never blocks lessons or exams.
4. **Two planes.** The student plane and the admin plane have separate CloudFront distributions, WAF ACLs, Cognito pools and API origin domains. No path leads from a student token to an admin route (FR-ADM-01).
5. **EU only (C-08, C-09, PRV-07).** All data is stored and processed in eu-north-1. Bedrock is called only through the `eu.` cross-region inference profiles. SCPs and RCPs enforce both rules. us-east-1 holds only edge configuration (certificates, CLOUDFRONT-scope WAF, CloudFront Functions).
6. **Events carry IDs, not PII.** Events are pseudonymous in analytics and minimised everywhere else. Every privacy-relevant store has a defined retention and an erasure handler.
7. **Cost is a design input (C-06).** AI spend has a hard real-time cap. Every log group has a retention period. Metric cardinality is fixed. Budgets and anomaly detection provide a lagging backstop.
8. **Boring and documented (NFR-10).** One database technology (DynamoDB), one language family (TypeScript, plus Python only for SymPy), one IaC tool (CDK), one CI system (GitHub Actions). Runbooks are code.

---

## 3. System overview

### 3.1 Request paths (page 1)

```
Student browser ──HTTPS──► CloudFront app.qmath.<tld> (Pro plan, WAF qmath-prod-student-waf)
   ├─ /*                      → S3 student SPA (OAC)
   ├─ /content/v1/*           → S3 content-published (OAC; /content/v1/premium/* needs signed cookies)
   ├─ /media/*                → S3 content-published/media (OAC)
   ├─ /config/client.json     → S3 (flags + maintenance, 60 s TTL)
   ├─ /api/tutor/*            → origin-api.qmath.<tld>/tutor   (REST API, STREAM, 60 s read timeout)
   ├─ /api/planner/v1/ical/*  → origin-api.qmath.<tld>/planner (cached 15 min)
   └─ /api/*                  → origin-api.qmath.<tld>/{module} (10 HTTP APIs, JWT student pool)
Student browser ──OAuth2 PKCE──► auth.qmath.<tld> (Cognito managed login, student pool)

Admin browser ──HTTPS──► CloudFront admin.qmath.<tld> (PAYG, WAF qmath-prod-admin-waf: default BLOCK, IP allowlist)
   ├─ /*      → S3 admin SPA (OAC)
   └─ /api/*  → origin-admin-api.qmath.<tld>/admin (HTTP API, JWT admin pool) → admin-bff → {module}-admin-port
Admin browser ──OAuth2 PKCE + MFA──► auth-admin.qmath.<tld> (Cognito admin pool, Plus)

Modules ──PutEvents──► EventBridge qmath-prod-domain-bus ──rule──► SQS {module}-events-q (+DLQ) ──► consumer Lambda
Tutor module only ──ConverseStream / Converse──► Bedrock eu.* inference profiles (EU regions only)
Stripe ──webhook──► app.qmath.<tld>/api/billing/v1/webhooks/stripe (WAF Stripe IP set + signature)
```

On every `/api/*` behaviour, a CloudFront Function strips the `/api` prefix, and CloudFront adds the origin custom header `x-qmath-origin: <secret>`. The shared middleware `@qmath/edge-guard` rejects requests without a valid value (current or previous secret) with `403`. The default `execute-api` endpoints are disabled on every API (ADR-0003).

### 3.2 Accounts (page 2, ADR-0001)

| Account | Contents | Notes |
|---|---|---|
| `qmath-management` | Organizations (SCPs, RCPs, tag policy), IAM Identity Center (home region eu-north-1), break-glass users, consolidated Budgets, Cost Anomaly Detection, domain registration, Anthropic use-case submission and Marketplace payment profile | No workloads |
| `qmath-security` | Org CloudTrail bucket (Object Lock), **admin audit bucket `qmath-prod-admin-audit-{acct}` (Object Lock COMPLIANCE)**, GuardDuty, Security Hub CSPM and IAM Access Analyzer delegated admin, security alert SNS, **AWS Backup logically air-gapped vault `qmath-backup-lag` (eu-north-1)**, KMS `qmath-audit` and `qmath-backup-copy` | Prod operators have no write or delete rights here |
| `qmath-dev` | Full stack, `*.dev.qmath.<tld>`, CloudFront Free plans, team-IP allowlist WAF, Bedrock capped at USD 15/month | Synthetic data only |
| `qmath-prod` | Full stack, `qmath.<tld>` zone | Prod data |

There is no separate backup account and no Control Tower. OU layout: `Security`, `Workloads/Dev`, `Workloads/Prod`, `Suspended`.

### 3.3 Network posture (page 3, ADR-0003)

- **There is no VPC.** Default VPCs are deleted. Lambda reaches DynamoDB, S3, SQS, EventBridge, Bedrock, Firehose, SES, Cognito, Secrets Manager and AppConfig over public AWS endpoints with SigV4 and TLS 1.2+.
- NFR-08 segmentation is done through accounts, planes and IAM:
  - trust zones Z0 Internet → Z1 Edge → Z2a student plane / Z2b admin plane → Z3 compute (one role per function) → Z4 data → Z5 management/delivery → Z6 third parties.
- Revisit trigger: if the platform ever needs Aurora/RDS, ElastiCache, OpenSearch provisioned or self-hosted compute, add a per-environment isolated VPC (2 AZ, no NAT, gateway endpoints for S3 and DynamoDB, only the interface endpoints required).

### 3.4 Edge configuration (page 3, ADR-0004, ADR-0025)

| Item | Student plane | Admin plane |
|---|---|---|
| Hostname | `app.qmath.<tld>` | `admin.qmath.<tld>` (subdomain; a separate registrable domain is optional hardening, ADR-0003) |
| Distribution | `qmath-prod-student`, **CloudFront flat-rate Pro** (USD 15/month: includes WAF, request fees, log ingestion and the `qmath.<tld>` zone; no overage) | `qmath-prod-admin`, pay-as-you-go, PriceClass_100 |
| WAF | `qmath-prod-student-waf`, default ALLOW, 15 of 25 rules: Stripe webhook allow and block, denylist, IP reputation, `rl-global` 3,000/5 min/IP, `rl-auth` (`/api/profile/*`) 100, `rl-tutor` (`/api/tutor/*`) 150, `rl-exams-ai` (`/api/exams/*/submit*`, `/api/exams/v1/exercises/*`) 100, `rl-ingest` (`/api/analytics/*`) 600, `rl-ical` 600, anonymous IP (hosting provider in COUNT), CRS (XSS_BODY and SizeRestrictions_BODY in COUNT, re-applied by label outside `/api/tutor`, `/api/exams`, `/api/planner` so LaTeX is not blocked), KnownBadInputs, oversize body >16 KB | `qmath-prod-admin-waf`, **default BLOCK**: `rl-admin` 300/5 min, IP reputation, CRS (SizeRestrictions_BODY in COUNT for CMS), KnownBadInputs, `allow-admin-ipv4/v6` |
| Origin domain | `origin-api.qmath.<tld>` (regional custom domain, eu-north-1 cert) | `origin-admin-api.qmath.<tld>` |
| Cognito domain | `auth.qmath.<tld>` | `auth-admin.qmath.<tld>` |
| Headers | CloudFront Functions `spa-rewrite` and `security-headers` (CSP, Permissions-Policy, COOP) plus the managed `SecurityHeadersPolicy`. The Pro plan disallows custom response-header policies | Custom response-headers policy |

- New WAF rules start in COUNT for 7 days.
- Block responses are JSON `429`/`403` with `retry-after`.
- Bot Control is deferred.
- Apex and `www` redirect to `app.` through a Free-plan distribution.
- Dev distributions are on Free plans with default-BLOCK WAF and a team allowlist.
- DNS: the prod zone `qmath.<tld>` delegates to the dev zone `dev.qmath.<tld>`. CAA records allow Amazon only. DNSSEC is phase 2.
- Certificates: CloudFront and Cognito certificates are in us-east-1, API certificates in eu-north-1, all DNS-validated by CDK.

---

## 4. Platform building blocks

### 4.1 Service inventory

| Service | Purpose | Modules |
|---|---|---|
| CloudFront (Pro, PAYG, Free plans) + CloudFront Functions | SPA, static content and media delivery; same-origin `/api/*`; signed cookies for premium content | all (edge), content |
| AWS WAF (CLOUDFRONT scope) | L7 filtering, rate limits, admin IP allowlist, Stripe IP allowlist | edge, admin, billing |
| Route 53, ACM | DNS, certificates, health check | platform, observability |
| S3 | SPA buckets, content (assets/published), analytics lake, GDPR exports, edge logs, audit (security account), backups | all |
| Cognito user pools (Essentials student, Plus admin) | Student and admin identity, federation, MFA, managed login | profile, admin |
| API Gateway HTTP API (×11) | One API per module (10 student + 1 admin), JWT authorizers | all except tutor |
| API Gateway REST API (×1) | Tutor, response streaming (SSE), Cognito authorizer | tutor |
| Lambda (Node.js 22 arm64; Python 3.13 for SymPy) | All compute, about 45 functions | all |
| DynamoDB on-demand (12 tables) | One table per module plus the isolated pseudonym table; PITR; Streams for the outbox | all |
| EventBridge custom bus `domain-bus`, archive, schema registry | Domain events | all |
| EventBridge Scheduler | Exam auto-submit, planner reminders, cron jobs, erasure grace timer | exams, planner, profile, tutor, analytics, billing |
| SQS (standard + FIFO) | One consumer queue + DLQ per module, AI grading, Stripe FIFO, auto-submit | all |
| Step Functions Standard | Analytics daily aggregation | analytics |
| Amazon Bedrock (Claude Haiku 5.5, Sonnet 5.5, Nova Micro, Nova 2 Lite; EU profiles), Guardrails | Tutor, AI grading, router | tutor only |
| Data Firehose, Glue Data Catalog, Athena | Analytics ingest to Parquet and Iceberg; queries | analytics |
| SES | Transactional and reminder email, Cognito email | notifications, profile |
| AppConfig | Feature flags, per-module maintenance mode, AI limits and price table | admin (write), all (read) |
| Secrets Manager | Stripe keys, IdP secrets, origin secret, signed-cookie key, unsubscribe HMAC | billing, profile, content, notifications, edge |
| KMS | CMKs per data class | all |
| AWS Backup | Daily backups, logically air-gapped copy in the security account | platform |
| CloudWatch (Logs, EMF metrics, alarms, dashboards, Synthetics), X-Ray, SNS | Observability | all |
| Budgets, Cost Anomaly Detection, Cost Explorer | Cost control | platform, admin |
| CloudTrail, GuardDuty, Security Hub CSPM, Config, IAM Access Analyzer | Detective controls | platform/security |
| Organizations, Identity Center, SSM Automation | Accounts, developer access, runbooks | platform |
| Stripe (external) | Checkout, Customer Portal, webhooks | billing |

### 4.2 API layer (ADR-0005, ADR-0006, ADR-0007)

- **One HTTP API per student module** (profile, content, exams, analytics, adaptive, planner, notifications, gamification, billing) plus **one REST API for the tutor**. All of them are mapped on `origin-api.qmath.<tld>` with API mapping key `{module}`. The public URL is `https://app.qmath.<tld>/api/{module}/v1/...`.
- HTTP APIs use the `$default` stage, payload format 2.0, a JWT authorizer (issuer = student pool, audience = `student-spa` client), throttling 200 rps with burst 400 (analytics 100/200), a 12 s integration timeout and JSON access logs.
- The **admin HTTP API** is mapped on `origin-admin-api.qmath.<tld>` as `admin` and is reachable only through `admin.qmath.<tld>/api/admin/v1/...`. Four layers protect it: the WAF IP allowlist, the origin secret, an admin-pool JWT authorizer, and BFF group checks. It is deliberately **not** a REST API with a resource-policy IP restriction, because behind CloudFront that policy would only see CloudFront IPs.
- Conventions (RFC 9457 errors, cursor pagination, `Idempotency-Key`, `Accept-Language`) and the full route catalogue are in [`contracts/api.md`](contracts/api.md).
- Every module exposes `GET /v1/health` (public, origin header required, no data).

### 4.3 Event backbone (page 7, ADR-0009, ADR-0010)

- There is **one classic custom bus per environment**, `qmath-{env}-domain-bus`, encrypted with a CMK. Its resource policy allows `PutEvents` only from in-account module roles, and each role carries the condition `events:source = qmath.<module>`.
- **Each consuming module has one rule**, which targets that module's `{module}-events-q` (SSE-KMS, long poll 20 s, `maxReceiveCount` 5, DLQ kept 14 days). The rule retry policy is 24 h / 185 attempts, with a rule-target DLQ `domain-bus-target-dlq`. Consumers use an ESM with batch 10, a 1 s window and `ReportBatchItemFailures`, and are idempotent on `detail.meta.eventId` (Powertools Idempotency, 7 days).
- **Archive:** `domain-archive`, 30 days (dev 7). **Schema registry:** `qmath.domain`, generated from `packages/contracts`. Discovery runs in dev only.
- **Transactional outbox** for `subscription.changed`, `exam.graded`, `content.published`, `user.deletion.requested`, `user.deleted` and `gdpr.erasure.completed`. The producer writes an `OUTBOX#` item in the same `TransactWriteItems`. A DynamoDB Stream filtered to `OUTBOX#` triggers `{module}-outbox-relay`, which calls `PutEvents`. Other events are published directly after commit.
- The envelope, the delivery semantics and the full catalogue (about 40 detail-types) are in [`contracts/events.md`](contracts/events.md). That catalogue is canonical. Event names in the working files that differ from it (`user.registered`, `account.deleted`, `privacy.*`, `exam.ai_grading.requested`, …) are **superseded**.
- **The default bus carries AWS service events only:** AppConfig deployments, SES feedback, Step Functions failures, GuardDuty and ACM. Security findings are forwarded to the security account.

### 4.4 Data layer (page 9, ADR-0011)

All tables share the same settings:
- DynamoDB on-demand with a table-level `MaxRead/WriteRequestUnits` cost guard (launch: 2,000/1,000).
- PITR 35 days (prod), deletion protection and `RemovalPolicy.RETAIN`.
- SSE with CMK `qmath-pii`, or `qmath-pseudo` for the pseudonym table.
- Tags `qmath:module` and `qmath:backup=daily`.
- **Partition keys are tenant-prefixed and use the internal user ID** (`T#b2c#U#{qmathUserId}` …), so future tenants (C-01) need no key migration and a re-created Cognito pool does not orphan data (ADR-0026). The Cognito `sub` is stored only in the profile module's `IDMAP#sub#{sub}` items.

| Table | Owner | Main items |
|---|---|---|
| `qmath-{env}-profile` | profile | `PROFILE`, `CONSENT`, `CONSENTLOG#ts`, `SETTINGS`, claims read model (tier, tenant, roles, status), `DSR#` export and erasure trackers, `ERASED#` ledger, `OUTBOX#`, `TOMBSTONE#` |
| `qmath-{env}-content` | content | Doc `HEAD`, immutable `V#{n}#{locale}`, `REVIEW#`, `PUBLISHLOG#`; per-student `PROGRESS#{courseId}#{lessonId}` |
| `qmath-{env}-exams` | exams | Question-bank projection `QB#`, templates `TPL#`, attempts `ATT#`, attempt items, AI jobs |
| `qmath-{env}-tutor` | tutor | Conversations and Q&A (TTL 180 d), quota counters `D#`/`M#`, pools and global spend `G#yyyy-mm`, reservations `RES#`, tier projection, exam lock, circuit breakers, stream lease and rate items |
| `qmath-{env}-analytics` | analytics | Consent cache (from `user.consent.changed`), ingest config |
| `qmath-{env}-pseudonym` | analytics (restricted) | `U#{sub}` → `pseudoId` (UUIDv4). **No reverse index, no stream**, CMK `qmath-pseudo`. Only `analytics-ingest`, `analytics-transform` and `analytics-events` (erasure/export) may access it |
| `qmath-{env}-adaptive` | adaptive | `SKILL#` mastery, `EXAM#` summaries, `SUMMARY` (dashboard and recommendations), `REC#` |
| `qmath-{env}-planner` | planner | `TASK#`, `DL#`, `ICAL` (token hash; GSI by hash), `DAY#` activity, `STREAK` |
| `qmath-{env}-notifications` | notifications | Inbox `N#` (TTL 90 d), `PREFS`, suppression refs |
| `qmath-{env}-gamification` | gamification | `CITY`, `ACH#`, `LEDGER#{eventId}` (TTL 90 d) |
| `qmath-{env}-billing` | billing | `SUB`, `INV#`, `REF#`, Stripe event dedup (TTL 30 d), GSI Stripe customer → user |
| `qmath-{env}-admin` | admin | Audit index `AUDIT#` (pointer to the S3 object), `COSTSNAP#`, health cache, feature-flag history |

Aurora DSQL is the designated future relational store for institutional and teacher reporting, fed by events. It is **not** deployed at launch.

S3 buckets in prod: `student-spa`, `admin-spa`, `content-assets` (CMS working store, never an origin), `content-published` (CloudFront origin: bundles, media, tutor context packs, grading packs, `client.json`), `analytics-lake`, `athena-results`, `gdpr-exports` (7 d), `exam-artifacts` (answer blobs and AI feedback), `edge-logs` (90 d), `canary` (14 d). The audit and CloudTrail buckets are in the security account.

### 4.5 Configuration

- AWS AppConfig application `qmath`, environment `{env}`, with three profiles:
  - `feature-flags`: Feature Flags type, deployed `Linear10PercentEvery1Minute`.
  - `maintenance`: JSON Schema-validated, `AllAtOnce`, with the alarm rollback monitor. Per module it holds `{enabled, until, message_en, message_sv}`.
  - `ai-limits`: tier quotas, pool caps, degradation thresholds, the price table, model IDs per route and the fallback chain.
- Lambdas read the profiles through the AppConfig extension (45 s poll). If AppConfig is unreachable, a function uses the last cached config, or defaults bundled in code.
- On `ON_DEPLOYMENT_COMPLETE`, `admin-client-config` republishes a sanitised `/config/client.json` to S3 (CloudFront TTL 60 s). The SPAs poll it every 60 s, so a disabled module degrades in the UI even when its API is down.

---

## 5. Modules

Every module follows the same pattern: `{Module}-Data` and `{Module}-Svc` CDK stacks, one HTTP API, one router Lambda `{module}-api` (512 MB, 10 s), worker Lambdas, `{module}-events` consumer, `{module}-admin-port` (IAM-invoked by `admin-bff` only), and a `PrivacyParticipant` construct that provides the export and erasure handlers.

### 5.1 Profile / auth (page 4)

**Responsibilities**
- Student identity: a Cognito **Essentials** pool `qmath-{env}-students` with managed login v2 at `auth.qmath.<tld>`.
- Sign-in methods: email and password (verified email, minimum length 12, compromised-credentials check), Google, Apple, and Microsoft (OIDC, `consumers` tenant).
- Optional TOTP or passkey MFA, and password reset.
- Profile, locale, timezone and theme; the consent ledger.
- The claims read model that feeds the pre-token trigger.
- GDPR export and erasure orchestration, with the tracker and the erasure ledger.

**APIs**
- `/api/profile/v1`: `GET/PATCH /me`, `GET/PUT /me/consent`, `POST /me/exports`, `GET /me/exports/{id}`, `DELETE /me` (requires `auth_time` ≤ 5 min), `GET /me/erasure/{id}`, `GET /health`.
- Sign-up, sign-in, MFA and password reset go directly to Cognito.

**Lambdas**
- `profile-api`: reserved concurrency 50.
- `profile-events`: consumes `subscription.changed`, `gdpr.*` and `user.suspended`.
- `profile-gdpr-orchestrator`: SQS consumer, plus the hourly tracker check and the erasure-grace Scheduler target.
- `profile-outbox-relay`.
- Cognito triggers (128 MB, arm64):
  - `pre-signup`: explicit linking only when the IdP email is verified (Google, Apple); blocks disposable domains.
  - `post-confirmation`: conditional profile put, then `user.created` through the outbox.
  - `pre-token-generation` V2: adds `qm:tier` (UI hint), `qm:tenant=b2c`, `qm:roles` and scopes from the profile table with a 200 ms timeout. It **fails closed** to `free`/`student` and emits the `ClaimsFallback` metric.
- Daily `profile-cognito-export`: user attributes without hashes, written to the backups bucket and kept 35 days.

**Tokens and storage**
- Access and ID tokens last 15 min. Refresh tokens last 30 days, with rotation and revocation.
- `PreventUserExistenceErrors` is on.
- Tokens are held in memory, with the refresh token in a Secure SameSite=Strict cookie.

**Data:** `qmath-{env}-profile` (§4.4), and the Cognito pool (deletion protection on).

**Events.** Out: `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`/`user.reinstated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.erasure.finalized`, `user.export.requested`, `user.export.ready`. In: `subscription.changed` (tier in the claims model), `gdpr.erasure.completed`, `gdpr.export.part.ready`.

**Failure behaviour**
- If the pre-token trigger errors, it falls back to free claims. Sign-in keeps working, and premium is enforced server-side by each module's own entitlement copy.
- If the profile table is unavailable, profile routes return `503`, and other modules continue with their cached entitlements.
- In a Cognito regional outage, no new sign-ins are possible, and existing access tokens stay valid for ≤ 15 min. This is accepted under the 99.5 % target.

**SRS:** FR-AUTH-01..04, PRV-01, PRV-05, C-01, C-04, C-09.

### 5.2 Content / CMS (page 5)

**Responsibilities**
- A bilingual, versioned CMS covering courses, lessons, visualisations, exercises, exam questions and exam templates. Each locale is versioned independently and moves through draft → review → approved → published. The reviewer must not be the author.
- Rendering of published content to **immutable JSON bundles** on S3 behind CloudFront.
- Tutor context packs and grading packs.
- Lesson progress.
- Signed cookies for premium content.

**Delivery layout** (ADR-0012):
```
/content/v1/{locale}/catalog.json                                (s-maxage 300, invalidated on publish)
/content/v1/{locale}/courses/{courseId}/{contentHash}/...json      (immutable)
/content/v1/premium/{locale}/courses/{courseId}/{contentHash}/...  (CloudFront signed cookies, 24 h)
/media/{sha256}.{ext}                                             (immutable)
tutor-context/{lessonId}/{version}/{locale}.json   grading-pack/{questionId}/{version}/{locale}.json  (private, not served)
```
- Markdown and LaTeX are pre-rendered (KaTeX) at publish time.
- Widgets are referenced by registry ID, with parameters validated against a JSON Schema. Authors cannot supply script.
- The write-time sanitizer (`@qmath/render`) rejects raw HTML, `javascript:` URLs and KaTeX `\href`.
- All visualisation compute runs in the browser (FR-LRN-02).

**APIs**
- `/api/content/v1`: `GET /courses`, `GET /courses/{id}` (public, cacheable), `GET /courses/{id}/lessons/{id}` (API fallback), `GET /lessons/{id}/exercises`, `GET /access` (signed cookies scoped to the tier), `PUT /progress/lessons/{id}`, `GET /progress`, `GET /progress/courses/{id}`.
- CMS operations go through `admin-bff` → `content-admin-port`.

**Lambdas**
- `content-api`: reserved 100.
- `content-admin-port`: CMS commands, presigned uploads (5 min, content type and size restricted) to `content-assets/drafts/`.
- `content-publisher`: 1 GB, 120 s, reserved 2. It builds the bundles and packs, writes `catalog.json` last, invalidates `/content/v1/*/catalog.json`, and validates that each tutor pack is ≤ 3,000 tokens.
- `content-events`, `content-outbox-relay`.

**Data:** `qmath-{env}-content` table, buckets `content-assets` and `content-published`, CloudFront key group `qmath-content-signer` (private key in Secrets Manager).

**Events.** Out: `content.published` (outbox), `content.unpublished`, `lesson.completed`. In: `subscription.changed` (entitlement copy for `/access`), `user.deleted`, `user.export.requested`.

**Failure behaviour**
- Lessons are served by CloudFront and S3, so they render with every API down.
- Signed cookies last 24 h, so premium lessons survive a content API outage.
- Progress writes are queued in `localStorage` and retried.
- If the publisher fails, the old catalog stays valid (catalog swap is atomic) and the SQS DLQ alarms.
- A bad publish is fixed by re-publishing the prior version.

**SRS:** FR-ADM-07, FR-LRN-01, FR-LRN-02, C-04, C-02, NFR-02.

### 5.3 Exams (page 5)

**Responsibilities**
- Practice exercises and timed simulated exams.
- Randomised question selection and numeric parameters, drawn with a seeded PRNG whose seed is stored in the attempt.
- Auto-grading:
  - MC, true/false and numeric (tolerance plus unit normalisation) are graded in process.
  - Symbolic answers go to the Python SymPy grader.
  - Step-by-step and free-text answers go to AI grading through events.
- Auto-submit.
- Results for the profile.

**Timed exam flow** (ADR-0017):
1. `POST /v1/exams` creates the attempt `{status: ACTIVE, deadline}`.
2. It creates the EventBridge Scheduler schedule `exam-autosubmit/exam-{attemptId}` at `deadline + 15 s` (target `exams-autosubmit-q`, `ActionAfterCompletion=DELETE`).
3. It emits `exam.started`.
4. A manual submit and the timeout both run the same conditional update `ACTIVE → SUBMITTED`, which makes the second one a no-op.
5. Answer saves after the grace period return `409 EXAM_CLOSED`.
6. A `GET` on an expired attempt lazily submits it.
7. Auto-gradable items are scored immediately, and `exam.graded{final:false}` is emitted.
8. AI items emit `ai.grading.requested`. Answers go to S3 `exam-artifacts`, and the event carries only keys. On `ai.grading.completed` the attempt is finalised and `exam.graded{final:true}` is emitted through the outbox.

**APIs**
- `/api/exams/v1`: exercises (`POST/GET /exercises/{id}/attempts`, `GET /exercise-attempts/{id}`), `GET /exam-templates`, exams (`POST/GET /exams`, `GET /exams/{id}`, `PUT /exams/{id}/answers/{q}`, `POST /exams/{id}/submit`, `GET /exams/{id}/result`, `GET /exams/{id}/review`, `POST /exams/{id}/review-requests`).

**Lambdas**
- `exams-api`: reserved 100.
- `exams-grader-symbolic`: Python 3.13 zip, 1,769 MB, 10 s, reserved 50. It uses a whitelisted tokenizer and never calls `sympify`/`eval` on raw input, caps input at 2 KB, and has a 2 s per-expression budget. A grader failure returns `UNDETERMINED`, which falls back to review.
- `exams-autosubmit`: ESM max concurrency 10.
- `exams-events`: consumes `ai.grading.completed`, `content.published`/`content.unpublished` (question-bank projection), `subscription.changed`, `user.deleted`, `user.export.requested`.
- `exams-outbox-relay`.

**Data:** `qmath-{env}-exams` (own question-bank projection; answer keys never go to public paths) and the `exam-artifacts` bucket.

**Events.** Out: `exercise.attempted`, `exam.started`, `exam.submitted`, `ai.grading.requested`, `exam.graded` (outbox). In: as listed above.

**Failure behaviour**
- Exams never read the content table or call the tutor synchronously.
- A tutor or Bedrock outage leaves AI items in `GRADING_AI`, `PENDING_AI` or "needs self-review", while auto-graded scores return immediately.
- Answers autosave locally. The server deadline is authoritative.
- The 100 reserved concurrency protects exams from tutor or analytics bursts.
- Scheduler retries for 24 h, then sends to a DLQ with an alarm. The lazy submit is a second safety net.

**SRS:** FR-EXM-01..05, FR-ADP-02 (practice sets), NFR-02.

### 5.4 Tutor / AI (page 6)

**Responsibilities**
- The contextual tutor (streaming).
- AI grading.
- The model router, quotas and the global spend cap.
- Guardrails and the Bedrock circuit breaker.
- The Q&A log.
- **The tutor is the only module with Bedrock permissions** (ADR-0015). The `tutor-stream` and `tutor-ai-grader` roles alone may call `bedrock:InvokeModel*`/`Converse*` on the `eu.` profiles, the application inference profiles and the foundation-model ARNs (wildcard region within the EU).

**Transport** (ADR-0006): an API Gateway **REST API** (stage `v1`) with a Cognito user-pool authorizer (student pool).
- `POST /v1/conversations/{id}/messages` uses Lambda proxy with `responseTransferMode: STREAM`, a 120 s integration timeout and method throttling 20 rps / burst 40.
- The response is `text/event-stream`. The server sends a `: ping` comment every **15 s** so CloudFront's 60 s origin read timeout never fires. The wire format is in [`contracts/api.md`](contracts/api.md) §5.
- **Fallback:** a Lambda Function URL (`RESPONSE_STREAM`, `AuthType AWS_IAM`) behind CloudFront OAC. In that case the function verifies the JWT with `aws-jwt-verify`, and the SPA sends `x-amz-content-sha256`.

**Request pipeline in `tutor-stream`** (Node 22, 512 MB, 150 s, reserved 30):
1. Verify the origin header.
2. Run the pre-flight `BatchGetItem` for the exam lock, tier projection, pool and global state, and circuit breaker. An active exam returns `423 IN_EXAM`. Kill switch `tutor.enabled=false` returns `503 TUTOR_UNAVAILABLE`.
3. Route the request:
   - Heuristic: R1 simple (Haiku 5.5, thinking off, maxTokens 800), R2 complex (Haiku 5.5, adaptive thinking, effort medium, maxTokens 3,000), R3 deep (Sonnet 5.5, effort medium, maxTokens 3,000).
   - The ambiguous band [0.35, 0.65] goes to a Nova Micro classifier (600 ms budget).
   - Off-topic questions get a canned reply with no model call.
4. Run `ApplyGuardrail` (INPUT) on the student text only. It uses content filters, prompt attack HIGH, and regex PII anonymisation (email, phone, personnummer, IBAN).
5. **Reserve** with one `TransactWriteItems`: user daily and monthly counters, the tier pool and the global total. A cancellation returns `429 QUOTA_EXCEEDED` or a degraded route.
6. Assemble the context: static system prompt with a 1 h `cachePoint`, the lesson pack from S3 with a 5 min `cachePoint`, then the dynamic tail (≤ 6 turns, profile hint, question in `<student_question>`).
7. Call `ConverseStream` through the route's application inference profile. Timeouts: first token 10 s, total 60 s.
8. **Settle** the actual cost from `usage` × the AppConfig price table. Write the scrubbed Q&A (TTL 180 d). Emit EMF metrics and `tutor.question.answered` (no text).

**AI grading:** `ai.grading.requested` → `tutor-ai-grading-q` → `tutor-ai-grader` (512 MB, 180 s, ESM max concurrency 5).
- It reserves quota (one AI-graded answer) and runs `ApplyGuardrail`.
- It calls Haiku 5.5 (effort high) with JSON Schema structured output. It escalates to Sonnet 5.5 when confidence is < 0.75, a flag is set, or the score is near the pass threshold.
- The result is `NEEDS_REVIEW` when Sonnet confidence is < 0.6 or the two models disagree by > 25 %.
- It emits `ai.grading.completed`.
- While the breaker is open or Bedrock throttles, messages wait in SQS with visibility backoff. After the cap cut-off they are parked as `PENDING_AI`, and `tutor-jobs` re-drives them daily or on `ai.cap.changed`.

**Quotas and cap** (ADR-0015):

| | Free | Paid |
|---|---|---|
| Questions per day / month | 10 / 100 | 60 / 1,000 |
| Deep (R3) per day / month | 1 / 10 | 15 / 150 |
| AI-graded answers per month | 10 | 200 |
| Spend pool (of the USD 120 global cap) | USD 40 | USD 80 |

- Degradation ladder on global spend:
  - 70 %: alarm.
  - 85 %: R3 off for free users.
  - 95 %: free tutor paused, paid users Haiku-only.
  - 100 %: hard cut-off, grading parked as `PENDING_AI`.
- Backstop: a Bedrock **and AWS Marketplace** budget at 110 % of the cap, whose Budgets action (manual approval in prod) attaches `qmath-deny-bedrock` to the AI roles.
- Growth rule for the cap: USD 40 free pool + USD 0.55 × paid subscribers. The PO reviews it monthly.

**Fallbacks** (all EU): R1/R2 → Nova 2 Lite. R3 → Haiku 5.5 at effort high. Router → heuristic only.
**Circuit breaker:** per profile, opens after 5 failures in 60 s, half-open probe after 30 s.

**APIs** (`/api/tutor/v1`): `POST/GET /conversations`, `GET/DELETE /conversations/{id}`, `POST /conversations/{id}/messages` (stream), `POST /messages/{id}/feedback`, `GET /quota`.

**Lambdas:** `tutor-api` (reserved 20), `tutor-stream`, `tutor-ai-grader`, `tutor-events` (projections: tier, exam lock with TTL `endsAt` + 15 min, erasure), `tutor-jobs` (spend snapshot every hour, DLQ re-drive, reservation-leak sweep).

**Data:** the `qmath-{env}-tutor` table. Read-only access to `content-published/tutor-context/*` and `grading-pack/*`. **Bedrock model invocation logging is OFF in prod** and on in dev only (7 d).

**Events.** Out: `tutor.question.answered`, `tutor.feedback.given`, `ai.grading.completed`, `ai.quota.exceeded`, `ai.spend.threshold.crossed`, `ai.circuit.changed`, `ai.cap.changed`. In: `ai.grading.requested`, `exam.started`, `exam.submitted`, `subscription.changed`, `content.published`, `user.suspended`, `user.deleted`, `user.export.requested`.

**Failure behaviour**
- AI accounting fails **closed**: if the tutor table is unavailable, the tutor returns `503`.
- If the Guardrail is unavailable: exam answers become `PENDING_AI`, and tutor questions use the local regex scrub (an AppConfig toggle; the `GuardrailBypass` metric alarms).
- The SPA hides the tutor panel when `client.json` says `tutor.available=false`. Lessons and exams are unaffected (NFR-02).

**SRS:** FR-AI-01..05, FR-EXM-04, PRV-07, C-08, NFR-02.

### 5.5 Analytics (page 8)

**Responsibilities**
- A consent-gated, pseudonymised tracking pipeline that is independent of learning flows.
- A product-analytics lake.
- Retention.

**Flow** (ADR-0013):
1. The SPA batches events every 15–30 s and on `visibilitychange`. It sends `POST /api/analytics/v1/events` (≤ 50 events, ≤ 64 KB) with `fetch(keepalive)`, retries once, then drops.
2. `analytics-ingest` (256 MB, reserved 30) validates the schema.
3. It checks consent from the consent cache in the analytics table (60 s in-memory). Non-essential and device-signal categories are dropped without consent.
4. It maps `sub → pseudoId` from the pseudonym table, creating the mapping on first use.
5. It strips direct identifiers, packs ≤ 5 KB records and calls Firehose `PutRecordBatch`.
6. Domain learning events enter through the bus rule `analytics-domain-to-firehose` (Firehose target). The `analytics-transform` Lambda swaps `userId → pseudoId` and drops events from users without analytics consent.

**Storage**
- Firehose `qmath-{env}-events` converts to Parquet (Glue schema) and writes `raw/events/dt=YYYY-MM-DD/` with buffers of 128 MB / 900 s. Partitions use **partition projection**, so no crawlers run.
- `raw/`: 30 d.
- `curated/`: Iceberg tables `daily_activity`, `ux_funnel` and `tutor_topics`, kept 24 months, with row-level DELETE for erasure.
- `aggregate/`: anonymous, k ≥ 10, kept indefinitely.
- The nightly `analytics-daily-aggregate` (Scheduler 02:15 Europe/Stockholm → Step Functions → Athena `etl` workgroup) runs with a weekly `OPTIMIZE`/`VACUUM`.
- Athena workgroups: `product-analytics` (10 GB cutoff; analysts through the Identity Center `QmathAnalyst` set; `curated/` and `aggregate/` only; KMS `qmath-analytics` only), `etl`, `privacy`, `ops`.

**APIs:** `POST /api/analytics/v1/events` (student), `POST /api/analytics/v1/anonymous-events` (public, essential technical events only, WAF 60/5 min).

**Lambdas:** `analytics-ingest`, `analytics-transform`, `analytics-events` (consent cache, erasure: Iceberg DELETE by pseudoId, then delete the mapping), `analytics-jobs`.

**Data:** `qmath-{env}-analytics`, `qmath-{env}-pseudonym`, the `analytics-lake` bucket (versioning off, so expiry really deletes), `athena-results` (7 d).

**Events.** Out: none on the bus. In: `user.consent.changed`, `user.deleted`, `user.export.requested`, plus the learning events listed in the catalogue through the Firehose rule.

**Failure behaviour:** analytics has its own API, a concurrency cap and fire-and-forget clients. A Firehose or ingest failure drops events and increments `AnalyticsEventsDropped`. Learning is never blocked (FR-ANL-01).

**SRS:** FR-ANL-01..03, PRV-01..04, FR-ADP-01 (interaction data).

### 5.6 Adaptive (page 5)

**Responsibilities**
- The learner model: per-skill mastery (Bayesian knowledge tracing), exam summaries, study-habit features, and difficulty signals from the tutor.
- Recommendations ("study next").
- Adaptive practice sets.
- The smart dashboard read model.

**APIs** (`/api/adaptive/v1`): `GET /dashboard`, `GET /recommendations`, `POST /recommendations/{id}/dismiss`, `GET /mastery`, `POST /practice-sets` (returns item IDs for exams).

**Lambdas:** `adaptive-api`, `adaptive-engine` (SQS batch 10, max concurrency 10; idempotent conditional updates; precomputes `SUMMARY`).

**Data:** `qmath-{env}-adaptive`. The sparse GSI `T#{t}#CLASS#{classId}` is reserved for future teacher views.

**Events.** In: `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `tutor.question.answered`, `achievement.unlocked`, `study.streak.updated`, `content.published` (topic graph), `subscription.changed`, `user.deleted`, `user.export.requested`. Out: `profile.mastery.updated`, `recommendation.updated`.

**Failure behaviour:** if the dashboard is unavailable, the SPA hides the widget. Recommendations are eventually consistent, and a nightly reconciliation rebuilds `SUMMARY` from items.

**SRS:** FR-ADP-01..03, FR-EXM-05, FR-AI-05 (consumes the difficulty signals), NFR-03 (teacher-ready).

### 5.7 Planner (page 5)

**Responsibilities:** tasks, deadlines and exam dates; reminders (email and in-app); the iCal feed; habit chains and streaks (FR-PLN-04).

**Reminders**
- Each reminder is an EventBridge Scheduler one-time schedule in group `planner-reminders`, set in the student's timezone and targeting `planner-reminders-q`.
- `planner-reminders` emits `planner.reminder.due`.
- Cron jobs: daily digest 06:30 and streak-at-risk 19:00 (Europe/Stockholm).

**iCal**
- `GET /api/planner/v1/ical/{token}.ics` is a public route with a 256-bit random token stored as SHA-256 (GSI on the hash). It is revocable, `Referrer-Policy: no-referrer`, and redacted from logs.
- CloudFront caches it for 15 min, and WAF `rl-ical` applies.

**APIs** (`/api/planner/v1`): `GET/POST /items`, `PATCH/DELETE /items/{id}`, `POST /items/{id}/complete`, `GET /habits`, `GET/POST/DELETE /ical-feed`, `GET /ical/{token}.ics`.

**Lambdas:** `planner-api`, `planner-reminders`, `planner-jobs`, `planner-events`.

**Data:** `qmath-{env}-planner`.

**Events.** In: `lesson.completed`, `exercise.attempted`, `exam.graded` (habit days), `user.updated` (timezone → reschedule), `profile.mastery.updated` (suggested sessions), `user.deletion.requested` (pause), `user.deleted` (delete schedules and items), `user.export.requested`. Out: `planner.item.completed`, `planner.reminder.due`, `study.streak.updated`, `study.streak.at-risk`.

**Failure behaviour:** reminders are best-effort, retried for 24 h by Scheduler with a DLQ. The digest is a second path.

**SRS:** FR-PLN-01..04.

### 5.8 Notifications

**Responsibilities**
- In-app inbox and email: SES in eu-north-1, configuration set, DKIM and custom MAIL FROM `mail.qmath.<tld>`, DMARC.
- Bilingual templates.
- Preferences and RFC 8058 one-click unsubscribe (HMAC-signed token).
- Bounce and complaint suppression.

**APIs** (`/api/notifications/v1`): `GET /inbox`, `GET /inbox/unread-count` (polled every 60 s while visible), `POST /inbox/{id}/read`, `POST /inbox/read-all`, `GET/PUT /preferences`, `POST /unsubscribe` (public, signed token).

**Lambdas**
- `notifications-api`.
- `notifications-dispatcher`: max concurrency 5 plus a token bucket under the SES send quota. It renders the template in the user's locale.
- `notifications-ses-feedback`: SES events → default bus → SQS.

**Data:** `qmath-{env}-notifications` (inbox TTL 90 d).

**Events in:** `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`, `user.deletion.requested`, `user.export.ready`, `planner.reminder.due`, `study.streak.at-risk`, `exam.graded` (final), `achievement.unlocked`, `city.level.changed`, `recommendation.updated` (rate-limited), `ai.quota.exceeded`, `ai.spend.threshold.crossed` (ops email), `subscription.changed`, `payment.failed`, `refund.issued`, `user.deleted`, `user.export.requested`. **Out:** none.

**Failure behaviour:** notifications are asynchronous and never on a learning path. An SES throttle is absorbed by the queue. Reputation alarms fire on bounce rate > 5 % and complaint rate > 0.1 %.

**SRS:** FR-PLN-02, PRV-05 (export-ready mail without data or link).

### 5.9 Gamification

**Responsibilities**
- The city-building game. Points come from lessons, exercises, exams and streaks.
- Attainable achievements. The design is academically credible: no pay-to-win, and no leaderboard at launch.

**APIs** (`/api/gamification/v1`): `GET /city`, `POST /city/placements` (validated server-side), `GET /achievements`, `GET /points`.

**Lambdas:** `gamification-api`, `gamification-engine`. The engine runs `TransactWriteItems`: a `LEDGER#{eventId}` put with `attribute_not_exists`, plus a `CITY` update with a version check.

**Data:** `qmath-{env}-gamification`.

**Events.** In: `user.created` (seed city), `lesson.completed`, `exercise.attempted`, `exam.graded`, `planner.item.completed`, `study.streak.updated`, `user.deleted`, `user.export.requested`. Out: `achievement.unlocked`, `city.level.changed`.

**Failure behaviour:** optional UI. The SPA collapses the city to a placeholder, and events catch up from the queue.

**SRS:** FR-GAM-01, FR-PLN-04 (progress indicators).

### 5.10 Billing

**Responsibilities**
- Stripe Checkout and Customer Portal. Both are hosted redirects, so the PCI scope is SAQ-A and no card data reaches Qmath (PRV-06).
- Subscription entitlements, webhook processing, refunds (through admin) and reconciliation.

**Flows**
- **Checkout:** `POST /checkout-session` (Idempotency-Key) gets or creates the Stripe customer (`metadata.qmathUserId`), then creates a session with `mode=subscription` and `locale=sv|en`. It returns `{url}`. On return, the SPA polls `GET /subscription` for up to 30 s.
- **Webhook:**
  1. The WAF allows the Stripe IP set on `/api/billing/v1/webhooks/stripe`.
  2. `billing-stripe-webhook` verifies `Stripe-Signature` against the raw body (tolerance 300 s).
  3. It does a conditional dedup put.
  4. It sends to `billing-stripe-events.fifo` (group = customer).
  5. It returns `200` in < 1 s.
  6. `billing-stripe-processor` re-fetches the subscription, applies a version guard, writes `SUB` and `OUTBOX#` items, and emits `subscription.changed`, `payment.failed` or `refund.issued`.
- **Daily `stripe-reconcile`** (04:00) repairs drift.
- **Stripe keys:** a restricted key rotated every 180 days. Dev uses Stripe test mode.

**APIs** (`/api/billing/v1`): `GET /plans` (public, 1 h cache), `GET /subscription`, `POST /checkout-session`, `POST /portal-session`, `POST /webhooks/stripe`.

**Lambdas:** `billing-api` (reserved 20), `billing-stripe-webhook` (reserved 20), `billing-stripe-processor` (reserved 5), `billing-events`, `billing-jobs`, `billing-outbox-relay`, `billing-admin-port` (refunds, cancel, complimentary tier).

**Data:** `qmath-{env}-billing`. Invoice references are kept 7 years in minimised form, with the userId replaced by `customerRef` after erasure (Bokföringslagen).

**Events.** In: `user.suspended`, `user.deletion.requested` (cancel immediately), `user.deleted` (delete the Stripe customer, minimise records), `user.export.requested`. Out: `subscription.changed` (outbox), `payment.failed`, `refund.issued`.

**Failure behaviour**
- Stripe calls use 5 s timeouts and 2 retries, behind the `CB#stripe` breaker. When Stripe is down the API returns `503 BILLING_UNAVAILABLE`, and existing entitlements keep working because they are read from DynamoDB.
- Stripe retries webhooks for 3 days, and reconciliation catches anything missed.

**SRS:** C-02, PRV-06, FR-ADM-03 (refunds and subscriptions).

### 5.11 Admin (page 4)

**Responsibilities**
- The separate admin SPA and plane: account search, view, suspend and reinstate; subscriptions and refunds; GDPR export and erasure on a user's behalf; the CMS UI; feature flags and maintenance mode; system health and cost views; the AI cap; DLQ re-drive and event replay; the audit log.

**Identity**
- Cognito **Plus** pool `qmath-{env}-admins`: invite-only, **MFA required** (passkey with user verification, or TOTP; no SMS), threat protection enforced, auth events logged (1 year).
- Tokens: access 15 min, refresh 8 h.
- Groups: `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor`.
- **Step-up:** `auth_time` ≤ 10 min is required for refunds, exports, erasure, suspend and flag or maintenance changes.
- Erasure on behalf of a student needs a second admin's approval (two-person rule).

**Request path:** `admin-bff` (1 GB, 25 s, reserved 10):
1. Check the origin header and the route → group matrix (`admin-permissions.ts`).
2. Write the **intent** audit record **synchronously** (`PutObject` to the security-account Object Lock bucket, fail closed; ADR-0018).
3. Invoke the target `{module}-admin-port` over IAM, or call AppConfig, CloudWatch or Cost Explorer.
4. Write the **outcome** record.
5. Put the `AUDIT#` index item in the admin table.

**APIs:** see [`contracts/api.md`](contracts/api.md) §4.11 (`/api/admin/v1/...`).

**Lambdas:** `admin-bff`, `admin-client-config`, `admin-cost-snapshot` (daily Cost Explorer, about 5 calls), `admin-monitoring` (`GetMetricData`/`DescribeAlarms` cached 5 min).

**Data:** `qmath-{env}-admin` and the `admin-spa` bucket. The audit bucket is in the security account.

**Events.** Out: `config.deployed`. In: `ai.spend.threshold.crossed`, `ai.circuit.changed`, `user.erasure.finalized`.

**Failure behaviour:** if the audit write fails, the admin action is refused with `503 AUDIT_UNAVAILABLE`. The student plane is completely independent of the admin plane.

**SRS:** FR-ADM-01..07, NFR-07, NFR-10, FR-AI-04 (cap management).

---

## 6. Key cross-module sequences

1. **Learning loop:** lesson completed (`lesson.completed`) → adaptive mastery update, planner habit day, gamification points, analytics. Exercise answered → `exercise.attempted` → same fan-out.
2. **Exam with AI:** see §5.3 and the diagram on page 5. AI grading is quota-counted (FR-EXM-04) and asynchronous. The exam result page shows `gradingStatus: PARTIAL | GRADING_AI | COMPLETE`.
3. **Tier change:** Stripe → billing → `subscription.changed` → profile claims model, content cookie entitlement, exams entitlement, tutor tier projection, adaptive, notifications. Each module enforces its **own entitlement copy**. The JWT `qm:tier` claim is only a UI hint, at most 15 min stale.
4. **GDPR erasure:** see §11.4 and [`contracts/events.md`](contracts/events.md) §6.

---

## 7. Scheduled jobs (EventBridge Scheduler, group `cron`, Europe/Stockholm)

| Schedule | When | Target |
|---|---|---|
| `analytics-daily-aggregate` | 02:15 | Step Functions `analytics-aggregate` |
| `retention-sweep` | 03:30 | `{module}-jobs {job: retention}` |
| `stripe-reconcile` | 04:00 | `billing-jobs` |
| `dlq-redrive-ai` | 05:00 | `tutor-jobs` |
| `planner-daily-digest` | 06:30 | `planner-jobs` |
| `admin-cost-snapshot` | 07:00 | `admin-cost-snapshot` |
| `streak-at-risk` | 19:00 | `planner-jobs` |
| `ai-spend-snapshot` | hourly | `tutor-jobs` (spend gauge, threshold events) |
| `gdpr-tracker-check` | hourly | `profile-gdpr-orchestrator` (alarm on trackers > 72 h) |
| `cognito-export` | 01:30 | `profile-jobs` |

Monthly counters use the key `yyyy-mm`, so no reset job is needed.

---

## 8. Concurrency and quotas

- About 45 functions. Reserved concurrency totals about 450: content 100, exams 100, exams grader 50, profile 50, tutor-stream 30 (a cap), analytics-ingest 30, tutor-api 20, billing 45, admin 10, others small.
- A CDK Aspect enforces Σ ESM `MaximumConcurrency` ≤ reserved.
- **Pre-deployment step:** request a Lambda concurrency quota of ≥ 1,000 in dev and prod, and Bedrock TPM/RPM increases for the Haiku 5.5 and Sonnet 5.5 `eu.` profiles.
- The Scheduler default quota of 1M schedules is ample (about 120k at 10k students).
- Alarm when `ConcurrentExecutions` exceeds 80 %.

---

## 9. Frontends

- `apps/student-web` and `apps/admin-web` are Vite SPAs with i18n bundles for en and sv (hashed), KaTeX, and three.js/D3 widgets. Visualisation compute stays in the browser.
- Builds are environment-agnostic. Runtime configuration comes from `config.json` (API base, Cognito IDs) and `/config/client.json` (flags and maintenance).
- **Degradation contract:** each module UI sits behind an error boundary.
  - Optional modules collapse to a placeholder: tutor, city, recommendations, notification badge.
  - Core modules get retries with backoff and local persistence: lesson renderer, exercise checker, exam runner.
  - `503 MAINTENANCE` shows the bilingual module message.
- Rendering of CMS and tutor Markdown goes through `@qmath/render`:
  - remark/rehype with HTML disabled,
  - KaTeX with `trust:false`, `maxSize`, `maxExpand`,
  - rehype-sanitize,
  - DOMPurify inserted through a Trusted Types policy.
- CSP: `script-src 'self'`, no `unsafe-eval`, `frame-ancestors 'none'`, `connect-src 'self' https://auth.qmath.<tld> https://cognito-idp.eu-north-1.amazonaws.com`. It starts in Report-Only for 14 days.

---

## 10. Identity and access summary (page 4)

| Caller | Issuer | Reaches |
|---|---|---|
| Student (free or paid) | student pool | Student HTTP APIs and the tutor REST API, data scoped to `sub` |
| Future teacher | student pool, `qm:roles` includes `teacher` | Future `/api/teacher/*`, tenant-scoped (C-01) |
| Admin groups | admin pool | Admin API only, from allowlisted IPs, matrix in §5.11 |
| Stripe | none | Webhook route (IP set + signature) |
| Calendar clients | none | iCal route (token) |
| Developers | Identity Center (MFA every sign-in, FIDO2 preferred) | Permission sets: `QmathAdministrator` (dev; owners in prod, 1 h), `QmathDeveloper` (dev), `QmathProdReadOnly`, `QmathProdOperator` (no data-plane reads: explicit deny on DynamoDB Get/Query/Scan, data S3 reads, secrets, Bedrock), `QmathOpsApprover`, `QmathSecurityAudit`, `QmathAnalyst`, `QmathBilling` |
| CI | GitHub OIDC | `qmath-gh-{plan,deploy,web,ops}` → `cdk-qmath-*` roles |
| Break-glass | two hardware-MFA IAM users in management | `OrganizationAccountAccessRole`; any use alarms |

- Every Lambda has its own role and the module permissions boundary `qmath-boundary-<module>`.
- CloudFormation runs with the scoped execution policy `qmath-cfn-exec`. Roles can be created only with a boundary.
- All service trusts carry `aws:SourceAccount` and `aws:SourceArn`.
- Member-account root credentials are removed (centralised root access).

---

## 11. Security and privacy

### 11.1 Defence in depth (pages 3, 4)

| Layer | Controls |
|---|---|
| Organisation | SCPs (summarised after this table) plus RCP `rcp-data-perimeter`: S3, KMS, SQS, Secrets Manager and STS only for org principals or AWS services, TLS required |
| Edge | Per-plane WAF, Shield Standard, TLS 1.2+ (`TLSv1.2_2021`), HSTS preload, OAC on every bucket, no Lambda@Edge |
| Identity | Separate pools; admin MFA mandatory; refresh rotation; short tokens; explicit account linking |
| API | JWT authorizers; origin secret (Secrets Manager, rotated every 90 days with dual-value accept); stage and route throttles; zod/Pydantic validation; `userId` always taken from the JWT (IDOR prevention); body limits |
| Compute | One role per function, boundaries, no secrets in environment variables, redacting logger, reserved-concurrency caps as a denial-of-wallet control |
| Data | KMS CMKs per data class, SSL-only bucket policies, PITR, Backup, deletion protection |
| Detection | Org CloudTrail (management events plus data events on audit, exports and pseudonym only), GuardDuty (S3 and Lambda protection, all accounts), Security Hub CSPM FSBP + Config periodic (prod, management), Access Analyzer external access, Inspector Lambda (from about 10k) |

SCPs:
- `scp-region-lock`: eu-north-1, plus us-east-1 limited to edge artifacts, plus the 6 EU Bedrock destination regions for `bedrock:InvokeModel*`/`Converse*`/`ApplyGuardrail` only.
- `scp-bedrock-eu-only`: denies the `global.`, `us.`, `apac.` profiles and `CreateServiceSpecificCredential`.
- `scp-baseline-guardrails`: no IAM users or keys; no disabling of CloudTrail, GuardDuty or Security Hub; no Function URLs with `AuthType NONE`.
- `scp-prod-protect`: table, pool, vault and bucket deletion, and PITR disable.
- `scp-protect-kms`.

**KMS keys** (ADR-0021):

| Key | Account | Used for |
|---|---|---|
| `qmath-pii` | prod, dev | Tables, PII buckets, SQS, bus, logs |
| `qmath-pseudo` | prod, dev | Pseudonym table |
| `qmath-analytics` | prod, dev | Lake, Firehose, Athena |
| `qmath-secrets` | prod, dev | Secrets Manager |
| `qmath-backup` | prod, dev | Vault |
| `qmath-audit` | security | Audit and CloudTrail buckets |
| `qmath-backup-copy` | security | LAG vault |

Public content and SPA buckets use SSE-S3.

**Secrets Manager:** `billing/stripe-restricted-key`, `billing/stripe-webhook-secret`, `profile/idp-google`, `profile/idp-microsoft`, `profile/apple-signin-key`, `edge/origin-verify`, `content/cookie-signing-key`, `notifications/unsubscribe-hmac`. Lambdas read them through the Parameters and Secrets extension (cache 300 s). Non-secret configuration lives in SSM standard parameters.

### 11.2 Admin audit (ADR-0018)

- One JSON object per phase (`intent`, `outcome`): `auditId` (ULID), `ts`, `actor{sub, groups, ipTruncated, mfaMethod, authTime}`, `action`, `target{type, id}`, `reason`, `requestId`, `result`, `diff` (config only, PII hashed), `prevHash`.
- The key is `dt=YYYY-MM-DD/hour=HH/{auditId}.json` in `qmath-prod-admin-audit-{acct}`: Object Lock COMPLIANCE for 2 years (dev GOVERNANCE, 1 day), SSE-KMS `qmath-audit`.
- The bucket policy allows `PutObject` only from the `qmath-prod-admin-bff` role and denies deletes. The records contain opaque IDs only.
- **Reads of student PII are audited** too (`pii.view`, `account.search`).
- Queries use the `AUDIT#` index in the admin table; full records are read cross-account by the `auditor` group.
- Firehose batching is a possible later optimisation, never a replacement for the synchronous write.

### 11.3 Consent and pseudonymisation

- The consent banner appears before any non-essential collection, in sv and en. Before sign-in, consent is kept only in `localStorage`, and it is synced on first sign-in.
- `PUT /profile/v1/me/consent {analytics, deviceSignals, marketingEmail, policyVersion}` appends to `CONSENTLOG#` and emits `user.consent.changed`. The analytics consent cache updates within seconds, plus up to 60 s of in-memory caching. Withdrawal takes effect immediately on the client.
- Device signals (PRV-02) are collected only with `deviceSignals` consent and only where the browser supports them: network type and effective speed (no SSID), battery (Chromium only), orientation, audio output (browser-exposed only), resolution, timezone and theme. Unsupported signals are skipped.
- `pseudoId` is a random UUIDv4 in the isolated pseudonym table. It is not derivable from `sub`. Deleting the mapping unlinks all lake rows.

### 11.4 GDPR rights (FR-AUTH-04, FR-ADM-04, PRV-05) (ADR-0019)

- **Export**
  1. `POST /profile/v1/me/exports` (fresh `auth_time`) or the admin route creates `DSR#{id}` with the participant list from SSM `/qmath/{env}/privacy/participants/*`.
  2. `user.export.requested` fans out to every module.
  3. Each module writes `gdpr-exports/staging/{id}/{module}.json` and emits `gdpr.export.part.ready`.
  4. The orchestrator zips the parts (JSON plus a sv/en README) and emits `user.export.ready`.
  5. Notifications sends an email with **no data and no link**.
  6. The student downloads in-app through a 15-minute presigned URL. Objects expire after 7 days.
- **Erasure** (7-day grace)
  1. `DELETE /profile/v1/me` (re-auth) or the admin route (step-up plus a second approver) runs `AdminDisableUser` and `AdminUserGlobalSignOut`, and creates the tracker.
  2. It emits `user.deletion.requested`: billing cancels the subscription now and planner pauses reminders.
  3. A one-time Scheduler schedule fires at T + 7 d. Support can cancel during the grace period (`user.deletion.cancelled`).
  4. At T + 7 d, `user.deleted` (outbox) fans out. Every module deletes its data idempotently and emits `gdpr.erasure.completed`. Analytics deletes curated rows by `pseudoId`, then the mapping; raw data expires within ≤ 30 d. Billing deletes the Stripe customer and minimises invoices. Notifications keeps the SES suppression hash.
  5. When all modules are done, the orchestrator deletes the profile, writes `ERASED#{sub}` (TTL 100 d, longer than any backup) and calls `AdminDeleteUser` last.
  6. It emits `user.erasure.finalized` and writes an audit record.
  7. The hourly check alarms on trackers older than 72 h. A day-20 alarm protects the 30-day legal deadline.
- **Backups** are not rewritten. They expire within ≤ 90 d, and the erasure ledger is **replayed on every restore** (§12.3). The privacy notice states this.

### 11.5 Retention schedule (PRV-04; DPO to confirm, ADR-0019)

| Data | Retention |
|---|---|
| Account and profile | Account lifetime. Inactive for 24 months → warning → erasure |
| Learning profile, exam attempts and feedback, planner, city | Account lifetime (completed planner items 12 months) |
| Tutor Q&A text (scrubbed) | **180 days** (TTL). Text-free difficulty events go to aggregates |
| Raw analytics events and device signals | **30 days** |
| Curated (pseudonymous) analytics | 24 months |
| Anonymous aggregates (k ≥ 10) | Indefinite |
| In-app notifications | 90 days. SES event log 30 days |
| Billing invoice references | 7 years (minimised) |
| Application logs | 14–90 days prod, 7 days dev |
| WAF logs (BLOCK/COUNT only, headers redacted) | 30 days |
| Admin audit | 2 years (Object Lock) |
| CloudTrail | 400 days |
| PITR / AWS Backup | 35 days / up to 90 days (monthly) |
| GDPR exports | 7 days |
| Bedrock invocation logs | Disabled in prod |

### 11.6 Subprocessors

- AWS: GDPR DPA with SCCs.
- Stripe Payments Europe: processor, and independent controller for fraud and KYC.
- Google, Microsoft, Apple: independent controllers for social sign-in.
- Anthropic: not a subprocessor when reached through Bedrock. Confirm this.
- GitHub and Slack: operational tools only, never student PII.
- A DPIA is recommended because of profiling, AI processing and device signals.

---

## 12. Resilience and DR (page 9)

### 12.1 Targets

- 99.5 % best effort, single region.
- RPO: ≤ 5 min for tables (PITR) and 24 h for S3 content (Backup + versioning).
- **RTO target 2–4 h** against the requirement of 1 working day (C-07, NFR-12).

### 12.2 Backup design (ADR-0020)

| Store | Protection |
|---|---|
| All DynamoDB tables | PITR 35 d. AWS Backup plan `qmath-prod-daily`: daily 02:00 UTC kept 7 d, monthly kept 90 d. **Copy to the logically air-gapped vault `qmath-backup-lag` in the security account (eu-north-1)**, same retention. Local vault `qmath-prod-vault` (CMK, Vault Lock governance → compliance after the first restore drill) |
| `content-assets`, `content-published` | Versioning + AWS Backup for S3 daily + LAG copy. The content table also gets a monthly DynamoDB export to S3 (portable CMS escrow) |
| SPA buckets | Versioning + release tarballs (`web-releases`, 90 d) |
| Cognito | Deletion protection, SCP, daily attribute export incl. `custom:qmid` (no hashes). Recovery = RB-11: re-create pool, bulk-import users with their `qmathUserId`, force password reset; federated users re-link by verified email. No module data changes (ADR-0026) |
| `exam-artifacts` | Versioning (noncurrent versions 30 d) + AWS Backup for S3 daily + LAG copy (review F-08) |
| Analytics lake | Not backed up: raw data is transient and curated data can be rebuilt. Accepted |
| Audit and CloudTrail | Object Lock is the protection |

There is **no cross-region copy**, because "stored in eu-north-1" is read strictly. Copying to an EU region is an open PO/DPO decision (§15).

### 12.3 Restore runbook summary (RB-01)

1. Declare the incident and switch AppConfig maintenance on for the affected module only (RB-02).
2. Choose the restore point (PITR timestamp or a recovery point; from the LAG vault, share through RAM to prod).
3. Restore into a **new** table `qmath-prod-{module}-r{yyyymmddhhmm}`. Re-enable TTL, Streams (outbox), PITR and tags.
4. **Replay the erasure ledger** (`privacy-ledger-replay`) for every erasure newer than the restore point, **before** any cut-over. This step is mandatory. The ledger is read from the **admin-audit Object Lock bucket** (every `user.erasure.finalized` is written there), not only from the profile table's `ERASED#` items, so a profile-table restore cannot lose it (review F-07). A CI test asserts the RB-01 step order.
5. Run smoke queries and reconcile against events since the restore point (archive replay to that module's rule if needed).
6. Repoint SSM `/qmath/prod/{module}/table-name` and redeploy only `{Module}-Svc`.
7. Clear maintenance, write an audit record and run a post-mortem. Keep the old table for 7 days.

S3 is restored from versions or a Backup restore, or content is rebuilt by re-running the publisher. Restores are drilled quarterly in dev and once a year in prod (into a side table), and the measured RTO is recorded.

### 12.4 Failure isolation summary

| Failure | Impact | Containment |
|---|---|---|
| Bedrock or tutor down | Tutor and AI grading | Breaker, fallback, SQS buffering, hidden tutor UI. Lessons and exams fine |
| AI cap reached | AI features | Ladder, `PENDING_AI`, admin alert |
| Stripe down | Checkout, portal, refunds | Entitlements from DynamoDB, webhook retries, reconciliation |
| Content API down | Premium cookie refresh | Static bundles, 24 h cookies |
| Analytics down | Analytics gap | Fire-and-forget |
| Poison event | One queue | DLQ, alarm, admin re-drive |
| Origin secret mismatch | All APIs `403` | Dual-value accept, rotation waits for `Deployed`, canary |
| Pre-token trigger error | Claims degraded | Fail closed to free |
| eu-north-1 regional outage | Total | Accepted under 99.5 %. Status page outside AWS |

---

## 13. Observability (page 10)

- **Logs:** Powertools JSON. Every log group is created in CDK with a retention period; an Aspect fails synth otherwise, and a Config rule catches drift.
  - Retention: prod 30 d by default, analytics-ingest and content 14 d, billing and admin 90 d. Dev 7 d.
  - Redaction of `email`, `name`, `prompt`, `answer` and `Authorization`. The log key is `pseudo_uid` (an HMAC), never the email address.
  - Debug sampling 1 %.
- **Metrics:** about 40 EMF series in the `Qmath` namespace with fixed cardinality. Examples: `AITokensInput/Output`, `AICostMicroUSD`, `AISpendMonthToDateUSD`, `QuotaRejections{Reason}`, `TutorTTFTMs`, `GuardrailInterventions`, `ExamSubmissions`, `GradingDurationMs`, `SignUps`, `SubscriptionEvents`, `AnalyticsEventsDropped`, `ClaimsFallback`, `CacheHitRatio`, `AISpendDriftPct`.
- **Tracing:** X-Ray active on the tutor, exams and graders, the billing webhook and notifications. Pass-through elsewhere. 100 % in dev. The correlation ID travels in `detail.meta.correlationId`.
- **Uptime:** a Route 53 HTTPS health check on `/api/content/v1/health` (alarm in us-east-1), plus one Synthetics canary every 30 min (SPA, catalog, JWKS, exams health, admin returns 403 from a non-allowlisted IP).
- **Alarms:** SNS `alarms-critical` (Slack via AWS Chatbot **and SMS** to the two on-call phones) and `alarms-warning` (email). The **only paging alarm** is the composite `prod-platform-degraded` (canary OR health check OR API 5xx > 2 %), plus AI spend at 100 %. The on-call model and break-glass path are defined in ADR-0027. Other alarms cover module errors, throttles, DLQ depth > 0, DynamoDB errors, AI spend at 70/85/95/100 %, Bedrock throttles, SES reputation, Firehose delivery, the Stripe webhook, origin-secret rejects > 50/h, `ConcurrentExecutions` > 80 %, and the CodeDeploy alias alarms.
- **Dashboards:** `qmath-prod-ops`, `qmath-prod-ai` and `qmath-prod-cost`. The ops and cost dashboards include cross-region widgets for the CloudFront, WAF, billing and Route 53 metrics in us-east-1.
- **Admin health and cost view (FR-ADM-05):** cached `GetMetricData`, daily Cost Explorer snapshots, the live AI spend counter, DLQ depths and breaker states. No paid API is called per page view.
- **Cost controls** (ADR-0022): (1) the real-time AI cap in DynamoDB; (2) Budgets: org 300, prod 250, dev 50, Bedrock + Marketplace 132 (1.1 × cap), plus module tag budgets; (3) Budgets actions (dev automatic SCP deny; prod manual-approval IAM deny); (4) Cost Anomaly Detection per service, account and `qmath:module` tag.
  - Cost allocation tags: `qmath:env`, `qmath:module`, `qmath:owner`, `qmath:data-class`.
  - Bedrock application inference profiles are tagged per route and tier.
  - CUR 2.0 with Athena is deferred until about 10k students.

---

## 14. Delivery (ADR-0023)

### 14.1 Repository layout (pnpm workspaces + Turborepo)

```
qmath/
├─ apps/{student-web,admin-web}/
├─ services/{profile,content,exams,tutor,analytics,adaptive,planner,notifications,gamification,billing,admin}/
│    └─ src/ handlers, migrations/NNNN-*.ts, test/
├─ packages/{contracts,cdk-constructs,shared-lambda,ai-core,render,edge-guard,authz,eslint-config}/
├─ infra/ bin/qmath.ts, lib/{foundation,modules,org,security}/, config/{dev,prod}.ts, guard/qmath.guard
├─ runbooks/  (SSM Automation YAML, RB-01..RB-10)
└─ .github/workflows/{ci.yml,deploy.yml,ops-run.yml,_deploy-module.yml}
```

### 14.2 Stacks per environment (about 33)

- **Foundation:**
  - `Qmath-{env}-Edge` (us-east-1): certificates, both WAF ACLs, CloudFront Functions.
  - `-Security`: KMS.
  - `-Bus`: bus, archive, registry, `cron` group, target DLQ.
  - `-Platform`: zone, regional certificates, the `origin-api` and `origin-admin-api` custom domains, AppConfig app.
  - `-Observability`, `-Budgets`, `-Backup`, `-Ops` (runbooks).
- **Per module:** `{Module}-Data` (stateful, termination-protected, RETAIN; the student Cognito pool is in `Profile-Data`, the admin pool in `Admin-Data`) and `{Module}-Svc` (stateless) for the 11 modules.
- **Web:** `StudentWeb`, `AdminWeb` (distributions, buckets).
- **Organisation apps:** `QmathOrg` (management: SCPs, RCPs, Identity Center, Budgets, anomaly monitors) and `QmathSecurityAccount` (audit bucket, CloudTrail bucket, LAG vault, delegated admins).
- **Cross-stack references** use only SSM parameters `/qmath/{env}/{owner}/{name}`. There are no `Fn::ImportValue` exports; the only exception is the static `crossRegionReferences` for us-east-1 certificate and WAF ARNs.
- **L3 constructs:** `QmathModuleService`, `QmathModuleData`, `QmathEventConsumer`, `QmathMonitoredFunction`, `PrivacyParticipant`, `QmathStaticSite`, `QmathRunbook`.

### 14.3 Pipeline

1. **PR (`ci.yml`):**
   - lint, typecheck and unit tests (affected only);
   - **contract compatibility** for API OpenAPI and event schemas;
   - `cdk synth --strict` with cdk-nag (AwsSolutions + Serverless);
   - cfn-guard (EU region, PITR, CMK, log retention, tags, arm64, aliases);
   - Access Analyzer `validate-policy`;
   - gitleaks, OSV-Scanner, Semgrep;
   - `cdk diff` posted as a comment, with the **stateful diff guard**;
   - frontend preview at `pr-<n>.preview.dev.qmath.<tld>`.
2. **Main (`deploy.yml`):**
   - build once into one cloud assembly;
   - path filter → foundation job (if changed) → **module matrix** (`concurrency: deploy-{env}-{module}`);
   - dev deploy, then migration Lambda (after an on-demand backup), then integration tests;
   - GitHub environment `prod` approval (1 reviewer, no self-review, `main` only);
   - prod deploy with CodeDeploy `Canary10Percent5Minutes` + pre-traffic hook + alarm rollback;
   - smoke tests.
3. **Frontend:** `s3 sync` (immutable assets, `index.html` no-cache), invalidate `/index.html` and `/config.json`, archive the tarball.
4. **Ops (`ops-run.yml`):** `prod-ops` environment (2 reviewers) → `ssm:StartAutomationExecution` on allowlisted runbooks. Destructive runbooks add an `aws:approve` step by an Identity Center MFA approver.

### 14.4 Release safety and migrations

- Data and Svc stacks are split, so a Svc redeploy never touches data.
- The diff guard blocks replace or delete of tables, buckets, pools, keys and archives unless the PR has the label `allow-stateful-change` and a second CODEOWNER approves.
- DynamoDB migrations use expand → backfill → contract. They are idempotent, with a `_meta#migrations` cursor.
- Never use hotswap or `--express` in prod.
- Rollback: RB-06 repoints the alias in about 1 min, or a workflow redeploys the previous SHA.

---

### 14.5 Operating model and on-call (ADR-0027)

- Minimum launch team: 2 named people, *Platform owner* (primary) and *Backup operator* (secondary), both `QmathOpsApprover`.
- Best-effort on-call Mon–Fri 08–18 Europe/Stockholm. Out-of-hours paging (SMS + Slack) only for `prod-platform-degraded` and AI spend at 100 %.
- Single-operator **break-glass** for RB-01/RB-02/RB-06 after 60 min without a second reviewer: written reason, critical alarm, audit record, post-hoc review within 2 working days.
- Quarterly restore drill against a prod side table (never swapped), with the measured RTO recorded. PITR is on in dev too.
- RB-11 "Cognito pool loss" (ADR-0026) is drilled in dev before launch, then yearly.

## 15. Environments

| | dev | prod |
|---|---|---|
| Account | `qmath-dev` | `qmath-prod` |
| Domains | `app.dev.`, `admin.dev.`, `auth.dev.`, `origin-api.dev.` | `app.`, `admin.`, `auth.`, `auth-admin.`, `origin-api.`, `origin-admin-api.` |
| CloudFront | Free plans, WAF default BLOCK + team IP allowlist (not public) | Student Pro, admin PAYG, apex Free |
| Cognito | Separate dev pools; localhost callbacks allowed | Prod pools |
| Data | Synthetic only; no PITR, no Backup; buckets may be DESTROY | PITR, Backup + LAG copy, deletion protection |
| Bedrock | Same models; Budgets action automatically denies at USD 15; invocation logging on (7 d) | Cap USD 120; invocation logging off |
| Stripe | Test mode | Live, restricted key |
| Logs | 7 d | 14–90 d |
| Security tooling | GuardDuty only | GuardDuty, CSPM, Config, CloudTrail data events |
| Deploy | AllAtOnce, automatic on merge | Canary, manual approval |

Developers may deploy a personal sandbox of one Svc stack in dev (`-c sandbox=<user>`). Sandboxes are destroyed nightly.

---

## 16. Cost summary (see [`cost-estimate.md`](cost-estimate.md))

| Scenario | AWS total (USD/month) | Of which AI | Notes |
|---|---|---|---|
| 1k students (prod + dev + management + security) | **≈ 234** (≈ 269 with AI at the full cap) | ≈ 85 (+10 dev) | Inside the USD 200–300 target. Non-AWS: GitHub Team + Apple developer ≈ 20 |
| 10k students | **≈ 1,280** | ≈ 790 | **Exceeds USD 300.** About USD 0.13 per registered student; about 6 % of estimated MRR. The PO must confirm whether "USD 3,000" is the growth ceiling |

All figures are estimates. The pricing MCP server was unavailable, so verify them with the AWS Pricing Calculator.

---

## 17. Open questions and risks

### For the product owner
1. **The budget at scale:** confirm that the SRS "USD 3,000/month" is the growth ceiling. The 10k scenario is about USD 1,280 (ADR-0024).
2. Confirm the AI quotas, the USD 120 cap with its free/paid pools, and the cap growth formula. Confirm whether free users get any deep (Sonnet) answers.
3. Should AI grades count toward practice scores before calibration on 200+ labelled solutions? The proposal is to show them as "practice feedback" until then.
4. Admin access: do admins have a fixed-egress IP or VPN? If not, the IP allowlist must be replaced by passkeys plus Plus threat protection, which is a documented risk acceptance.
5. Microsoft sign-in supports personal accounts only at launch. University accounts need per-tenant Entra IdPs (institutional SSO).
6. Should the admin plane move to a separate registrable domain (ADR-0003)?
7. GitHub plan: are required reviewers available on environments for a private repo (Team or Enterprise)?

### For the DPO and legal
8. Approve the retention schedule (§11.5): tutor Q&A 180 d, raw analytics 30 d, curated 24 months, audit 2 years, inactivity erasure at 24 months.
9. The 7-day erasure grace period, and the statement that backups expire within ≤ 90 d.
10. **WAF logs contain client IPs in us-east-1** (CLOUDFRONT scope). Options: filtered CloudWatch logs for 30 d (proposed), a Firehose relay to eu-north-1, or no WAF logs.
11. CloudFront edge transit outside the EU, and Bedrock EU cross-region routing (six EU regions). Record both in the DPIA and ROPA.
12. Whether a backup copy in another **EU** region would be acceptable (it is currently off).
13. A DPIA for profiling, AI processing and device signals. Art. 22 disclosure for AI grading, with the "request human review" route provided. Minors (digital consent age 13).
14. Lawful basis for keeping Q&A for the student profile (core service), and for analytics (consent).
15. Swedish bookkeeping retention for minimised invoice references (7 years).

### Technical risks to verify before build
16. Verify these in eu-north-1:
    - REST API response streaming with a CloudFront 60 s read timeout (fallback: Function URL + OAC);
    - passkey-as-MFA in the admin pool (fallback: TOTP);
    - a regional WAF association on Cognito;
    - AWS Backup logically air-gapped vault support for DynamoDB and S3;
    - S3 Tables (not used);
    - Synthetics runtimes.
17. Bedrock checks:
    - `list-inference-profiles` for every `eu.` profile from eu-north-1;
    - TPM/RPM quotas;
    - **AWS Marketplace payment instrument** for Claude (SEPA risk);
    - whether new-account credits apply to Marketplace-billed models.
18. Fresh-account Lambda concurrency quota below the ~450 reserved: file the increase before the first deploy.
19. Prompt-cache hit rate under cross-region routing is assumed at 50 % (1k) and 80 % (10k). The AI cost sensitivity is about ±15 %.
20. Canary deployments carry a weak statistical signal at low traffic. Until about 10k students the pre-traffic hook is the main release gate.
21. Exam integrity: the tutor lock depends on `exam.started` delivery (< 1 s typical), and the client-side hide is the first line. Anti-cheat is out of scope.
22. Student pool credential stuffing: Essentials has no adaptive auth. The regional WAF (≈ USD 8.50) is added when the `SignInSuccesses`/failure ratio triggers it.
