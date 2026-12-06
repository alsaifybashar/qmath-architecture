# Qmath — AWS Architecture

> Status: **integrated design v1.1** (2026-12-02). It merges the eight specialist designs in `working/` (01–08), applies the lead's binding decisions, and records every significant choice as an ADR in [`adr/`](adr/README.md).
> v1.1 applies the [Well-Architected review v2](well-architected-review-v2.md) (W2-01..W2-47) through ADR-0028..ADR-0040. Where an older ADR and one of these disagree, the newer ADR wins.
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
| 2 | Accounts & environments | §3.2, §14, §15 |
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
   ├─ /config/client.json     → S3 (flags + maintenance UI state, 60 s TTL)
   ├─ /config/plans.{locale}.json → S3 (static plans bundle, ADR-0034)
   ├─ /api/auth/*             → (via the /api/* behaviour) auth-token-handler: PKCE exchange, refresh, logout; HttpOnly cookie (ADR-0038)
   ├─ /api/tutor/*            → origin-api.qmath.<tld>/tutor   (REST API, STREAM, 60 s read timeout)
   ├─ /api/planner/v1/ical/*  → origin-api.qmath.<tld>/planner (cached 15 min)
   └─ /api/*                  → origin-api.qmath.<tld>/{module} (HTTP APIs, JWT student pool; CachingDisabled)
Student browser ──OAuth2 PKCE──► auth.qmath.<tld> (Cognito managed login, student pool, regional WAF, ADR-0038)

Admin browser ──HTTPS──► CloudFront admin.qmath.<tld> (PAYG, WAF qmath-prod-admin-waf: default BLOCK, IP allowlist)
   ├─ /*      → S3 admin SPA (OAC)
   └─ /api/*  → origin-admin-api.qmath.<tld>/admin (origin mTLS, HTTP API, JWT admin pool) → admin-bff → {module}-admin-port
Admin browser ──OAuth2 PKCE + MFA──► auth-admin.qmath.<tld> (Cognito admin pool, Plus)

Modules ──PutEvents──► EventBridge qmath-prod-domain-bus ──rule──► SQS {module}-events-q (+DLQ) ──► consumer Lambda
Tutor module only ──ConverseStream / Converse──► Bedrock eu.* inference profiles (EU regions only)
Stripe ──webhook──► app.qmath.<tld>/api/billing/v1/webhooks/stripe (WAF Stripe IP set + signature)
```

On every `/api/*` behaviour, a CloudFront Function strips the `/api` prefix, and CloudFront adds the origin custom header `x-qmath-origin: <secret>`. The default `execute-api` endpoints are disabled on every API (ADR-0003). Requests that bypass CloudFront are stopped before they reach Lambda where possible (ADR-0031):
- **Public routes** (health, plans, anonymous-events, iCal, unsubscribe, Stripe webhook) have a Lambda REQUEST authorizer on `x-qmath-origin` (cache 300 s, constant-time compare with the current and previous secret) and route throttles well below the stage limit (5–20 rps). A request without the header gets `401` from API Gateway without invoking anything. The route throttles are the real flood bound.
- **JWT routes** keep the JWT authorizer, so unauthenticated bypass traffic never reaches Lambda.
- The in-function `@qmath/edge-guard` check (`403`) stays as a second layer.
- **Admin origin:** CloudFront origin mTLS to `origin-admin-api` (private-CA client certificate, rotated yearly). The admin IP allowlist cannot be bypassed at the origin.
- **Student origin:** origin mTLS is not available on the Pro plan. It is enabled when the distribution leaves Pro (about 10k students), and the authorizer is then retired. Until then, a random-header flood is a documented risk acceptance bounded by the route throttles.

### 3.2 Accounts (page 2, ADR-0001, ADR-0039)

| Account | Contents | Notes |
|---|---|---|
| `qmath-management` | Organizations (SCPs, RCPs, tag policy), IAM Identity Center (home region eu-north-1), break-glass users, consolidated Budgets, Cost Anomaly Detection, domain registration, Anthropic use-case submission and Marketplace payment profile | No workloads |
| `qmath-security` | Org CloudTrail bucket (Object Lock), **admin audit bucket `qmath-prod-admin-audit-{acct}` (Object Lock COMPLIANCE; also holds the `erasure-ledger/` prefix, ADR-0029)**, GuardDuty, Security Hub CSPM (enabled in this account too, ADR-0037), Config and IAM Access Analyzer delegated admin, security alert SNS and the security-finding routing rule (ADR-0037), **AWS Backup logically air-gapped vault `qmath-backup-lag` (eu-north-1)**, KMS `qmath-audit` and `qmath-backup-copy` | Prod operators have no write or delete rights here |
| `qmath-dev` | Full stack, `*.dev.qmath.<tld>`, CloudFront Free plans, team-IP allowlist WAF, Bedrock capped at USD 15/month, lean profile (§15, ADR-0030) | Synthetic data only |
| `qmath-prod` | Full stack, `qmath.<tld>` zone | Prod data |
| `qmath-recovery` | **Empty** clean-room account in the `Recovery` OU. The LAG vault is RAM-shared to it, with an MPA team (2 on-call operators + PO). Same SCP/RCP baseline as prod and its own break-glass. Used only by RB-15 (ADR-0039) | About USD 0 idle |

There is no separate backup account and no Control Tower. OU layout: `Security`, `Workloads/Dev`, `Workloads/Prod`, `Workloads/Tooling`, `Recovery`, `Suspended` (ADR-0042). Routine restores use RB-01 in prod. `qmath-recovery` is for the compromised-account case only (ADR-0039).

### 3.3 Network posture (page 3, ADR-0003)

- **There is no VPC.** Default VPCs are deleted. Lambda reaches DynamoDB, S3, SQS, EventBridge, Bedrock, Firehose, SES, Cognito, Secrets Manager and AppConfig over public AWS endpoints with SigV4 and TLS 1.2+.
- NFR-08 segmentation is done through accounts, planes and IAM:
  - trust zones Z0 Internet → Z1 Edge → Z2a student plane / Z2b admin plane → Z3 compute (one role per function) → Z4 data → Z5 management/delivery → Z6 third parties.
- Revisit trigger: if the platform ever needs Aurora/RDS, ElastiCache, OpenSearch provisioned or self-hosted compute, add a per-environment isolated VPC (2 AZ, no NAT, gateway endpoints for S3 and DynamoDB, only the interface endpoints required).

### 3.4 Edge configuration (page 3, ADR-0004, ADR-0025, ADR-0031, ADR-0034)

| Item | Student plane | Admin plane |
|---|---|---|
| Hostname | `app.qmath.<tld>` | `admin.qmath.<tld>` (subdomain; a separate registrable domain is optional hardening, ADR-0003) |
| Distribution | `qmath-prod-student`, **CloudFront flat-rate Pro** (USD 15/month: includes WAF, request fees, log ingestion and the `qmath.<tld>` zone; no overage) | `qmath-prod-admin`, pay-as-you-go, PriceClass_100 |
| WAF | `qmath-prod-student-waf`, default ALLOW, 15 of 25 rules: Stripe webhook allow and block, denylist, IP reputation, `rl-global` 3,000/5 min/IP, `rl-auth` (`/api/profile/*`) 100, `rl-tutor` (`/api/tutor/*`) 150, `rl-exams-ai` (`/api/exams/*/submit*`, `/api/exams/v1/exercises/*`; STARTS_WITH/CONTAINS byte matches, no regex on Pro, ADR-0034) 100, `rl-ingest` (`/api/analytics/*`) 600, `rl-ical` 600, anonymous IP (hosting provider in COUNT), CRS (XSS_BODY and SizeRestrictions_BODY in COUNT, re-applied by label outside `/api/tutor`, `/api/exams`, `/api/planner` so LaTeX is not blocked), KnownBadInputs, oversize body >16 KB | `qmath-prod-admin-waf`, **default BLOCK**: `rl-admin` 300/5 min, IP reputation, CRS (SizeRestrictions_BODY in COUNT for CMS), KnownBadInputs, `allow-admin-ipv4/v6` |
| Origin domain | `origin-api.qmath.<tld>` (regional custom domain, eu-north-1 cert). Public routes: origin authorizer + route throttles (ADR-0031) | `origin-admin-api.qmath.<tld>`, **origin mTLS** truststore (ADR-0031) |
| Origin timeouts | API read 60 s (tutor streams with 15 s pings) | Origin response timeout 30 s, matching the admin integration (ADR-0032) |
| Cache behaviours | **8 of 10** used (Pro limit), 2 kept as headroom. Includes an explicit `/content/v1/premium/*` behaviour with the signed-cookie trusted key group. Only managed policies on Pro. API behaviours use `CachingDisabled` (iCal excepted); the catalogue, course outlines and plans are static locale bundles instead (ADR-0034) | As needed (PAYG) |
| Cognito domain | `auth.qmath.<tld>`, regional WAF on the user pool (ADR-0038) | `auth-admin.qmath.<tld>` |
| Headers | CloudFront Functions `spa-rewrite` and `security-headers` (CSP, Permissions-Policy, COOP) plus the managed `SecurityHeadersPolicy`. The Pro plan disallows custom response-header policies | Custom response-headers policy |

- New WAF rules start in COUNT for 7 days. The student WAF uses no regex rule statements, because Pro excludes them; cfn-guard enforces this (ADR-0034).
- `@qmath/shared-lambda` gzips API JSON responses over 1 KB (never SSE), because CloudFront does not compress under `CachingDisabled` (ADR-0034).
- **Route 53 health checks** target the static CloudFront object `/health.json`, not a public origin route, so an origin flood cannot cause false pages. The canary adds an IAM-signed probe, and profile and billing get their own checks (ADR-0031, ADR-0040).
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
| AWS WAF (REGIONAL scope) | Web ACL on the student Cognito user pool: sign-in/token rate rule (100/5 min/IP) and IP reputation (ADR-0038) | profile |
| Route 53, ACM, self-managed CA (client cert, key in Secrets Manager; not AWS Private CA) | DNS, certificates, health checks on `/health.json`, admin origin mTLS client certificate (ADR-0031) | platform, observability, admin |
| S3 | SPA buckets, web releases, content (assets/published), analytics lake, Athena results, GDPR exports, exam artifacts, edge logs, canary artefacts, backups, outbox-failure destinations, audit and erasure ledger (security account). Full list in §4.4 | all |
| Cognito user pools (Essentials student, Plus admin) | Student and admin identity, federation, MFA, managed login | profile, admin |
| API Gateway HTTP API (×11) | One API per module (10 student + 1 admin), JWT authorizers, Lambda REQUEST origin authorizers on public routes (ADR-0031) | all except tutor |
| API Gateway REST API (×1) | Tutor, response streaming (SSE), Cognito authorizer | tutor |
| Lambda (**`nodejs24.x`** arm64, pinned by cfn-guard; Python 3.13 for SymPy) | All compute, about 50 functions, code-signed (ADR-0040). New in v1.1: `auth-token-handler` (ADR-0038), one origin authorizer per public API (ADR-0031), `outbox-sweeper` per outbox module (ADR-0033), the admin audit-outcome sweeper (ADR-0032), the re-page Lambda (ADR-0040) | all |
| DynamoDB on-demand (12 tables) | One table per module plus the isolated pseudonym table; PITR; Streams for the outbox | all |
| EventBridge custom bus `domain-bus`, archive, schema registry | Domain events | all |
| EventBridge Scheduler | Exam auto-submit, planner reminders, cron jobs, erasure grace timer | exams, planner, profile, tutor, analytics, billing |
| SQS (standard + FIFO) | One consumer queue + DLQ per module, AI grading, Stripe FIFO, auto-submit, `exams-symbolic-q` and `content-publish-q` (ADR-0032), cron on-failure destinations (ADR-0033) | all |
| Step Functions Standard | Analytics daily aggregation | analytics |
| Amazon Bedrock (Claude Haiku 5.5, Sonnet 5.5, Nova Micro, Nova 2 Lite; EU profiles), Guardrails | Tutor, AI grading, router | tutor only |
| Data Firehose, Glue Data Catalog, Athena | Analytics ingest to Parquet and Iceberg; queries | analytics |
| SES | Transactional and reminder email, Cognito email | notifications, profile |
| AppConfig | `feature-flags`; `ai-limits` (tutor and grading functions only, environment `prod-emergency`) (ADR-0030) | admin (write); readers listed in §4.5 |
| SSM Parameter Store | Per-module server-side maintenance flag `/qmath/{env}/maintenance/{module}` (ADR-0030), cross-stack references, non-secret config | all |
| Secrets Manager | Stripe keys, IdP secrets, origin secret, signed-cookie key, unsubscribe HMAC, admin mTLS client certificate | billing, profile, content, notifications, edge, admin |
| KMS | CMKs per data class | all |
| AWS Backup (advanced features for DynamoDB) | Tiered backups, logically air-gapped copy in the security account, RAM-shared to `qmath-recovery` with MPA (ADR-0039) | platform |
| CloudWatch (Logs, EMF metrics, alarms, dashboards, Synthetics), X-Ray, SNS | Observability | all |
| Budgets, Cost Anomaly Detection, Cost Explorer | Cost control | platform, admin |
| CloudTrail, GuardDuty, Security Hub CSPM, Config, IAM Access Analyzer | Detective controls | platform/security |
| Organizations, Identity Center, SSM Automation, Multi-party approval | Accounts, developer access, runbooks, recovery-vault approval (ADR-0039) | platform |
| AWS Signer | Lambda code signing (Enforce in prod, Warn in dev) (ADR-0040) | all |
| Stripe (external) | Checkout, Customer Portal, webhooks | billing |

### 4.2 API layer (ADR-0005, ADR-0006, ADR-0007, ADR-0031, ADR-0032)

- **One HTTP API per student module** (profile, content, exams, analytics, adaptive, planner, notifications, gamification, billing) plus **one REST API for the tutor**. All of them are mapped on `origin-api.qmath.<tld>` with API mapping key `{module}`. The public URL is `https://app.qmath.<tld>/api/{module}/v1/...`.
- HTTP APIs use the `$default` stage, payload format 2.0, a JWT authorizer (issuer = student pool, audience = `student-spa` client), throttling 200 rps with burst 400 (analytics 100/200), a 12 s integration timeout and JSON access logs.
- **Public routes** carry the origin REQUEST authorizer and a route throttle: health 5, plans 10, anonymous-events 20, iCal 20, unsubscribe 5, Stripe webhook 20 rps (ADR-0031). WAF applies to them only via CloudFront.
- The **admin HTTP API** is mapped on `origin-admin-api.qmath.<tld>` as `admin` and is reachable only through `admin.qmath.<tld>/api/admin/v1/...`. Five layers protect it: the WAF IP allowlist, origin mTLS (ADR-0031), the origin secret, an admin-pool JWT authorizer, and BFF group checks. It is deliberately **not** a REST API with a resource-policy IP restriction, because behind CloudFront that policy would only see CloudFront IPs. Its integration timeout is **30 s** (ADR-0032).
- **Timeout-budget rule** (ADR-0032), enforced for synchronous chains by a CDK Aspect: integration timeout > function timeout ≥ Σ(downstream timeout × attempts) + 1 s. Main chains:

  | Chain | Budget |
  |---|---|
  | Admin | CloudFront origin 30 s = integration 30 s > `admin-bff` 28 s > port client `requestTimeout` 18 s × 1 attempt ≥ port ≤ 18 s. Long operations return `202 {jobId}` |
  | Exercise check | grader 4 s < client 5 s × 1 < `exams-api` 10 s < integration 12 s |
  | Billing → Stripe | 3 s × 2 attempts inside `billing-api` 10 s |
  | Tutor stream (streaming; the function must outlive the stream) | generation 60 s < integration 120 s < `tutor-stream` 125 s |

- Conventions (RFC 9457 errors, cursor pagination, `Idempotency-Key`, `Accept-Language`) and the full route catalogue are in [`contracts/api.md`](contracts/api.md).
- Every module exposes `GET /v1/health` (public, origin authorizer and route throttle, no data). Route 53 no longer probes it (§3.4).

### 4.3 Event backbone (page 7, ADR-0009, ADR-0010, ADR-0033)

- There is **one classic custom bus per environment**, `qmath-{env}-domain-bus`, encrypted with a CMK. Its resource policy allows `PutEvents` only from in-account module roles, and each role carries the condition `events:source = qmath.<module>`.
- **Each consuming module has one rule**, which targets that module's `{module}-events-q` (SSE-KMS, long poll 20 s, `maxReceiveCount` 5, DLQ kept 14 days). The rule retry policy is 24 h / 185 attempts, with a rule-target DLQ `domain-bus-target-dlq`. Consumers use an ESM with batch 10, a 1 s window and `ReportBatchItemFailures`, and are idempotent on `detail.meta.eventId` (Powertools Idempotency, 7 days).
- **Archive:** `domain-archive`, 30 days (dev 7). **Schema registry:** `qmath.domain`, generated from `packages/contracts`. Discovery runs in dev only.
- **Transactional outbox** for `subscription.changed`, `exam.graded`, `content.published`, `user.deletion.requested`, `user.deleted` and `gdpr.erasure.completed`. The producer writes an `OUTBOX#` item in the same `TransactWriteItems`. A DynamoDB Stream filtered to `OUTBOX#` triggers `{module}-outbox-relay`, which calls `PutEvents`. Other events are published directly after commit; direct publishers retry once, then log and emit a metric.
- **Outbox hardening** (ADR-0033), built into `QmathEventProducer`/`QmathEventConsumer`:
  - relay ESM: `MaximumRetryAttempts` 5, `MaximumRecordAgeInSeconds` 3600, bisect on error, on-failure destination in **S3** (`{module}-outbox-failures/`, which receives the payload; alarm on any object);
  - the relay throws on any `FailedEntryCount` and emits `OutboxPublishFailed`;
  - the relay sets `publishedAt`; a sparse GSI `UNPUBLISHED` indexes the rest, and an hourly `outbox-sweeper` republishes items older than 15 min (`OUTBOX#` TTL 7 d);
  - alarms: `IteratorAge` > 15 min on every outbox mapping (paging), and `ApproximateAgeOfOldestMessage` per queue (autosubmit 2 min, events 15 min, AI grading 6 h).
  - Critical events survive a relay outage of up to 7 days.
- **Replays:** consumers skip side effects (email, push) when `replay-name` is set, because the idempotency window (7 d) is shorter than the archive (30 d) (ADR-0033).
- The envelope, the delivery semantics and the full catalogue (about 40 detail-types) are in [`contracts/events.md`](contracts/events.md). That catalogue is canonical. Event names in the working files that differ from it (`user.registered`, `account.deleted`, `privacy.*`, `exam.ai_grading.requested`, …) are **superseded**.
- **The default bus carries AWS service events only:** AppConfig deployments, SES feedback, Step Functions failures, GuardDuty and ACM. Security findings are forwarded to the security account.

### 4.4 Data layer (page 9, ADR-0011, ADR-0028, ADR-0039)

All tables share the same settings:
- DynamoDB on-demand with a table-level `MaxRead/WriteRequestUnits` cost guard (launch: 2,000/1,000).
- PITR 35 days (prod **and dev**, ADR-0030), deletion protection and `RemovalPolicy.RETAIN`.
- SSE with CMK `qmath-pii`, or `qmath-pseudo` for the pseudonym table.
- Tags `qmath:module` and `qmath:backup={A|B}` (backup tier, §12.2, ADR-0039).
- **Partition keys are tenant-prefixed and use the internal user ID** (`T#b2c#U#{qmathUserId}` …), so future tenants (C-01) need no key migration and a re-created Cognito pool does not orphan data (ADR-0026). The Cognito `sub` is stored only in the profile module's `IDMAP#sub#{sub}` items. **Every privacy store** (pseudonym table, analytics mapping, erasure ledger) is keyed on `qmathUserId`, and a CI contract test fails if any module except the profile `IDMAP#` code handles `sub` (ADR-0028).

| Table | Owner | Main items |
|---|---|---|
| `qmath-{env}-profile` | profile | `IDMAP#sub#{sub}` → `qmathUserId` (the only `sub` store and the only `qm:uid` source, ADR-0028), `PROFILE`, `CONSENT`, `CONSENTLOG#ts`, `SETTINGS`, claims read model (tier, tenant, roles, status), `DSR#` export and erasure trackers, `ERASED#{qmathUserId}` (secondary ledger copy, ADR-0029), `OUTBOX#`, `TOMBSTONE#` |
| `qmath-{env}-content` | content | Doc `HEAD`, immutable `V#{n}#{locale}`, `REVIEW#`, `PUBLISHLOG#`, `PUBLISHJOB#` (ADR-0032); per-student `PROGRESS#{courseId}#{lessonId}` |
| `qmath-{env}-exams` | exams | Question-bank projection `QB#`, templates `TPL#`, attempts `ATT#`, attempt items (incl. `PENDING_SYMBOLIC`, ADR-0032), AI jobs |
| `qmath-{env}-tutor` | tutor | Conversations and Q&A with `promptVersion` (TTL 180 d), quota and per-user spend counters `D#`/`M#`, tier pool items `POOL#{tier}` (global spend = Σ pools; no global item, ADR-0035), reservations `RES#`, tier projection, exam lock, circuit breakers, stream lease and rate items |
| `qmath-{env}-analytics` | analytics | Consent cache (from `user.consent.changed`), ingest config |
| `qmath-{env}-pseudonym` | analytics (restricted) | `U#{qmathUserId}` → `pseudoId` (UUIDv4) (ADR-0028). **No reverse index, no stream**, CMK `qmath-pseudo`. Only `analytics-ingest`, `analytics-transform` and `analytics-events` (erasure/export) may access it |
| `qmath-{env}-adaptive` | adaptive | `SKILL#` mastery, `EXAM#` summaries, `SUMMARY` (dashboard and recommendations), `REC#` |
| `qmath-{env}-planner` | planner | `TASK#`, `DL#`, `ICAL` (token hash; GSI by hash), `DAY#` activity, `STREAK` |
| `qmath-{env}-notifications` | notifications | Inbox `N#` (TTL 90 d), `PREFS`, suppression refs |
| `qmath-{env}-gamification` | gamification | `CITY`, `ACH#`, `LEDGER#{eventId}` (TTL 90 d) |
| `qmath-{env}-billing` | billing | `SUB`, `INV#`, `REF#`, Stripe event dedup (TTL 30 d), GSI Stripe customer → user |
| `qmath-{env}-admin` | admin | Audit index `AUDIT#` (pointer to the S3 object), `COSTSNAP#`, health cache, feature-flag history |

Aurora DSQL is the designated future relational store for institutional and teacher reporting, fed by events. It is **not** deployed at launch.

**S3 buckets and lifecycle** (prod; complete inventory per ADR-0039, lifecycle table per W2-44). Every bucket has a lifecycle rule, and every bucket appears in the KMS key map (§11.1) and the retention schedule (§11.5). Backup tiers are defined in §12.2.

| Bucket | Contents | Versioning | Lifecycle | Encryption | Backup tier |
|---|---|---|---|---|---|
| `student-spa`, `admin-spa` | SPA builds | On | Noncurrent expire 30 d | SSE-S3 | Rebuildable |
| `web-releases` | Immutable SPA tarballs per SHA, for rollback (RB-07) | On | Expire 90 d | SSE-S3 | Rebuildable |
| `content-assets` | CMS working store (drafts, uploads); never an origin | On | Noncurrent expire 180 d; abort MPU 1 d | `qmath-pii` | A |
| `content-published` | CloudFront origin: bundles, catalogue/outline/plans bundles, media, tutor and grading packs, `client.json`, `health.json` | On | Noncurrent expire 90 d; superseded bundles expired by the publisher | SSE-S3 | Rebuildable (re-run the publisher) |
| `exam-artifacts` | Answer blobs and AI feedback, `{userId}/…` | On | Noncurrent expire 30 d; current deleted on erasure | `qmath-pii` | A |
| `gdpr-exports` | Export staging and zips | Off | `staging/` 1 d, exports 7 d | `qmath-pii` | None |
| `backups` | Daily Cognito export (RB-11 cross-check), monthly content-table export | On | Cognito export 35 d | `qmath-pii` | A |
| `analytics-lake` | `raw/`, `curated/` (Iceberg), `aggregate/` | **Off** | `raw/` 30 d; `curated/` 24 months; `aggregate/` none | `qmath-analytics` | None (rebuildable/transient) |
| `athena-results` | Query results | Off | Expire 7 d | `qmath-analytics` | None |
| `edge-logs` | CloudFront standard logs (student distribution) | Off | Expire 90 d | SSE-S3 | None |
| `canary` | Synthetics artefacts | Off | Expire 14 d | SSE-S3 | None |
| Security account: admin audit | Admin audit (`dt=…/`) and `erasure-ledger/` | On (Object Lock) | Audit 2 years COMPLIANCE; ledger objects ~100 d per-object retention (ADR-0029) | `qmath-audit` | Object Lock |
| Security account: CloudTrail | Org trail | On (Object Lock) | 400 d | `qmath-audit` | Object Lock |

The WAF log group (CloudWatch Logs, us-east-1, 30 d) is also part of the inventory (ADR-0039). The outbox on-failure destinations (`{module}-outbox-failures/`, ADR-0033) are alarmed on any write and emptied after investigation.

### 4.5 Configuration (ADR-0030)

AppConfig bills every configuration *received*, and every new Lambda execution environment receives its profiles, so AppConfig is used only where it is needed (ADR-0030):
- **`feature-flags`** (AppConfig application `qmath`, environment `{env}`): Feature Flags type, deployed `Linear10PercentEvery1Minute` with a **deploy-specific error monitor**, never the paging composite. Only functions that need runtime flags load it.
- **`ai-limits`** (AppConfig, environment **`prod-emergency`, unmonitored**, so an emergency override cannot be rolled back): tier quotas, pool caps (global cap = Σ pool caps, enforced by the schema, ADR-0035), degradation thresholds, per-user spend soft caps, cache-point toggles, the price table (including Guardrail text units), model IDs per route, the fallback chain, and the grading ESM concurrency knob. Loaded **only** by tutor and grading functions.
- **Server-side maintenance mode**: SSM standard parameter `/qmath/{env}/maintenance/{module}` holding `{enabled, until, message_en, message_sv}`, read through the Parameters and Secrets extension with a 30 s cache. It has no rollback and no per-receipt charge. RB-02 sets it.
- Lambdas read AppConfig through the AppConfig extension (45 s poll). If AppConfig or SSM is unreachable, a function uses the last cached value, or defaults bundled in code.
- **UI source:** on a flag deployment or a maintenance change, `admin-client-config` republishes a sanitised `/config/client.json` to S3 (CloudFront TTL 60 s). The SPAs poll it every 60 s, so a disabled module degrades in the UI even when its API is down.
- The usage type `EUN1-AppConfig-Deployments` is measured in dev for one week before the budget is committed (§17).

---

## 5. Modules

Every module follows the same pattern: `{Module}-Data` and `{Module}-Svc` CDK stacks, one HTTP API, one router Lambda `{module}-api` (512 MB, 10 s), worker Lambdas, `{module}-events` consumer, `{module}-admin-port` (IAM-invoked by `admin-bff` only), and a `PrivacyParticipant` construct that provides the export and erasure handlers.

### 5.1 Profile / auth (page 4)

**Responsibilities**
- Student identity: a Cognito **Essentials** pool `qmath-{env}-students` with managed login v2 at `auth.qmath.<tld>`.
- Sign-in methods: email and password (verified email, minimum length 12), Google, Apple, and Microsoft (OIDC, `consumers` tenant). The UI promotes passkeys. The Essentials tier has no leaked-password detection, so credential stuffing is handled by the Cognito WAF below (ADR-0038).
- Optional TOTP or passkey MFA, and password reset.
- Profile, locale, timezone and theme; the consent ledger.
- The internal user ID (`IDMAP#sub#{sub} → qmathUserId`) and the claims read model that feed the pre-token trigger (ADR-0028).
- GDPR export and erasure orchestration, with the tracker and the erasure ledger (ADR-0029).

**APIs**
- `/api/profile/v1`: `GET/PATCH /me`, `GET/PUT /me/consent`, `POST /me/exports`, `GET /me/exports/{id}`, `DELETE /me` (requires `auth_time` ≤ 5 min), `GET /me/erasure/{id}`, `GET /health`.
- `/api/auth/*` (same origin): `auth-token-handler` performs the PKCE code exchange, refresh and logout with Cognito (ADR-0038).
- Sign-up, sign-in, MFA and password reset go directly to Cognito managed login.

**Lambdas**
- `profile-api`: reserved concurrency 50.
- `auth-token-handler`: small Lambda behind `/api/auth/*`; holds no state (ADR-0038).
- `profile-events`: consumes `subscription.changed`, `gdpr.*` and `user.suspended`.
- `profile-gdpr-orchestrator`: SQS consumer, plus the hourly tracker check and the erasure-grace Scheduler target. It writes the erasure ledger record (ADR-0029).
- `profile-outbox-relay`, `profile-outbox-sweeper` (ADR-0033).
- Cognito triggers (arm64):
  - `pre-signup` (128 MB): explicit linking only when the IdP email is verified (Google, Apple); matches a verified email to an existing `qmathUserId` for native and federated sign-ups (needed by RB-11, ADR-0039); blocks disposable domains.
  - `post-confirmation` (128 MB): an **optimisation only**. It runs the same idempotent conditional create of `IDMAP#` + `PROFILE` as the pre-token trigger, then `user.created` through the outbox. It also fires on `ConfirmForgotPassword`, so it must never mint a second ID (ADR-0028).
  - `pre-token-generation` V2 (**512 MB**, DynamoDB client created at init with keep-alive, **1,000 ms budget with 1 retry**, no tight reserved cap) (ADR-0028):
    - `qm:uid` comes **only** from `GetItem IDMAP#sub#{sub}`. If the item is missing (for example a federated first sign-in), the trigger creates `IDMAP#` and `PROFILE` with an idempotent conditional `TransactWriteItems` (ULID).
    - On any read or write **error it throws**: sign-in fails, and no token without `qm:uid` is ever issued.
    - It adds `qm:tier` (UI hint), `qm:tenant=b2c`, `qm:roles` and scopes from the claims model. Only `qm:tier` and `qm:roles` fall back to `free`/`student`, with the `ClaimsFallback` metric (alarm > 1 % of sign-ins).
- `custom:qmid` is a **mutable, non-authoritative copy** used only by the RB-11 export. It is excluded from `WriteAttributes` on every app client (cfn-guard requires an explicit list without `custom:*`) and written only with `AdminUpdateUserAttributes` (ADR-0028).
- `@qmath/authz` rejects any token without `qm:uid` and never derives a user ID from `sub` (ADR-0028).
- Daily `profile-cognito-export`: user attributes without hashes, written to the `backups` bucket and kept 35 days. It is a cross-check for RB-11; the import source is the profile table (ADR-0039). Freshness metric `CognitoExportAgeHours` alarms above 30 (ADR-0033).

**Edge protection of the pool** (ADR-0038): a regional WAF web ACL on the student user pool (about USD 8.50/month) with a rate-based rule on the sign-in/token endpoints (100 per 5 min per IP) and the AWS managed IP reputation list, plus an alarm on the sign-in failure ratio.

**Tokens and storage** (ADR-0038)
- Access and ID tokens last 15 min. Refresh tokens last 30 days, with rotation and revocation.
- `PreventUserExistenceErrors` is on.
- The SPA holds only the access and ID tokens, **in memory**. The refresh token lives in a `__Host-qm_rt` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/api/auth`) set by `auth-token-handler`, so JavaScript cannot read it. Logout revokes it. CSP and Trusted Types remain the main XSS defences.

**Data:** `qmath-{env}-profile` (§4.4), and the Cognito pool (deletion protection on).

**Events.** Out: `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`/`user.reinstated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.erasure.finalized` (carries `userId` for observability only, ADR-0029), `user.export.requested`, `user.export.ready`. In: `subscription.changed` (tier in the claims model), `gdpr.erasure.completed`, `gdpr.export.part.ready`.

**Failure behaviour**
- If the pre-token trigger cannot read or create the `IDMAP#` item, it throws and **sign-in fails closed** (ADR-0028). If only the claims lookup degrades, tier and roles fall back to free/student; premium is enforced server-side by each module's own entitlement copy.
- If the profile table is unavailable, profile routes return `503` and new sign-ins and token refreshes fail (accepted: no student feature works without it, ADR-0028). Other modules continue with existing tokens and their cached entitlements.
- In a Cognito regional outage, no new sign-ins are possible, and existing access tokens stay valid for ≤ 15 min. This is accepted under the 99.5 % target.

**SRS:** FR-AUTH-01..04, PRV-01, PRV-05, C-01, C-04, C-09.

### 5.2 Content / CMS (page 5)

**Responsibilities**
- A bilingual, versioned CMS covering courses, lessons, visualisations, exercises, exam questions and exam templates. Each locale is versioned independently and moves through draft → review → approved → published. The reviewer must not be the author.
- Rendering of published content to **immutable JSON bundles** on S3 behind CloudFront.
- Tutor context packs and grading packs.
- Lesson progress.
- Signed cookies for premium content.

**Delivery layout** (ADR-0012, ADR-0034):
```
/content/v1/{locale}/catalog.json                                (s-maxage 300, invalidated on publish)
/content/v1/{locale}/courses/{courseId}/outline.json             (short TTL, invalidated on publish; ADR-0034)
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
- `/api/content/v1`: `GET /courses`, `GET /courses/{id}` (public API fallbacks with `CachingDisabled`; clients read the static `catalog.json` and `outline.json` bundles, ADR-0034), `GET /courses/{id}/lessons/{id}` (API fallback), `GET /lessons/{id}/exercises`, `GET /access` (signed cookies scoped to the tier), `PUT /progress/lessons/{id}`, `GET /progress`, `GET /progress/courses/{id}`.
- CMS operations go through `admin-bff` → `content-admin-port`. **Publish is asynchronous** (ADR-0032): the port writes `PUBLISHJOB#`, sends to `content-publish-q` and returns `202 {jobId}`; the admin UI polls the job status.

**Lambdas**
- `content-api`: reserved 100.
- `content-admin-port`: CMS commands, presigned uploads (5 min, content type and size restricted) to `content-assets/drafts/`. Port timeout ≤ 18 s (ADR-0032).
- `content-publisher`: 1 GB, 120 s, reserved 2, fed by `content-publish-q` (ESM max concurrency 1, DLQ with alarm) (ADR-0032). It builds the bundles, the catalogue and per-course `outline.json` bundles (ADR-0034) and the packs, writes `catalog.json` last, invalidates `/content/v1/*/catalog.json` and the changed outlines, and validates that each tutor pack is ≤ 3,000 tokens.
- `content-events`, `content-outbox-relay`, `content-outbox-sweeper` (ADR-0033).

**Data:** `qmath-{env}-content` table, buckets `content-assets` and `content-published`, CloudFront key group `qmath-content-signer` (private key in Secrets Manager).

**Events.** Out: `content.published` (outbox), `content.unpublished`, `lesson.completed`. In: `subscription.changed` (entitlement copy for `/access`), `user.deleted`, `user.export.requested`.

**Failure behaviour**
- Lessons are served by CloudFront and S3, so they render with every API down.
- Signed cookies last 24 h, so premium lessons survive a content API outage.
- Progress writes are queued in `localStorage` and retried.
- If the publisher fails, the old catalog stays valid (catalog swap is atomic), the job shows as failed, and the `content-publish-q` DLQ alarms.
- A bad publish is fixed by re-publishing the prior version.

**SRS:** FR-ADM-07, FR-LRN-01, FR-LRN-02, C-04, C-02, NFR-02.

### 5.3 Exams (page 5)

**Responsibilities**
- Practice exercises and timed simulated exams.
- Randomised question selection and numeric parameters, drawn with a seeded PRNG whose seed is stored in the attempt.
- Auto-grading:
  - MC, true/false and numeric (tolerance plus unit normalisation) are graded in process.
  - Symbolic answers go to the Python SymPy grader: synchronously for single exercise checks, **asynchronously through `exams-symbolic-q` for exams** (ADR-0032).
  - Step-by-step and free-text answers go to AI grading through events.
- Auto-submit.
- Results for the profile.

**Timed exam flow** (ADR-0017; grading part superseded by ADR-0032):
1. `POST /v1/exams` creates the attempt `{status: ACTIVE, deadline}`.
2. It creates the EventBridge Scheduler schedule `exam-autosubmit/exam-{attemptId}` at `deadline + 15 s` (target `exams-autosubmit-q`, `ActionAfterCompletion=DELETE`).
3. It emits `exam.started`.
4. A manual submit and the timeout both run the same conditional update `ACTIVE → SUBMITTED`, which makes the second one a no-op.
5. Answer saves after the grace period return `409 EXAM_CLOSED`.
6. A `GET` on an expired attempt lazily submits it.
7. MC, true/false and numeric items are scored in process. Symbolic items are marked `PENDING_SYMBOLIC` and sent to `exams-symbolic-q`. The response is `gradingStatus: PARTIAL`, and `exam.graded{final:false}` is emitted (ADR-0032).
8. AI items emit `ai.grading.requested`. Answers go to S3 `exam-artifacts`, and the event carries only keys.
9. The symbolic grader writes item scores from the queue. When all symbolic and AI items are done, `exams-events` finalises the attempt and emits `exam.graded{final:true}` through the outbox (ADR-0032).

**Single-exercise checks** stay synchronous within a strict budget: grader 4 s < Lambda client `requestTimeout` 5 s (`maxAttempts` 1) < `exams-api` 10 s < integration 12 s. A timeout or throttle returns **`GRADING_DEFERRED`** and enqueues the item to `exams-symbolic-q`. `UNDETERMINED` is used only for genuine parse failures (ADR-0032).

**AI grades and human review** (ADR-0036)
- **Calibration gate:** AI grades are labelled **provisional** and excluded from pass/fail and from profile mastery until each course and locale has ≥ 200 human-labelled items with ≥ 90 % of AI scores within ±10 % of the human score. Calibration error is reported per locale.
- **Review queue:** `NEEDS_REVIEW`, student review requests (the Art. 22 route) and `UNDETERMINED` items. A guardrail intervention on an exam answer sends it to `NEEDS_REVIEW`, never 0 points. There is no "self-review" state.
- **Reviewer role:** a named grader pool (`admin-support` + `grader` groups) with an SLA of 5 working days and an alarm on review-queue age. The PO staffs it before launch.

**APIs**
- `/api/exams/v1`: exercises (`POST/GET /exercises/{id}/attempts`, `GET /exercise-attempts/{id}`), `GET /exam-templates`, exams (`POST/GET /exams`, `GET /exams/{id}`, `PUT /exams/{id}/answers/{q}`, `POST /exams/{id}/submit`, `GET /exams/{id}/result`, `GET /exams/{id}/review`, `POST /exams/{id}/review-requests`).

**Lambdas**
- `exams-api`: reserved 100.
- `exams-grader-symbolic`: Python 3.13 zip, 1,769 MB, **4 s** on the synchronous exercise path, reserved 50 (headroom for exercise checks above the queue's 20). It uses a whitelisted tokenizer and never calls `sympify`/`eval` on raw input, caps input at 2 KB, and has a 2 s per-expression budget. A parse failure returns `UNDETERMINED`, which goes to review. SnapStart is enabled only if the measured dev INIT exceeds 1.5 s (ADR-0032).
- `exams-symbolic-q` → grader: SQS batch size 1–2, ESM `MaximumConcurrency` 20, visibility 6 × the grader timeout, DLQ with alarm (ADR-0032).
- `exams-autosubmit`: ESM max concurrency 10. It no longer calls the grader synchronously (ADR-0032).
- `exams-events`: consumes `ai.grading.completed`, `content.published`/`content.unpublished` (question-bank projection), `subscription.changed`, `user.deleted`, `user.export.requested`.
- `exams-outbox-relay`, `exams-outbox-sweeper` (ADR-0033).

**Data:** `qmath-{env}-exams` (own question-bank projection; answer keys never go to public paths) and the `exam-artifacts` bucket.

**Events.** Out: `exercise.attempted`, `exam.started`, `exam.submitted`, `ai.grading.requested`, `exam.graded` (outbox). In: as listed above.

**Failure behaviour**
- Exams never read the content table or call the tutor synchronously.
- A tutor or Bedrock outage leaves AI items in `GRADING_AI` or `PENDING_AI`, while auto-graded scores return immediately.
- At an exam deadline, a grader throttle only delays symbolic items in `exams-symbolic-q` (`PARTIAL` for seconds to minutes); it never turns them into `UNDETERMINED` (ADR-0032).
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

**Request pipeline in `tutor-stream`** (`nodejs24.x`, 512 MB, **125 s** (above the 120 s integration and the 60 s generation limit, ADR-0032), reserved 30). Order per ADR-0035: pre-flight → guardrail → reserve → route → assemble.
1. Verify the origin header.
2. **Pre-flight** `BatchGetItem` for the exam lock, tier projection, the user's counters, the pool items and the circuit breaker. An active exam returns `423 IN_EXAM`. Kill switch `tutor.enabled=false` returns `503 TUTOR_UNAVAILABLE`. The guardrail call and the lesson-pack fetch run **in parallel** with the pre-flight; lesson packs are cached in memory by `{lessonId, version, locale}`.
3. **`ApplyGuardrail` (INPUT)** on the student text, or on the concatenated recent student turns when the conversation has more than 2 turns. It uses content filters, prompt attack HIGH, and PII anonymisation (email, phone, IBAN, and a **Luhn-checked personnummer validator**; nothing inside `$…$` maths spans is anonymised) (ADR-0035).
4. **Reserve** with one `TransactWriteItems` of 4 items: user daily and monthly counters and the user's **tier pool** item. There is **no global item**: global spend = Σ pool items (ADR-0035). Router-classifier and guardrail spend is reserved against the user's pool. On `TransactionCanceledException` the code parses `CancellationReasons`:
   - `ConditionalCheckFailed` → `429 QUOTA_EXCEEDED` or a degraded route;
   - `TransactionConflict` → up to 3 retries with jittered backoff, then **`503 TUTOR_BUSY`** (never 429), with the EMF metric `TransactionConflict`.
   - Pool items are sharded ×4 (`POOL#{tier}#k`) only when conflicts exceed 0.5 % of reservations or at about 3k students.
5. **Route** on the anonymised text:
   - Heuristic: R1 simple (Haiku 5.5, thinking off, maxTokens 800), R2 complex (Haiku 5.5, adaptive thinking, effort medium, maxTokens 3,000), R3 deep (Sonnet 5.5, effort medium, maxTokens 3,000).
   - The ambiguous band [0.35, 0.65] goes to a Nova Micro classifier (600 ms budget).
   - Off-topic questions get a canned reply with no model call.
6. **Assemble** the context: static system prompt with a `cachePoint` (**5 min TTL** until the measured 1 h hit rate exceeds 60 %), the lesson pack with a 5 min `cachePoint`, then the dynamic tail (≤ 6 turns, profile hint, question in `<student_question>`). Every `cachePoint` has its own AppConfig toggle per route; the lesson-pack checkpoint switches off automatically when its 7-day `CacheHitRatio` is below 25 % (ADR-0035).
7. Call `ConverseStream` through the route's application inference profile. Timeouts: first token 10 s, total 60 s.
8. **Settle** the actual cost from `usage` × the AppConfig price table. Write the scrubbed Q&A with **`promptVersion`** (TTL 180 d). Emit EMF metrics and `tutor.question.answered` (no text, with `promptVersion`) (ADR-0036).

Output is not screened inline, so the tutor `done` event has no `finishReason: guardrail` (ADR-0036). Output quality and safety are covered by evaluation (below).

**AI grading:** `ai.grading.requested` → `tutor-ai-grading-q` → `tutor-ai-grader` (512 MB, 180 s, ESM max concurrency 5, adjustable through the `ai-limits` knob, ADR-0035).
- It reserves quota (one AI-graded answer) and runs `ApplyGuardrail` in **DETECT (log-only) mode**, keeping the original answer (ADR-0035). A guardrail intervention sends the item to `NEEDS_REVIEW` (ADR-0036).
- It calls Haiku 5.5 (effort high) with JSON Schema structured output. The grader prompt treats the answer as delimited data and returns a bounded JSON-schema score (ADR-0036). It escalates to Sonnet 5.5 when confidence is < 0.75, a flag is set, or the score is near the pass threshold.
- The result is `NEEDS_REVIEW` when Sonnet confidence is < 0.6 or the two models disagree by > 25 %.
- Grades are **provisional** until the calibration gate passes (§5.3, ADR-0036).
- It emits `ai.grading.completed` (with `promptVersion`).
- While the breaker is open or Bedrock throttles, messages wait in SQS with visibility backoff. After the cap cut-off they are parked as `PENDING_AI`, and `tutor-jobs` re-drives them daily or on `ai.cap.changed`.
- Target: AI grading P95 < 2 h at exam deadlines (ADR-0035).

**Quotas and cap** (ADR-0015, amended by ADR-0030 and ADR-0035):

| | Free | Paid |
|---|---|---|
| Questions per day / month | 10 / 100 | 60 / 1,000 |
| Deep (R3) per day / month | 1 / 10 | 15 / **50** at launch (raised with evidence, ADR-0035) |
| AI-graded answers per month | 10 | 200 |
| Per-user monthly spend soft cap (then Haiku-only) | USD 0.30 | USD 1.50 |
| Spend pool | USD 40 | rest of the cap |

- **Dynamic cap** (ADR-0030), recalculated monthly by `admin-cost-snapshot` and published to `ai-limits`; USD 120 remains an upper bound:
  `cap = min(40 + 0.55 × paid subscribers, 300 − 15 (dev AI) − 1.1 × trailing-30-day non-AI actual)`.
  The pool caps always sum to the global cap (schema-enforced, ADR-0035). The PO sees the result in the monthly cost review.
- **Global ladder** on total spend (Σ pools):
  - 70 %: alarm.
  - 85 %: R3 off for free users.
  - 95 %: free tutor paused, paid users Haiku-only.
  - 100 %: hard cut-off, grading parked as `PENDING_AI`.
- **Per-pool ladder** (ADR-0035): at 85 % of a pool, R3 for that tier moves to Haiku at high effort; at 100 % of a pool, that tier gets Haiku-R1 only, not 429.
- Backstop: a Bedrock **and AWS Marketplace** budget at 1.1 × the current cap, whose Budgets action (manual approval in prod) attaches `qmath-deny-bedrock` to the AI roles (ADR-0030).

**Fallbacks** (all EU): R1/R2 → Nova 2 Lite (about 5× cost per answer; priced in the reservation and fallback minutes are charted, ADR-0035). R3 → Haiku 5.5 at effort high. Router → heuristic only.
**Circuit breaker:** per profile, opens after 5 failures in 60 s, half-open probe after 30 s.

**Evaluation and prompt versioning** (ADR-0036)
- **Golden set** per course: 300–500 tutor prompts stratified by en/sv and R1/R2/R3, with reference answers and rubrics, plus a grading set and a prompt-injection set. It runs in CI on any change to `ai-core` prompts, AppConfig model IDs or effort settings; a regression blocks the merge. It is also the gate for model migrations (ADR-0014 quarterly review).
- **Production sampling:** a weekly asynchronous ~1 % sample is scored for maths correctness by an LLM judge and screened with `ApplyGuardrail` OUTPUT.
- The DPIA records the lawful basis for quality review of scrubbed Q&A text; admin access is audited (ADR-0018).

**APIs** (`/api/tutor/v1`): `POST/GET /conversations`, `GET/DELETE /conversations/{id}`, `POST /conversations/{id}/messages` (stream), `POST /messages/{id}/feedback`, `GET /quota`.

**Lambdas:** `tutor-api` (reserved 20), `tutor-stream`, `tutor-ai-grader`, `tutor-events` (projections: tier, exam lock with TTL `endsAt` + 15 min, erasure), `tutor-jobs` (spend snapshot every hour summing the pool items, DLQ re-drive, reservation-leak sweep).

**Data:** the `qmath-{env}-tutor` table. Read-only access to `content-published/tutor-context/*` and `grading-pack/*`. **Bedrock model invocation logging is OFF in prod** and on in dev only (7 d).

**Events.** Out: `tutor.question.answered`, `tutor.feedback.given`, `ai.grading.completed`, `ai.quota.exceeded`, `ai.spend.threshold.crossed`, `ai.circuit.changed`, `ai.cap.changed`. In: `ai.grading.requested`, `exam.started`, `exam.submitted`, `subscription.changed`, `content.published`, `user.suspended`, `user.deleted`, `user.export.requested`.

**Failure behaviour**
- AI accounting fails **closed**: if the tutor table is unavailable, the tutor returns `503`.
- If the Guardrail is unavailable: exam answers become `PENDING_AI`, and tutor questions use the local scrub (an AppConfig toggle; the `GuardrailBypass` metric alarms). A bypass window is limited to **24 h**, after which the tutor fails closed; a bypass-duration metric is emitted (ADR-0036).
- A reservation conflict that persists after 3 retries returns `503 TUTOR_BUSY`, not a quota error (ADR-0035).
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
4. It maps `qmathUserId → pseudoId` from the pseudonym table (key `U#{qmathUserId}`), creating the mapping on first use. The `qmathUserId` comes from the `qm:uid` claim; analytics never sees `sub` (ADR-0028).
5. It strips direct identifiers, packs ≤ 5 KB records and calls Firehose `PutRecordBatch`.
6. Domain learning events enter through the bus rule `analytics-domain-to-firehose` (Firehose target). The `analytics-transform` Lambda swaps `userId → pseudoId` and drops events from users without analytics consent.

**Storage**
- Firehose `qmath-{env}-events` converts to Parquet (Glue schema) and writes `raw/events/dt=YYYY-MM-DD/` with buffers of 128 MB / 900 s. Partitions use **partition projection**, so no crawlers run.
- `raw/`: 30 d.
- `curated/`: Iceberg tables `daily_activity`, `ux_funnel` and `tutor_topics`, kept 24 months, with row-level DELETE for erasure.
- `aggregate/`: anonymous, k ≥ 10, kept indefinitely.
- The nightly `analytics-daily-aggregate` (Scheduler 02:15 Europe/Stockholm → Step Functions → Athena `etl` workgroup) runs with a weekly `OPTIMIZE`/`VACUUM`.
- Athena workgroups: `product-analytics` (10 GB cutoff; analysts through the Identity Center `QmathAnalyst` set; `curated/` and `aggregate/` only; KMS `qmath-analytics` only), `etl`, `privacy`, `ops`.

**APIs:** `POST /api/analytics/v1/events` (student), `POST /api/analytics/v1/anonymous-events` (public, essential technical events only, WAF 60/5 min, origin authorizer and 20 rps route throttle, ADR-0031). The anonymous route also carries the SPA client beacon: errors and Web Vitals (LCP, INP, CLS), no PII (ADR-0040).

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

**APIs** (`/api/notifications/v1`): `GET /inbox`, `GET /inbox/unread-count` (fetched on navigation and visibility change, plus every 5 min while visible, ADR-0040), `POST /inbox/{id}/read`, `POST /inbox/read-all`, `GET/PUT /preferences`, `POST /unsubscribe` (public, signed token).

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

- **Plans:** billing publishes `/config/plans.{locale}.json` to S3 whenever a price changes; the SPA reads that static bundle (ADR-0034).

**APIs** (`/api/billing/v1`): `GET /plans` (public API fallback, `CachingDisabled`, ADR-0034), `GET /subscription`, `POST /checkout-session`, `POST /portal-session`, `POST /webhooks/stripe`.

**Lambdas:** `billing-api` (reserved 20), `billing-stripe-webhook` (reserved 20), `billing-stripe-processor` (reserved 5), `billing-events`, `billing-jobs`, `billing-outbox-relay`, `billing-outbox-sweeper` (ADR-0033), `billing-admin-port` (refunds, cancel, complimentary tier).

**Data:** `qmath-{env}-billing`. Invoice references are kept 7 years in minimised form, with the userId replaced by `customerRef` after erasure (Bokföringslagen).

**Events.** In: `user.suspended`, `user.deletion.requested` (cancel immediately), `user.deleted` (delete the Stripe customer, minimise records), `user.export.requested`. Out: `subscription.changed` (outbox), `payment.failed`, `refund.issued`.

**Failure behaviour**
- Stripe calls use a **3 s timeout × 2 attempts** inside the 10 s `billing-api`, behind the `CB#stripe` breaker, which counts timeouts (ADR-0032). When Stripe is down the API returns `503 BILLING_UNAVAILABLE`, and existing entitlements keep working because they are read from DynamoDB.
- Stripe retries webhooks for 3 days, and reconciliation catches anything missed.

**SRS:** C-02, PRV-06, FR-ADM-03 (refunds and subscriptions).

### 5.11 Admin (page 4)

**Responsibilities**
- The separate admin SPA and plane: account search, view, suspend and reinstate; subscriptions and refunds; GDPR export and erasure on a user's behalf; the CMS UI; feature flags and maintenance mode; system health and cost views; the AI cap; DLQ re-drive and event replay; the audit log.

**Identity**
- Cognito **Plus** pool `qmath-{env}-admins`: invite-only, **MFA required** (passkey with user verification, or TOTP; no SMS), threat protection enforced, auth events logged (1 year).
- Tokens: access 15 min, refresh 8 h.
- Groups: `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor`, `grader` (AI-grading review, combined with `admin-support`, ADR-0036).
- **Step-up:** `auth_time` ≤ 10 min is required for refunds, exports, erasure, suspend and flag or maintenance changes.
- Erasure on behalf of a student needs a second admin's approval (two-person rule).
- **Identity lifecycle** (ADR-0037): admin-pool user and group changes are allowed only to the `QmathAdministrator` permission set. `AdminCreateUser`, `AdminAddUserToGroup` and `AdminSetUserMFAPreference` in the admin pool raise an alarm. Access is reviewed quarterly, and the review is recorded in the audit bucket.
- The admin SPA keeps tokens in `sessionStorage` (8 h sessions, phishing-resistant MFA); it is a candidate for the student token handler later (ADR-0038).

**Request path:** `admin-bff` (1 GB, **28 s**, reserved 10) behind the 30 s admin integration and CloudFront origin timeout (ADR-0032):
1. Check the origin header and the route → group matrix (`admin-permissions.ts`).
2. Write the **intent** audit record **synchronously** (`PutObject` to the security-account Object Lock bucket, fail closed; ADR-0018).
3. Invoke the target `{module}-admin-port` over IAM (client `requestTimeout` 18 s, 1 attempt; ports ≤ 18 s), or call AppConfig, SSM, CloudWatch or Cost Explorer.
4. Write the **outcome** record.
5. Put the `AUDIT#` index item in the admin table.

**Long operations** (publish, replay, re-drive, export) return `202 {jobId}`; a completion handler writes the audit `outcome`. A **sweeper every 5 min** writes `outcome: UNKNOWN` for any intent without an outcome after 5 min, and alarms (ADR-0032).

**APIs:** see [`contracts/api.md`](contracts/api.md) §4.11 (`/api/admin/v1/...`).

**Lambdas:** `admin-bff`, `admin-client-config`, `admin-cost-snapshot` (daily Cost Explorer, about 5 calls; monthly AI cap recompute, ADR-0030), `admin-monitoring` (`GetMetricData`/`DescribeAlarms` cached 5 min; also the monthly availability SLI, ADR-0040), the audit-outcome sweeper (ADR-0032).

**Data:** `qmath-{env}-admin` and the `admin-spa` bucket. The audit bucket is in the security account.

**Events.** Out: `config.deployed`. In: `ai.spend.threshold.crossed`, `ai.circuit.changed`, `user.erasure.finalized`.

**Failure behaviour:** if the audit write fails, the admin action is refused with `503 AUDIT_UNAVAILABLE`. If a call times out after its intent was written, the sweeper records `outcome: UNKNOWN` (ADR-0032). The student plane is completely independent of the admin plane.

**SRS:** FR-ADM-01..07, NFR-07, NFR-10, FR-AI-04 (cap management).

---

## 6. Key cross-module sequences

1. **Learning loop:** lesson completed (`lesson.completed`) → adaptive mastery update, planner habit day, gamification points, analytics. Exercise answered → `exercise.attempted` → same fan-out.
2. **Exam with AI:** see §5.3 and the diagram on page 5. AI grading is quota-counted (FR-EXM-04) and asynchronous. Symbolic items are graded asynchronously too (ADR-0032). The exam result page shows `gradingStatus: PARTIAL | GRADING_AI | COMPLETE`, and AI grades are marked provisional until calibration passes (ADR-0036).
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
| `ai-spend-snapshot` | hourly | `tutor-jobs` (spend gauge = Σ pool items, threshold events) |
| `gdpr-tracker-check` | hourly | `profile-gdpr-orchestrator` (alarm on trackers > 72 h) |
| `cognito-export` | 01:30 | `profile-jobs` |
| `outbox-sweeper` | hourly | `{module}-outbox-sweeper` for each outbox module: republish `UNPUBLISHED` items older than 15 min (ADR-0033) |
| `admin-audit-outcome-sweep` | every 5 min | admin audit-outcome sweeper: `outcome: UNKNOWN` after 5 min, alarm (ADR-0032) |
| `ai-cap-recompute` | monthly | `admin-cost-snapshot`: recompute the dynamic AI cap and publish to `ai-limits` (ADR-0030) |
| `ai-eval-sample` | weekly | Score a ~1 % answer sample with the LLM judge and `ApplyGuardrail` OUTPUT (ADR-0036) |
| `dev-quiet-hours` (dev only) | 19:00 off / 07:00 on, Mon–Fri; off at weekends | Scheduler pair that disables and re-enables the dev SQS event-source mappings (ADR-0030) |

- Every cron Lambda has an on-failure destination (SQS + depth alarm) (ADR-0033).
- Freshness metrics: `CognitoExportAgeHours` > 30 and `LastBackupAgeHours` per table alarm (ADR-0033).

Monthly counters use the key `yyyy-mm`, so no reset job is needed.

---

## 8. Concurrency and quotas (ADR-0035)

- About 50 functions. Reserved concurrency totals about 450: content 100, exams 100, exams grader 50, profile 50, tutor-stream 30 (a cap), analytics-ingest 30, tutor-api 20, billing 45, admin 10, others small. The pre-token trigger has no tight reserved cap, because that would throttle sign-ins (ADR-0028).
- A CDK Aspect enforces, per function, Σ ESM `MaximumConcurrency` ≤ that function's reserved concurrency (for example the grader: `exams-symbolic-q` 20 ≤ 50, leaving headroom for exercise checks, ADR-0032).
- **Pre-deployment step:** request a Lambda concurrency quota of ≥ 1,000 in dev and prod, and the Bedrock TPM/RPM increases sized below. Granted quotas are an ORR item (ADR-0040).
- Alarm when `ConcurrentExecutions` exceeds 80 %.

**Quota register** (ADR-0035). Each quota has an owner and an alarm at 70 % of the value (80 % for Lambda concurrency, above):

| Service | Quota | Value (eu-north-1) | Owner |
|---|---|---|---|
| Lambda | Concurrent executions | ≥ 1,000 (requested) | Platform owner |
| Bedrock | TPM and RPM per `eu.` profile (Haiku 5.5, Sonnet 5.5, Nova Micro, Nova 2 Lite) | Sized by the method below; filed before launch | Tutor owner |
| EventBridge Scheduler | Schedules per account | **10M** (about 120k used at 10k students) | Exams/planner owner |
| EventBridge Scheduler | `CreateSchedule` rate | **250 TPS** (exam starts, reminders) | Exams/planner owner |
| API Gateway | Account-level throttle (shared by all stages) | Default 10,000 rps | Platform owner |
| SES | Sending quota and rate | Production access requested before launch | Notifications owner |
| Cognito | Per-operation request-rate quotas | Default | Profile owner |

Values not listed here use the service default and are checked against the k6 spike test (ADR-0040).

**Bedrock sizing method** (ADR-0035): TPM per `eu.` profile = peak RPM per route × (uncached input tokens + `maxTokens`) × the output-token burndown rate of the model. The burndown rates for Haiku 5.5 and Sonnet 5.5 are confirmed with Service Quotas or AWS Support before the increases are filed (§17).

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
- **Tokens:** the student SPA keeps access and ID tokens in memory only; refresh goes through same-origin `/api/auth/*` with the HttpOnly cookie (§5.1, ADR-0038).
- **Client telemetry** (ADR-0040): a beacon sends errors and Web Vitals (LCP, INP, CLS) as essential technical events through `anonymous-events`, with no PII. `release` is recorded in logs, not as a metric dimension. It drives the automatic SPA rollback (§14.4).
- **Polling:** unread-count on navigation and visibility change plus every 5 min; result polling backs off (ADR-0040).

---

## 10. Identity and access summary (page 4)

| Caller | Issuer | Reaches |
|---|---|---|
| Student (free or paid) | student pool | Student HTTP APIs and the tutor REST API, data scoped to `qm:uid` (`qmathUserId`); tokens without `qm:uid` are rejected (ADR-0028) |
| Future teacher | student pool, `qm:roles` includes `teacher` | Future `/api/teacher/*`, tenant-scoped (C-01) |
| Admin groups | admin pool | Admin API only, from allowlisted IPs, matrix in §5.11 |
| Stripe | none | Webhook route (IP set + signature) |
| Calendar clients | none | iCal route (token) |
| Developers | Identity Center (MFA every sign-in, FIDO2 preferred) | Permission sets: `QmathAdministrator` (dev; owners in prod, 1 h), `QmathDeveloper` (dev), `QmathProdReadOnly`, `QmathProdOperator` (no data-plane reads: explicit deny on DynamoDB Get/Query/Scan, data S3 reads, secrets, Bedrock), `QmathOpsApprover`, `QmathSecurityAudit`, `QmathAnalyst`, `QmathBilling` |
| CI | GitHub OIDC (allowed by the RCP federation exemption, ADR-0038) | `qmath-gh-{plan,deploy,web,ops}` → `cdk-qmath-*` roles |
| Break-glass | two hardware-MFA IAM users in management (outside the RCP's effect); `qmath-recovery` has its own break-glass (ADR-0039) | `BreakGlassAdmin` role in each member account (MFA, 1 h; ADR-0042); any `ConsoleLogin` pages via `alarms-critical` (ADR-0037) |
| Recovery-vault access | MPA team: 2 on-call operators + PO | LAG vault restores into `qmath-recovery` only (RB-15, ADR-0039) |

- Every Lambda has its own role and the module permissions boundary `qmath-boundary-<module>`.
- CloudFormation runs with the scoped execution policy `qmath-cfn-exec`. Roles can be created only with a boundary.
- All service trusts carry `aws:SourceAccount` and `aws:SourceArn`.
- Admin-pool user and group changes are limited to `QmathAdministrator` and alarmed; access is reviewed quarterly (ADR-0037).
- Member-account root credentials are removed (centralised root access).

---

## 11. Security and privacy

### 11.1 Defence in depth (pages 3, 4)

| Layer | Controls |
|---|---|
| Organisation | SCPs (summarised after this table) plus RCP `rcp-data-perimeter`: S3, KMS, SQS, Secrets Manager and STS only for org principals or AWS services, TLS required. **Federation exemption** (ADR-0038): `AssumeRoleWithWebIdentity`/`AssumeRoleWithSAML` are allowed only when `aws:FederatedProvider` is the GitHub OIDC provider or the Identity Center SAML provider and `aws:ResourceOrgID` is the Qmath org; both paths are in the CI policy-simulator tests |
| Edge | Per-plane WAF, Shield Standard, TLS 1.2+ (`TLSv1.2_2021`), HSTS preload, OAC on every bucket, no Lambda@Edge; origin authorizer + route throttles on public routes; admin origin mTLS (ADR-0031) |
| Identity | Separate pools; admin MFA mandatory; refresh rotation; short tokens; explicit account linking; regional WAF on the student pool; refresh token in an HttpOnly cookie (ADR-0038); `qm:uid` only from `IDMAP#`, fail-closed (ADR-0028) |
| API | JWT authorizers; origin secret (Secrets Manager, rotated every 90 days with dual-value accept); stage and route throttles; zod/Pydantic validation; `userId` always taken from the JWT `qm:uid` claim (IDOR prevention); body limits |
| Compute | One role per function, boundaries, no secrets in environment variables, redacting logger, reserved-concurrency caps as a denial-of-wallet control, Lambda code signing (ADR-0040) |
| Data | KMS CMKs per data class, SSL-only bucket policies, PITR, tiered Backup, deletion protection |
| Detection | Org CloudTrail (management events; data events on audit, exports and pseudonym, plus **profile, billing, tutor and exams tables and the `exam-artifacts`, `gdpr-exports` and `backups` buckets**, filtered with `userIdentity.arn` NotStartsWith each module's own Lambda role ARNs, ADR-0037), GuardDuty (S3 and Lambda protection, all accounts), Security Hub CSPM FSBP + Config periodic (prod, management **and security**, ADR-0037), Access Analyzer external access, Inspector Lambda (from about 10k) |
| Response | Security-finding routing to `alarms-critical` (below), RB-12..RB-14 and the breach process (§11.7, ADR-0037) |

**Detection routing** (ADR-0037): an EventBridge rule in `qmath-security` sends these to `alarms-critical` (SMS + Slack): GuardDuty severity ≥ 7, `AttackSequence:*`, Security Hub CRITICAL, root or break-glass `ConsoleLogin`, and `StopLogging`, `DeleteDetector` or `DisableKey`.

SCPs:
- `scp-region-lock`: eu-north-1, plus us-east-1 limited to edge artifacts, plus the 6 EU Bedrock destination regions for `bedrock:InvokeModel*`/`Converse*`/`ApplyGuardrail` only.
- `scp-bedrock-eu-only`: an **allow-list** (ADR-0035). It denies `bedrock:Invoke*` and `Converse*` unless the resource is `inference-profile/eu.*`, `application-inference-profile/*` or `foundation-model/*`, and denies `CreateServiceSpecificCredential`.
- `scp-baseline-guardrails`: no IAM users or keys; no disabling of CloudTrail, GuardDuty or Security Hub; no Function URLs with `AuthType NONE`.
- `scp-prod-protect`: table, pool, vault and bucket deletion, and PITR disable.
- `scp-protect-kms`.

**KMS keys** (ADR-0021; inventory completed per ADR-0039). Dev keeps its CMKs, with no cfn-guard exception (ADR-0030):

| Key | Account | Used for |
|---|---|---|
| `qmath-pii` | prod, dev | Tables, PII buckets (`content-assets`, `exam-artifacts`, `gdpr-exports`, `backups`), SQS, bus, logs |
| `qmath-pseudo` | prod, dev | Pseudonym table |
| `qmath-analytics` | prod, dev | `analytics-lake`, `athena-results`, Firehose, Athena |
| `qmath-secrets` | prod, dev | Secrets Manager |
| `qmath-backup` | prod, dev | Local Backup vault |
| `qmath-audit` | security | Admin audit (incl. `erasure-ledger/`) and CloudTrail buckets |
| `qmath-backup-copy` | security | LAG vault |

SSE-S3 is used for public or non-personal buckets: `student-spa`, `admin-spa`, `web-releases`, `content-published`, `canary`, and `edge-logs` (a log-delivery target; it contains IPs, so it is in the retention schedule). The us-east-1 WAF log group is part of the same inventory (ADR-0039).

**Secrets Manager:** `billing/stripe-restricted-key`, `billing/stripe-webhook-secret`, `profile/idp-google`, `profile/idp-microsoft`, `profile/apple-signin-key`, `edge/origin-verify`, the admin origin mTLS client certificate (ADR-0031), `content/cookie-signing-key`, `notifications/unsubscribe-hmac`. Lambdas read them through the Parameters and Secrets extension (cache 300 s). Non-secret configuration lives in SSM standard parameters.

### 11.2 Admin audit (ADR-0018)

- One JSON object per phase (`intent`, `outcome`): `auditId` (ULID), `ts`, `actor{sub, groups, ipTruncated, mfaMethod, authTime}`, `action`, `target{type, id}`, `reason`, `requestId`, `result`, `diff` (config only, PII hashed), `prevHash`.
- The key is `dt=YYYY-MM-DD/hour=HH/{auditId}.json` in `qmath-prod-admin-audit-{acct}`: Object Lock COMPLIANCE for 2 years (dev GOVERNANCE, 1 day), SSE-KMS `qmath-audit`.
- The bucket policy allows `PutObject` on the admin audit prefix only from the `qmath-prod-admin-bff` role and denies deletes. A second, dedicated statement lets `profile-gdpr-orchestrator` put objects on the `erasure-ledger/` prefix only (ADR-0029). The records contain opaque IDs only.
- **Reads of student PII are audited** too (`pii.view`, `account.search`).
- Queries use the `AUDIT#` index in the admin table; full records are read cross-account by the `auditor` group.
- Firehose batching is a possible later optimisation, never a replacement for the synchronous write.

### 11.3 Consent and pseudonymisation

- The consent banner appears before any non-essential collection, in sv and en. Before sign-in, consent is kept only in `localStorage`, and it is synced on first sign-in.
- `PUT /profile/v1/me/consent {analytics, deviceSignals, marketingEmail, policyVersion}` appends to `CONSENTLOG#` and emits `user.consent.changed`. The analytics consent cache updates within seconds, plus up to 60 s of in-memory caching. Withdrawal takes effect immediately on the client.
- Device signals (PRV-02) are collected only with `deviceSignals` consent and only where the browser supports them: network type and effective speed (no SSID), battery (Chromium only), orientation, audio output (browser-exposed only), resolution, timezone and theme. Unsupported signals are skipped.
- `pseudoId` is a random UUIDv4 in the isolated pseudonym table, keyed on `qmathUserId` (ADR-0028). It is not derivable from either ID. Deleting the mapping unlinks all lake rows.

### 11.4 GDPR rights (FR-AUTH-04, FR-ADM-04, PRV-05) (ADR-0019, ADR-0029)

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
  5. When all modules are done, the orchestrator writes the **erasure ledger record** `erasure-ledger/{qmathUserId}.json` (`erasureRequestId`, `erasedAt`, stores) to the audit Object Lock bucket, with per-object retention of about 100 d (above PITR 35 d, Backup 90 d and archive 30 d). This write is **fail-closed**: erasure does not finalise without it (ADR-0029).
  6. It deletes the profile, writes the secondary copy `ERASED#{qmathUserId}` (TTL ~100 d) and calls `AdminDeleteUser` last.
  7. It emits `user.erasure.finalized` (with `userId`, for observability only) and writes an audit record.
  8. The hourly check alarms on trackers older than 72 h. A day-20 alarm protects the 30-day legal deadline.
- **Backups** are not rewritten. They expire within ≤ 90 d, and the erasure ledger is **replayed on every restore**: RB-01, RB-11 and S3 restores (§12.3, ADR-0029). The privacy notice states this.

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
| WAF logs (BLOCK/COUNT only, headers redacted; CloudWatch Logs in us-east-1) | 30 days |
| CloudFront edge logs (`edge-logs`, contain IPs) | 90 days |
| Synthetics canary artefacts (`canary`) | 14 days |
| Athena query results (`athena-results`) | 7 days |
| SPA release tarballs (`web-releases`, no personal data) | 90 days |
| Admin audit | 2 years (Object Lock) |
| **Erasure ledger** (`erasure-ledger/{qmathUserId}` in the audit bucket, opaque ID only; also `ERASED#` in the profile table) | **About 100 days** after erasure, longer than any backup or archive (ADR-0029; DPO to confirm) |
| CloudTrail | 400 days |
| PITR / AWS Backup | 35 days / up to 90 days (monthly) |
| Cognito attribute export (`backups` bucket) | 35 days (ADR-0039) |
| Outbox items (`OUTBOX#`) / EventBridge archive | 7 days / 30 days |
| GDPR exports | 7 days |
| Bedrock invocation logs | Disabled in prod |

### 11.6 Subprocessors

- AWS: GDPR DPA with SCCs.
- Stripe Payments Europe: processor, and independent controller for fraud and KYC.
- Google, Microsoft, Apple: independent controllers for social sign-in.
- Anthropic: not a subprocessor when reached through Bedrock. Confirm this.
- GitHub and Slack: operational tools only, never student PII.
- **The DPIA is a launch gate** (ADR-0037), together with the DPO's sign-off on §17 Q8–Q15, tracked in [`traceability.md`](traceability.md) against PRV-01..07. It covers profiling, device signals, the AI tutor and grading, minors (13–17), EU cross-region inference across six Regions, Anthropic's role, and WAF logs in us-east-1. The Art. 22 position (practice grades have no legal or similarly significant effect) is for the DPO to confirm; transparency notices and the human-review route (ADR-0036) are kept either way.

### 11.7 Security incidents and personal-data breaches (ADR-0037)

- **Roles:** platform owner = incident manager; PO = communications lead (bilingual status-page templates); DPO = decides on notification. SMS is the out-of-band channel if Slack is affected.
- **RB-12 "Personal-data breach":** contain, scope, decide within **72 h** whether to notify IMY (Art. 33), notify users if the risk is high (Art. 34), and keep a breach register. Scoping uses the filtered CloudTrail data events (§11.1), because the KMS decrypt trail does not work for DynamoDB, which caches table keys.
- **RB-13 "Secret or credential exposure":** OIDC role, Stripe, origin secret, IdP secrets, mTLS client certificate.
- **RB-14 "GuardDuty finding triage".**
- **Assurance:** a STRIDE pass per module before build; one external penetration test before launch and after major changes (identity flows and the admin plane); a yearly tabletop exercise with an after-action report. The DPIA and the penetration test are ORR items (§14.5, ADR-0040).

---

## 12. Resilience and DR (page 9)

### 12.1 Targets

- 99.5 % best effort, single region (SLOs in §13.1).
- RPO: ≤ 5 min for tables (PITR) and 24 h for S3 content (Backup + versioning).
- **Identity RPO: 24 h** for Cognito user-pool state (ADR-0039). After RB-11, every user keeps their `qmathUserId` and data; password users must reset their password, and federated users re-link by verified email.
- **RTO target 2–4 h** against the requirement of 1 working day (C-07, NFR-12). A full platform rebuild in a clean account (RB-15) is outside this target and is drilled yearly.

### 12.2 Backup design (ADR-0020, ADR-0039)

**DynamoDB advanced features** are enabled in the `-Backup` stack, so DynamoDB backups are incremental and can be copied cross-account. Whether the LAG copy stays incremental is verified in the first drill (§17).

**Backup tiers** (ADR-0039):

| Tier | Stores | Protection |
|---|---|---|
| A | Tables: profile, billing, exams, content, adaptive, planner, gamification, admin, **tutor** (holds the spend counters). Buckets: `content-assets`, `exam-artifacts`, `backups` | PITR 35 d (tables) or versioning (buckets) + AWS Backup plan `qmath-prod-daily` (daily 02:00 UTC kept 7 d, monthly kept 90 d) + **copy to the logically air-gapped vault `qmath-backup-lag` in the security account (eu-north-1)**, same retention. Local vault `qmath-prod-vault` (CMK, Vault Lock governance → compliance after the first restore drill). The content table also gets a monthly DynamoDB export to S3 (portable CMS escrow) |
| B | notifications, analytics consent cache; the pseudonym table defaults here (PITR only; not named in ADR-0039) | PITR 35 d only |
| Rebuildable | `content-published` (re-run the publisher), SPA buckets (`web-releases` tarballs, 90 d) | Versioning with noncurrent expiry, no Backup |
| Not backed up | Analytics lake (raw is transient; curated can be rebuilt), `gdpr-exports`, `athena-results`, logs, canary | Accepted |
| Object Lock | Audit (incl. erasure ledger) and CloudTrail buckets | Object Lock is the protection |

**Cognito** (ADR-0026, ADR-0039): deletion protection, SCP, daily attribute export (no hashes) to the Tier A `backups` bucket as a cross-check. Recovery = **RB-11**: re-create the pool and bulk-import users built from the **profile table** (`qmathUserId`, verified email, linked IdPs), **filtered by the erasure ledger**; force a password reset; federated users re-link by verified email, and the pre-sign-up trigger matches a verified email to an existing `qmathUserId` for native and federated sign-ups. No module data changes.

There is **no cross-region copy**, because "stored in eu-north-1" is read strictly. Copying to an EU region is an open PO/DPO decision (§17 Q12). Tiering and incremental backups keep Backup at about USD 26 instead of 61 at 10k students (ADR-0039).

### 12.3 Restore runbook summary (RB-01, hardened by ADR-0039)

1. Declare the incident and switch maintenance on for the affected module only (RB-02: SSM parameter, no rollback, ADR-0030).
2. Choose the restore point: a PITR timestamp or a recovery point in the local vault. In a suspected **account compromise**, do not restore into prod: use RB-15 into `qmath-recovery` (§12.5).
3. Restore into a **new** table `qmath-prod-{module}-r{yyyymmddhhmm}`. The automation applies the `QmathModuleData` settings: deletion protection, the max-throughput guard (raised for the restore), Streams (outbox), TTL, PITR and tags.
4. **Replay the erasure ledger** (`privacy-ledger-replay`) **before** any cut-over. This step is mandatory (ADR-0029). It reads `erasure-ledger/` in the audit Object Lock bucket for entries newer than the restore point and, per user: deletes the user's data in the restored tables, deletes the user's S3 prefixes (`exam-artifacts/{userId}/*`, exports), deletes any Cognito user re-created by RB-11, and rewrites `TOMBSTONE#` items **before** any archive replay. A CI test asserts the step order for RB-01, RB-11 and S3 restores.
5. Run smoke queries and reconcile against events since the restore point (archive replay to that module's rule if needed; consumers skip side effects on replays, ADR-0033). Reconciliation beyond the 30-day archive relies on Stripe reconcile and the nightly rebuilds only.
6. Repoint SSM `/qmath/prod/{module}/table-name` **and** `/stream-arn`, and redeploy `{Module}-Svc` **and** `-Observability` so alarms point at the new table.
7. Clear maintenance, write an audit record and run a post-incident review (§14.5). Keep the old table for 7 days.
8. In the next change window, `cdk import` the restored table into `{Module}-Data`.

S3 is restored from versions or a Backup restore (followed by the ledger replay), or content is rebuilt by re-running the publisher.

**Drills** (ADR-0027, ADR-0030, ADR-0039; aligned): a **quarterly restore drill against a prod side table** (never swapped), with the measured RTO recorded. PITR is on in dev too, so developers can rehearse RB-01 there. RB-11 is drilled in dev before launch, then yearly. RB-15 is drilled yearly with one LAG restore into `qmath-recovery`.

### 12.4 Failure isolation summary

| Failure | Impact | Containment |
|---|---|---|
| Bedrock or tutor down | Tutor and AI grading | Breaker, fallback, SQS buffering, hidden tutor UI. Lessons and exams fine |
| AI cap reached | AI features | Ladder, `PENDING_AI`, admin alert |
| Stripe down | Checkout, portal, refunds | Entitlements from DynamoDB, webhook retries, reconciliation |
| Content API down | Premium cookie refresh | Static bundles, 24 h cookies |
| Analytics down | Analytics gap | Fire-and-forget |
| Poison event | One queue | DLQ, alarm, admin re-drive |
| Poison or failed outbox record | One module's critical events | Bounded retries, bisect, S3 failure destination with alarm, `publishedAt` + hourly sweeper (ADR-0033) |
| Exam-deadline burst | Symbolic grading delayed | `exams-symbolic-q` buffers; result `PARTIAL`, never `UNDETERMINED` (ADR-0032) |
| AI reservation contention | Some tutor requests | Jittered retries, then `503 TUTOR_BUSY` (ADR-0035) |
| Origin secret mismatch | All APIs `403`/`401` | Dual-value accept in authorizer and edge-guard, rotation waits for `Deployed`, canary |
| Direct-to-origin flood | Public routes | Route throttles, origin authorizer, admin mTLS (ADR-0031) |
| Pre-token trigger: `IDMAP` read/write error | New sign-ins and refreshes fail | Fail closed, no token without `qm:uid` (ADR-0028). Claims-only errors fall back to free/student |
| Prod account compromised | Total | RB-15 rebuild in `qmath-recovery` from the LAG vault with MPA (ADR-0039) |
| eu-north-1 regional outage | Total | Accepted under 99.5 %. Status page outside AWS |

### 12.5 Recovery account and platform rebuild (RB-15, ADR-0039)

- `qmath-recovery` is empty and idle (about USD 0). The LAG vault in `qmath-security` is RAM-shared to it now, with an **MPA team** (the 2 on-call operators plus the PO) for approval when the owning account is unavailable.
- **RB-15 "Platform rebuild in a clean account":** (1) CDK bootstrap and deploy order; (2) LAG restores of Tier A stores, followed by the erasure-ledger replay; (3) re-issue of secrets: Stripe, IdP, signing key, origin secret, mTLS certificate; (4) DNS cutover.
- RB-15 is for the compromise case only. MPA adds people to the recovery path on purpose. Routine restores use RB-01 in prod.

---

## 13. Observability (page 10)

- **Logs:** Powertools JSON. Every log group is created in CDK with a retention period; an Aspect fails synth otherwise, and a Config rule catches drift.
  - Retention: prod 30 d by default, analytics-ingest and content 14 d, billing and admin 90 d. Dev 7 d.
  - Redaction of `email`, `name`, `prompt`, `answer` and `Authorization`. The log key is `pseudo_uid` (an HMAC), never the email address.
  - Debug sampling 1 %.
- **Metrics:** EMF series in the `Qmath` namespace with fixed cardinality. The dimension sets are fixed in one table and tested in CI (ADR-0030). Examples: `ModuleErrors{module}`, `AITokensInput/Output`, `AICostMicroUSD`, `AISpendMonthToDateUSD`, `QuotaRejections{Reason}`, `TransactionConflict` (ADR-0035), `TutorTTFTMs`, `GuardrailInterventions`, `GuardrailBypass` duration (ADR-0036), `ExamSubmissions`, `GradingDurationMs`, `SignUps`, `SubscriptionEvents`, `AnalyticsEventsDropped`, `ClaimsFallback`, `CacheHitRatio`, `AISpendDriftPct`, `OutboxPublishFailed` (ADR-0033), `CognitoExportAgeHours`, `LastBackupAgeHours` (ADR-0033).
- **Cold starts** are charted from `InitDuration` with Logs Insights; there is no `ColdStart` metric (ADR-0030).
- **Tracing:** X-Ray active on the tutor, exams and graders, the billing webhook and notifications. Pass-through elsewhere. 100 % in dev. The correlation ID travels in `detail.meta.correlationId`.
- **Uptime:** Route 53 health checks on the static CloudFront object `/health.json` plus extra checks for profile and billing (alarms in us-east-1) (ADR-0031, ADR-0040), and a Synthetics canary (SPA, catalog, JWKS, IAM-signed origin probe, exams health, admin returns 403 from a non-allowlisted IP). The canary runs every 30 min, and **every 5 min inside scheduled exam windows** (ADR-0040).
- **Client telemetry:** errors and Web Vitals from the SPA beacon (§9, ADR-0040).
- **Dashboards:** `qmath-prod-ops`, `qmath-prod-ai` and `qmath-prod-cost`. The ops and cost dashboards include cross-region widgets for the CloudFront, WAF, billing and Route 53 metrics in us-east-1. Cold starts and function-level detail come from Logs Insights widgets.
- **Sustainability proxy KPIs** on the cost dashboard (ADR-0040): Lambda GB-s per weekly active student, AI tokens per answered question, and GB stored per registered student. The Customer Carbon Footprint Tool is enabled.

**Alarms** (ADR-0030, ADR-0033, ADR-0040). Alarms are per **module**, not per function. Target: **≤ 60 alarm-metrics in prod and ≤ 10 in dev.**
- Per module: one EMF `ModuleErrors{module}` alarm and one p95 latency alarm. CodeDeploy rollback watches these.
- Account level: Lambda `Errors` and `Throttles` without dimensions; `ConcurrentExecutions` > 80 %.
- Single-metric: DLQ depth > 0 per DLQ, DynamoDB throttles per table, outbox `IteratorAge` > 15 min (paging), `ApproximateAgeOfOldestMessage` per queue (autosubmit 2 min, events 15 min, AI grading 6 h), any object in an outbox failure destination, cron on-failure queue depth, freshness metrics, AWS Backup `Backup`/`Copy Job State Change = FAILED`.
- Domain: AI spend at 70/85/95/100 %, `TransactionConflict` rate, Bedrock throttles, `GuardrailBypass`, AI-grading review-queue age (ADR-0036), SES reputation, Firehose delivery, the Stripe webhook, origin-secret rejects > 50/h, `ClaimsFallback` > 1 % of sign-ins (ADR-0028), student sign-in failure ratio (ADR-0038), admin-pool identity changes (ADR-0037), admin audit `outcome: UNKNOWN` (ADR-0032).
- **Business-KPI alarm:** zero exam submissions or lesson completions for 2 h between 08:00 and 22:00 (ADR-0040).
- An `aws.health` rule sends AWS Health events to `alarms-warning` (ADR-0040).
- A CDK Aspect fails synth when a critical alarm's description has no `RB-`/`PB-` link (§14.6, ADR-0040).
- Dev deploys only the DLQ-depth alarms and the composite (ADR-0030).

**Paging, one path per Region** (ADR-0040). Composite alarms must sit in one Region, so:
- `prod-platform-degraded` (eu-north-1) = canary leg OR API 5xx leg → SNS `alarms-critical` (Slack via AWS Chatbot **and SMS** to the two on-call phones).
- The us-east-1 Route 53 health-check alarms → SNS `alarms-critical-use1`, with the same SMS and Slack subscribers.
- A CDK unit test checks that every child alarm is in the same Region as its composite.
- Security findings page through `alarms-critical` from the security account (§11.1, ADR-0037). Outbox `IteratorAge` also pages (ADR-0033).
- **AI spend at 100 % no longer pages**: it goes to business-hours Slack (ADR-0037, ADR-0040).
- A re-page Lambda re-sends to the secondary when an alarm stays in ALARM for 15 min. `alarms-warning` goes to email.
- The on-call model and break-glass path are in ADR-0027 and §14.5.

### 13.1 SLOs and SLI (ADR-0040)

| Journey | SLO |
|---|---|
| Non-tutor API p95 | ≤ 800 ms warm, ≤ 2 s including cold starts |
| Exercise check p95 | ≤ 1.5 s |
| Exam submit p95 | ≤ 2 s |
| Tutor `meta` frame | ≤ 1 s |
| Tutor time to first token p95 | ≤ 6 s |
| AI grading P95 at exam deadlines | < 2 h |
| Availability | 99.5 %/month |

- Each SLO has burn-rate alarms.
- A monthly **availability SLI** (canary success × per-module 2xx ratio) is shown in the admin health view.

### 13.2 Admin views and cost controls

- **Admin health and cost view (FR-ADM-05):** cached `GetMetricData`, daily Cost Explorer snapshots, the live AI spend counter, DLQ depths and breaker states. No paid API is called per page view.
- **Cost controls** (ADR-0022, ADR-0030): (1) the real-time AI cap in DynamoDB, with the dynamic monthly cap (§5.4); (2) Budgets: org 300, prod 250, dev 50, Bedrock + Marketplace at 1.1 × the current cap (132 at the USD 120 upper bound), plus module tag budgets; (3) Budgets actions (dev automatic SCP deny; prod manual-approval IAM deny); (4) Cost Anomaly Detection per service, account and `qmath:module` tag.
  - Cost allocation tags: `qmath:env`, `qmath:module`, `qmath:owner`, `qmath:data-class`.
  - Bedrock application inference profiles are tagged per route and tier.
  - CUR 2.0 with Athena is deferred until about 10k students.

---

## 14. Delivery and operations (ADR-0023, ADR-0027, ADR-0040)

### 14.1 Repository layout (pnpm workspaces + Turborepo)

```
qmath/
├─ apps/{student-web,admin-web}/
├─ services/{profile,content,exams,tutor,analytics,adaptive,planner,notifications,gamification,billing,admin}/
│    └─ src/ handlers, migrations/NNNN-*.ts, test/
├─ packages/{contracts,cdk-constructs,shared-lambda,ai-core,render,edge-guard,authz,eslint-config}/
├─ infra/ bin/qmath.ts, lib/{foundation,modules,org,security}/, config/{dev,prod}.ts, guard/qmath.guard
├─ runbooks/  (SSM Automation YAML and documents, RB-01..RB-15, PB-01..PB-06; catalogue in §14.6)
├─ docs/runbooks/orr.md  (launch readiness review, ADR-0040)
└─ .github/workflows/{ci.yml,deploy.yml,ops-run.yml,_deploy-module.yml}
```

### 14.2 Stacks per environment (about 33)

- **Foundation:**
  - `Qmath-{env}-Edge` (us-east-1): certificates, both WAF ACLs, CloudFront Functions.
  - `-Security`: KMS.
  - `-Bus`: bus, archive, registry, `cron` group, target DLQ.
  - `-Platform`: zone, regional certificates, the `origin-api` and `origin-admin-api` custom domains, AppConfig app.
  - `-Observability`, `-Budgets`, `-Backup` (tiered plans, DynamoDB advanced features, ADR-0039), `-Ops` (runbooks).
- **Per module:** `{Module}-Data` (stateful, termination-protected, RETAIN; the student Cognito pool is in `Profile-Data`, the admin pool in `Admin-Data`) and `{Module}-Svc` (stateless) for the 11 modules.
- **Web:** `StudentWeb`, `AdminWeb` (distributions, buckets).
- **Organisation apps:** `QmathOrg` (management: SCPs, RCPs, Identity Center, Budgets, anomaly monitors), `QmathSecurityAccount` (audit bucket, CloudTrail bucket, LAG vault, delegated admins, CSPM, the security-finding routing rule) and the `qmath-recovery` baseline (SCP/RCP, break-glass, RAM share, MPA team; ADR-0039).
- **Cross-stack references** use only SSM parameters `/qmath/{env}/{owner}/{name}`. There are no `Fn::ImportValue` exports and no CDK `crossRegionReferences`; us-east-1 certificate and WAF ARNs are SSM parameters `/qmath/{env}/edge/*` in us-east-1, read from eu-north-1 by a custom resource (ADR-0042).
- **L3 constructs:** `QmathModuleService`, `QmathModuleData`, `QmathEventProducer` (outbox relay, sweeper, failure destination, ADR-0033), `QmathEventConsumer`, `QmathMonitoredFunction` (module-level alarms, ADR-0030), `PrivacyParticipant`, `QmathStaticSite`, `QmathRunbook`.
- **CDK Aspects** (synth fails on violation): log retention; Σ ESM concurrency ≤ reserved; the timeout-budget rule (ADR-0032); an `RB-`/`PB-` link on every critical alarm (ADR-0040); same-Region composite children (unit test, ADR-0040).

### 14.3 Pipeline

1. **PR (`ci.yml`):**
   - lint, typecheck and unit tests (affected only);
   - **contract compatibility** for API OpenAPI and event schemas;
   - `cdk synth --strict` with cdk-nag (AwsSolutions + Serverless);
   - cfn-guard (EU region, PITR, CMK, log retention, tags, arm64, aliases, allowed runtimes `nodejs24.x`/`python3.13` (ADR-0040), explicit `WriteAttributes` without `custom:*` on every Cognito app client (ADR-0028), no regex statements in the student WAF (ADR-0034), a lifecycle rule on every bucket (W2-44));
   - policy-simulator tests for the SCPs/RCPs, including the federated STS paths (ADR-0038);
   - the `sub` contract test (only profile `IDMAP#` code handles `sub`, ADR-0028), the restore step-order test (RB-01, RB-11, S3; ADR-0029) and the AI golden set on prompt or model changes (ADR-0036);
   - Access Analyzer `validate-policy`;
   - gitleaks, OSV-Scanner, Semgrep;
   - `cdk diff` posted as a comment, with the **stateful diff guard**;
   - frontend preview at `pr-<n>.preview.dev.qmath.<tld>`.
2. **Main (`deploy.yml`):**
   - build once into one cloud assembly;
   - path filter → foundation job (if changed) → **module matrix** (`concurrency: deploy-{env}-{module}`);
   - dev deploy, then migration Lambda (after an on-demand backup), then integration tests;
   - GitHub environment `prod` approval (1 reviewer, no self-review, `main` only);
   - prod deploy with CodeDeploy `Canary10Percent5Minutes` + pre-traffic hook + alarm rollback on the module alarms + an **`AfterAllowTraffic` hook** that runs the read-only smoke suite against `live` (ADR-0040);
   - Lambda packages are signed (AWS Signer profile; `CodeSigningConfig` Enforce in prod, Warn in dev) (ADR-0040).
3. **Frontend:** `s3 sync` (immutable assets, `index.html` no-cache), invalidate `/index.html` and `/config.json`, archive the tarball to `web-releases`. Client errors are watched for 15 min after every SPA deploy; on a breach the previous tarball is re-synced automatically, which automates RB-07 (ADR-0040).
4. **Ops (`ops-run.yml`):** `prod-ops` environment (2 reviewers) → `ssm:StartAutomationExecution` on allowlisted runbooks. Destructive runbooks add an `aws:approve` step by an Identity Center MFA approver.

### 14.4 Release safety and migrations

- Data and Svc stacks are split, so a Svc redeploy never touches data.
- The diff guard blocks replace or delete of tables, buckets, pools, keys and archives unless the PR has the label `allow-stateful-change` and a second CODEOWNER approves.
- DynamoDB migrations use expand → backfill → contract. They are idempotent, with a `_meta#migrations` cursor.
- Never use hotswap or `--express` in prod.
- Rollback: RB-06 repoints the alias in about 1 min, or a workflow redeploys the previous SHA. The emergency fast lane is RB-06, then a fix-forward PR (ADR-0040).
- A rollback is rehearsed in dev every quarter (ADR-0040).
- **Deploy freeze:** prod module deploys are frozen while exam deadlines cluster and during a declared incident (ADR-0040).

### 14.5 Operating model and on-call (ADR-0027, ADR-0040)

- Minimum launch team: 2 named people, *Platform owner* (primary) and *Backup operator* (secondary), both `QmathOpsApprover`, on a **weekly primary/secondary rotation** (ADR-0040).
- Best-effort on-call Mon–Fri 08–18 Europe/Stockholm. Out-of-hours paging (SMS + Slack) for `prod-platform-degraded`, the us-east-1 health-check topic, outbox `IteratorAge` and critical security findings (§13). AI spend at 100 % goes to business-hours Slack, not SMS (ADR-0037, ADR-0040).
- **Severity** (ADR-0040; working definitions, confirmed in the ORR): SEV1 = platform or a core journey (lessons, exams, sign-in) down, or a suspected personal-data breach; SEV2 = one module degraded or a critical alarm without wide user impact; SEV3 = minor or warning-level. Acknowledgement target: 15 min in business hours, best effort outside them, as stated to the PO.
- **Re-page:** a re-page Lambda re-sends to the secondary when an alarm stays in ALARM for 15 min.
- The PO owns status-page updates. An **AWS Support tier** is chosen explicitly, and vendor escalation contacts (AWS, Stripe, GitHub) are recorded. The SMS sandbox is exited before launch.
- Single-operator **break-glass** for **RB-01, RB-02, RB-06 (alias rollback) and RB-08 (AI cap override)** after 60 min without a second reviewer: written reason, critical alarm, audit record, post-hoc review within 2 working days (ADR-0027 as corrected by ADR-0040).
- **Post-incident:** a blameless template for every SEV1/SEV2, every break-glass use and every page. Actions are tracked as GitHub issues labelled `coe`.
- **Drills:** see §12.3 (quarterly restore drill on a prod side table; RB-11 and RB-15 yearly) and the maintenance plan (§14.7).
- **ORR launch gate** (`docs/runbooks/orr.md`, at most 30 items, PO as sponsor; re-run yearly and after every SEV1) (ADR-0040): roster named, both paging paths fired end to end, SMS sandbox exited; RB-01/02/06/08, break-glass and a canary rollback rehearsed; Lambda and Bedrock quotas granted; the exam-deadline k6 spike test passed (10× peak) with Power Tuning on the 6 hot functions; DPIA signed and penetration test done (ADR-0037).

### 14.6 Runbook and playbook catalogue (ADR-0040)

Runbooks are SSM Automation documents run through `ops-run.yml`. Playbooks are investigation guides linked from alarm descriptions. Each entry also records "last tested" in `runbooks/`. Owner: P = Platform owner, B = Backup operator, PO = product owner, DPO.

| ID | Purpose | Triggering alarm / event | Destructive | Break-glass | Owner |
|---|---|---|---|---|---|
| RB-01 | Restore a table (PITR or recovery point) to a new table and cut over (§12.3) | Data corruption or loss, failed migration | Yes | **Yes** | P |
| RB-02 | Force maintenance mode for a module (SSM parameter, ADR-0030) | Module errors, any incident needing containment | No | **Yes** | P |
| RB-03 | Re-drive a DLQ (`StartMessageMoveTask`) | DLQ depth > 0 | No | No | B |
| RB-04 | Rotate a Stripe or IdP secret | Rotation schedule, RB-13 | No | No | P |
| RB-05 | Replay a GDPR erasure for a user ID | Erasure tracker > 72 h, ledger replay check | Yes | No | P + DPO |
| RB-06 | Lambda alias rollback (about 1 min) | Module error/p95 alarm after a deploy | No | **Yes** | P |
| RB-07 | SPA rollback and invalidate (automated after SPA deploys) | Client error-rate breach | No | No | B |
| RB-08 | Temporary, bounded AI cap override (`ai-limits`, `prod-emergency`) | AI spend at 95/100 % | No | **Yes** | P + PO |
| RB-09 | Disable a Cognito user and revoke tokens | Account abuse, security finding | No | No | B |
| RB-10 | CloudFormation drift report (scheduled weekly) | Drift detected | No | No | B |
| RB-11 | Cognito pool loss: re-create and import from the profile table, filtered by the ledger (ADR-0026, ADR-0039) | Pool deleted or unusable | Yes | No | P |
| RB-12 | Personal-data breach: contain, scope, 72 h IMY decision, breach register (ADR-0037) | Suspected breach, security finding | No | No | P + DPO |
| RB-13 | Secret or credential exposure: OIDC role, Stripe, origin secret, IdP secrets, mTLS certificate (ADR-0037) | gitleaks hit, GuardDuty credential finding | No | No | P |
| RB-14 | GuardDuty finding triage (ADR-0037) | GuardDuty severity ≥ 7, attack sequence | No | No | P |
| RB-15 | Platform rebuild in `qmath-recovery` from the LAG vault, with MPA (ADR-0039) | Prod account compromised | Yes | No (MPA) | P + B + PO |

| ID | Playbook | Linked alarms |
|---|---|---|
| PB-01 | Module errors | `ModuleErrors{module}`, p95, composite 5xx leg |
| PB-02 | DLQ depth | DLQ depth, queue age, outbox failure destination |
| PB-03 | SES reputation | Bounce > 5 %, complaint > 0.1 % |
| PB-04 | Stripe webhook | Webhook failures, `CB#stripe` open |
| PB-05 | AI spend | Spend thresholds, `TransactionConflict`, Bedrock throttles |
| PB-06 | Security finding | Security-account routing rule (§11.1) |

### 14.7 Maintenance plan (NFR-10, ADR-0040)

All functions are standardised on **`nodejs24.x`** now (Node.js 22 is deprecated on 2027-05-30); cfn-guard pins the allowed runtimes. Each activity has a named owner.

| Activity | Cadence |
|---|---|
| Renovate merge window | Weekly |
| Patch release | Monthly |
| Runtime upgrade | ≥ 6 months before deprecation |
| Model lifecycle (golden-set gated, ADR-0036) and Power Tuning review | Quarterly |
| Secret rotation (origin secret, Stripe, IdP) | Every 90 days (Stripe restricted key: 180 days, §5.10) |
| Admin origin mTLS certificate rotation | Yearly |
| Restore drill | Quarterly |
| Rollback rehearsal in dev | Quarterly |
| Admin access review (ADR-0037) | Quarterly |
| RB-11, RB-15, ORR, tabletop exercise | Yearly |

An `aws.health` rule sends AWS Health events to `alarms-warning`.

## 15. Environments

| | dev | prod | recovery |
|---|---|---|---|
| Account | `qmath-dev` | `qmath-prod` | `qmath-recovery` (ADR-0039) |
| Domains | `app.dev.`, `admin.dev.`, `auth.dev.`, `origin-api.dev.` | `app.`, `admin.`, `auth.`, `auth-admin.`, `origin-api.`, `origin-admin-api.` | None until an RB-15 DNS cutover |
| CloudFront | Free plans, WAF default BLOCK + team IP allowlist (not public) | Student Pro, admin PAYG, apex Free | None while idle |
| Cognito | Separate dev pools; localhost callbacks allowed | Prod pools, student pool WAF | None while idle |
| Data | Synthetic only; **PITR on** (ADR-0027, ADR-0030); no AWS Backup; buckets may be DESTROY | PITR, tiered Backup + LAG copy, deletion protection | Empty; LAG vault shared via RAM, MPA approval |
| Bedrock | Same models; Budgets action automatically denies at USD 15; invocation logging on (7 d) | Dynamic cap ≤ USD 120 (ADR-0030); invocation logging off | None while idle |
| Stripe | Test mode | Live, restricted key | — |
| Logs | 7 d | 14–90 d | Baseline only |
| Security tooling | GuardDuty (the SCP forbids disabling it), CMKs kept (ADR-0030) | GuardDuty, CSPM, Config, CloudTrail data events | Same SCP/RCP baseline as prod, own break-glass |
| Alarms | DLQ depth + the composite only (≤ 10 alarm-metrics) (ADR-0030) | Module-level set (≤ 60 alarm-metrics) | — |
| Running hours | **Quiet hours:** SQS event-source mappings off 19:00–07:00 and at weekends; queue retention ≥ 4 d (ADR-0030) | Always on | Idle |
| Code signing | Warn | Enforce (ADR-0040) | — |
| Deploy | AllAtOnce, automatic on merge | Canary, manual approval, `AfterAllowTraffic` smoke, freeze windows | Only via RB-15 |
| Target cost | About USD 30/month non-AI (ADR-0030) | §16 | About USD 0 idle |

Developers may deploy a personal sandbox of one Svc stack in dev (`-c sandbox=<user>`). Sandboxes are destroyed nightly.

---

## 16. Cost summary (see [`cost-estimate.md`](cost-estimate.md))

Re-based in v1.1 against the AWS Price List (2026-12-02) (ADR-0030; verified table in [`review-v2/05-cost.md`](review-v2/05-cost.md), carried into [`cost-estimate.md`](cost-estimate.md)). The v1.0 figures (≈ 234 / ≈ 269 at 1k) undercounted AppConfig receipts, alarm-metrics and the Organization-shared free tier.

| Scenario (prod + dev + management + security) | AWS total (USD/month) | Notes |
|---|---|---|
| 1k students, **v1.1 design**, AI at the dynamic cap | **≈ 282** | Non-AI ≈ 176 (all accounts) + prod AI cap **≈ 91** (not 120) + dev AI 15. **Inside C-06** with ≈ 18 headroom. Expected AI demand ≈ 96, so paid users degrade near month-end (ADR-0035). Exam month ≈ 292. Non-AWS: GitHub Team + Apple developer ≈ 20 |
| 1k students, v1.1 with a fixed USD 120 cap | ≈ 311 | Breaks C-06. Restoring a 120 cap needs ≈ 26 less non-AI spend (cost-estimate.md §6A, PO choice) |
| 1k students, as v1.0 designed, AI at its cap | ≈ 353 | Would have broken C-06; kept for reference (≈ 315 before the cap) |
| Fixed floor, 0 users, v1.1 | ≈ 115 | ≈ 138 as v1.0 designed |
| 10k students | ≈ 1,369 expected, ≈ 1,405 with AI at the formula cap (v1.1; ≈ 1,420 as v1.0 designed) | **Exceeds USD 300.** The PO must confirm whether "USD 3,000" is the growth ceiling (ADR-0024) |

- **Fixes that produce the re-base** (ADR-0030): module-level alarms (≤ 60 prod, ≤ 10 dev), AppConfig only for `feature-flags` and `ai-limits` (maintenance in SSM), lean dev (quiet hours, minimal alarms; GuardDuty, CMKs and PITR kept). New cost lines: Cognito WAF ≈ 8.50 (ADR-0038), Backup tiering at 10k ≈ 26 instead of 61 (ADR-0039), Pro's 50 GB S3 credit counted (ADR-0034).
- **Dynamic AI cap** (ADR-0030), recomputed monthly; USD 120 is the upper bound:
  `cap = min(40 + 0.55 × paid subscribers, 300 − 15 − 1.1 × trailing-30-day non-AI actual)`.
- Per-account free-tier and credit claims are removed; an AWS Activate application is a separate, optional credit. The KMS year-2 and year-3 rotation lines are shown in `cost-estimate.md`.
- The usage type `EUN1-AppConfig-Deployments` is measured in dev for one week before the budget is committed. The cost estimate also includes an exam-month (2×) AI scenario and a 10–20 % lesson-pack cache hit rate at 1k (ADR-0035).

---

## 17. Open questions and risks

### For the product owner
1. **The budget at scale:** confirm that the SRS "USD 3,000/month" is the growth ceiling. The 10k scenario is about USD 1,369 (v1.1, cost-estimate.md §8) (§16, ADR-0024, ADR-0030).
2. Confirm the AI quotas (paid deep quota now launches at 50/month, ADR-0035), the dynamic cap (≤ USD 120) with its free/paid pools (ADR-0030), and the per-user spend soft caps. Confirm whether free users get any deep (Sonnet) answers.
3. ~~Should AI grades count before calibration?~~ **Answered (ADR-0036):** AI grades are provisional and excluded from pass/fail and mastery until ≥ 200 human-labelled items per course and locale with ≥ 90 % within ±10 %.
4. **Still open.** Admin access: do admins have a fixed-egress IP or VPN? If not, the IP allowlist is replaced by passkey-only sign-in, Plus adaptive auth and a geo rule, documented as a risk acceptance (W2-33). Admin origin mTLS (ADR-0031) applies either way.
5. Microsoft sign-in supports personal accounts only at launch. University accounts need per-tenant Entra IdPs (institutional SSO).
6. Should the admin plane move to a separate registrable domain (ADR-0003)?
7. GitHub plan: are required reviewers available on environments for a private repo (Team or Enterprise)?

**7a.** **Staff the AI-grading reviewer pool** (teacher or TA, `grader` group) for a 5-working-day SLA at about 265–530 items/month at 1k students (ADR-0036).

**7b.** Choose the AWS Support tier and record vendor escalation contacts before the ORR (ADR-0040).

### For the DPO and legal
8. Approve the retention schedule (§11.5): tutor Q&A 180 d, raw analytics 30 d, curated 24 months, audit 2 years, inactivity erasure at 24 months, and the **erasure ledger of about 100 days** holding an opaque `qmathUserId` (ADR-0029).
9. The 7-day erasure grace period, and the statement that backups expire within ≤ 90 d.
10. **WAF logs contain client IPs in us-east-1** (CLOUDFRONT scope). Options: filtered CloudWatch logs for 30 d (proposed), a Firehose relay to eu-north-1, or no WAF logs.
11. CloudFront edge transit outside the EU, and Bedrock EU cross-region routing (six EU regions). Record both in the DPIA and ROPA.
12. Whether a backup copy in another **EU** region would be acceptable (it is currently off).
13. **The DPIA is a launch gate** (ADR-0037): profiling, device signals, AI tutor and grading, minors (13–17), EU cross-region inference, Anthropic's role, WAF logs in us-east-1. Confirm the Art. 22 position for practice grades; the "request human review" route is provided either way. DPO sign-off on Q8–Q15 is part of the gate.
14. Lawful basis for keeping Q&A for the student profile (core service), for analytics (consent), and for quality review of scrubbed Q&A text (ADR-0036).
15. Swedish bookkeeping retention for minimised invoice references (7 years).

### Technical risks to verify before build
16. Verify these in eu-north-1:
    - REST API response streaming with a CloudFront 60 s read timeout (fallback: Function URL + OAC);
    - passkey-as-MFA in the admin pool (fallback: TOTP);
    - a regional WAF association on Cognito (now required at launch, ADR-0038);
    - AWS Backup logically air-gapped vault support for DynamoDB and S3, and whether the LAG copy of DynamoDB advanced-feature backups stays **incremental** (first drill, ADR-0039);
    - whether **post-confirmation fires on a federated first sign-in**, and that the pre-token V2 lazy `IDMAP#` create with ULID completes within the 1 s budget (ADR-0028);
    - CloudFront origin mTLS on the pay-as-you-go admin distribution with an API Gateway truststore (ADR-0031);
    - AppConfig receipt charges: measure `EUN1-AppConfig-Deployments` in dev for one week (ADR-0030);
    - S3 Tables (not used);
    - Synthetics runtimes.
17. Bedrock checks:
    - `list-inference-profiles` for every `eu.` profile from eu-north-1;
    - TPM/RPM quotas sized by the §8 method, after confirming the **output burndown rates for Haiku 5.5 and Sonnet 5.5** with Service Quotas or AWS Support (ADR-0035);
    - **AWS Marketplace payment instrument** for Claude (SEPA risk);
    - whether new-account credits apply to Marketplace-billed models.
18. Fresh-account Lambda concurrency quota below the ~450 reserved: file the increase before the first deploy.
19. Prompt-cache hit rate under cross-region routing: the cost estimate now assumes 10–20 % for the lesson pack at 1k, and each cache point can be switched off automatically below 25 % (ADR-0035). Measure the real rates in dev and beta.
20. Canary deployments carry a weak statistical signal at low traffic. Until about 10k students the pre-traffic hook and the `AfterAllowTraffic` smoke suite are the main release gates (ADR-0040).
21. Exam integrity: the tutor lock depends on `exam.started` delivery (< 1 s typical), and the client-side hide is the first line. Anti-cheat is out of scope.
22. ~~Student pool credential stuffing~~ **Resolved (ADR-0038):** the regional Cognito WAF is on at launch, with a sign-in failure-ratio alarm.
23. Student origin: a direct request with a random origin header still invokes the authorizer up to the route throttle. Accepted until the distribution leaves Pro (ADR-0031).
24. Reviewer capacity for AI grading (Q7a): the review-queue SLA depends on staffing that does not exist yet (ADR-0036).
25. The weekly AI evaluation sample (§7) is a tutor-module Lambda with its own role, so only the tutor module holds Bedrock permissions; its spend is reserved against the free pool (ADR-0015, ADR-0036).
