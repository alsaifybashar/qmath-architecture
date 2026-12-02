# Qmath — SRS Traceability Matrix

Each SRS requirement has a stable ID (the SRS itself is unnumbered; IDs are assigned here from its bullets). The "AWS component(s)" column was filled during Phase 2 (integration) and **revised for design v1.1 (2026-12-02)** with ADR-0028..ADR-0040 from the Well-Architected review v2. "Diagram page" refers to `qmath-aws-architecture.drawio`: 1 System overview, 2 Accounts & environments, 3 Network & edge security, 4 Identity & authorization, 5 Learning core (content & exams), 6 AI tutor, 7 Event-driven integration, 8 Analytics pipeline, 9 Data & backup, 10 Observability & cost controls. Details: `README.md`, `adr/`. Source: `SRS.md`.

## Business & constraints (C)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| C-01 | B2C at launch; future university licences, teacher accounts, institutional SSO, multi-tenancy without redesign | Cognito student pool (same pool + future per-tenant SAML/OIDC IdPs, `qm:tenant` claim), tenant-prefixed DynamoDB keys `T#{tenant}#`, sparse class GSI (adaptive), Aurora DSQL deferred for reporting (ADR-0008, ADR-0011) | 4, 9 |
| C-02 | Freemium + paid tier (SEK 100–200/mo); subscription lifecycle; Stripe; no card data stored | Billing module: Stripe Checkout/Portal (hosted), webhook → SQS FIFO → processor, `subscription.changed` (outbox), per-module entitlement copies, CloudFront signed cookies for premium content, AI tier quotas | 5, 7 |
| C-03 | Desktop-first responsive web app; no native/PWA at launch | S3 + CloudFront SPAs (`app.`, `admin.`), CloudFront Functions SPA rewrite, Vite responsive SPA | 1, 3 |
| C-04 | English + Swedish UI and content; i18n built in | Per-locale CMS versions in DynamoDB `content`, bundles `/content/v1/{locale}/`, Cognito `locale`, bilingual SES templates, bilingual error/maintenance messages | 5 |
| C-05 | <1k students yr1, ~10k yr3, growth beyond without redesign | Serverless on-demand (Lambda, API GW, DynamoDB on-demand, SQS), per-module APIs and tables, CloudFront plan switch trigger, quota/cap formula, pool-sharding trigger (~3k students), quota register with 70 % alarms (ADR-0004, ADR-0024, ADR-0030, ADR-0035) | 1, 10 |
| C-06 | Budget USD 200–300/month at launch incl. AI; minimize idle/per-user cost | Pay-per-use only, no VPC/NAT, Pro flat-rate plan (incl. 50 GB S3 credit), **dynamic AI cap** `min(40 + 0.55 × paid, 300 − 15 − 1.1 × trailing non-AI)` published monthly by `admin-cost-snapshot` (USD 120 upper bound), per-module alarms (≤ 60 prod / ≤ 10 dev), scoped AppConfig, lean dev with quiet hours, Budgets + actions (Bedrock budget 1.1 × cap), Cost Anomaly Detection, cost allocation tags, `platform-shared` Cost Category, `CostPerActiveStudent`/`CostPerPaidSubscriber` KPIs. 1k ≈ USD 282 at the dynamic cap (cost-estimate.md v2; ADR-0024, ADR-0030, ADR-0034, ADR-0035) | 10 |
| C-07 | 99.5% availability, daily backups, recovery within one working day | Single-region multi-AZ services, DynamoDB PITR, AWS Backup daily + LAG vault copy (security account) with tiers A/B/rebuildable and incremental backups, hardened RB-01 (settings re-applied, `cdk import`, ledger replay), **`qmath-recovery` account** (RAM-shared LAG vault, MPA team) with **RB-15 platform rebuild**, RB-11 Cognito rebuild from the profile table with **identity RPO 24 h**; 99.5 %/month availability SLO with burn-rate alarms and monthly SLI, Route 53 checks (`/health.json`, profile, billing) + canary (5 min in exam windows), per-Region paging (ADR-0020, ADR-0039, ADR-0040) | 2, 9, 10 |
| C-08 | Single region eu-north-1; EU-only AI inference fallback | Region-lock SCP (eu-north-1 + us-east-1 edge only), Bedrock `eu.` inference profiles, `scp-bedrock-eu-only` (ADR-0002) | 2, 6 |
| C-09 | Student data stored/processed in eu-north-1 | All stores in eu-north-1 (DynamoDB, S3, Cognito, Firehose/Athena), SCP + RCP data perimeter, us-east-1 limited to edge config | 2, 9 |

## Functional — Authentication & administration (FR-AUTH / FR-ADM)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-AUTH-01 | Email/password sign-up with verified email | Cognito Essentials student pool, managed login v2 `auth.qmath.<tld>`, verified email via SES, pre-token trigger creating `IDMAP#sub → qmathUserId` idempotently (post-confirmation as optimisation), regional WAF on the pool (rate-based + IP reputation) (ADR-0028, ADR-0038) | 4 |
| FR-AUTH-02 | Google, Microsoft, Apple sign-in | Cognito IdPs Google, SignInWithApple, Microsoft OIDC (`consumers`), pre-signup linking trigger | 4 |
| FR-AUTH-03 | Optional TOTP MFA, password reset | Cognito optional TOTP/passkey MFA (passkeys promoted), ForgotPassword via SES, refresh-token rotation; same-origin `auth-token-handler` keeps the refresh token in a `__Host-qm_rt` HttpOnly cookie, logout revokes it; sign-in failure-ratio alarm (ADR-0038) | 4 |
| FR-AUTH-04 | Self-service account deletion | `DELETE /profile/v1/me` (auth_time ≤ 5 min), AdminDisableUser, 7-day Scheduler grace, `user.deleted` fan-out, gdpr-orchestrator writes the erasure ledger fail-closed, AdminDeleteUser last (ADR-0019, ADR-0029) | 4, 7 |
| FR-ADM-01 | Separate admin app/domain, not reachable via student auth | Separate `admin.` CloudFront + WAF default-BLOCK IP allowlist, separate Cognito Plus admin pool, admin HTTP API on `origin-admin-api` with **origin mTLS** and admin-pool-only JWT authorizer (ADR-0003, ADR-0007, ADR-0031) | 3, 4 |
| FR-ADM-02 | Admin MFA mandatory (TOTP or passkey/hardware key), authorization, audit logging | Admin pool MFA required (passkey/TOTP), threat protection, groups + BFF permission matrix, step-up `auth_time`, synchronous S3 Object Lock audit in security account; admin-pool changes only by `QmathAdministrator` with alarms, quarterly access review (ADR-0018, ADR-0037) | 4 |
| FR-ADM-03 | Search/view/suspend/manage accounts, subscriptions, refunds | admin-bff → profile/billing admin ports, Cognito AdminDisableUser/GlobalSignOut, Stripe refunds/cancel via billing-admin-port | 4 |
| FR-ADM-04 | GDPR export & erasure from admin | Admin export/erasure routes with step-up + two-person approval, profile gdpr-orchestrator, erasure ledger in the audit bucket, `gdpr-exports` bucket; long operations return 202 with an outcome record and sweeper (ADR-0029, ADR-0032) | 4, 7 |
| FR-ADM-05 | System health & cost monitoring in admin | admin-monitoring (GetMetricData/DescribeAlarms cached), daily Cost Explorer snapshot, AI spend counter, monthly dynamic cap, unit-cost and sustainability KPIs, availability SLI in the health view (ADR-0030, ADR-0040) | 10 |
| FR-ADM-06 | Feature flags & per-module maintenance mode without redeploy | AWS AppConfig `feature-flags` (deploy-specific monitor) and `ai-limits` (tutor/grading only, unmonitored `prod-emergency`); server-side maintenance in SSM `/qmath/{env}/maintenance/{module}` (no rollback), `503 MAINTENANCE` middleware, `/config/client.json` republish for the UI (ADR-0030) | 1, 10 |
| FR-ADM-07 | Bilingual CMS: courses, lessons, visualizations, exam questions; Markdown, LaTeX, widgets; draft/review/published; versioning | Content module: DynamoDB versioned docs per locale, draft/review/approved/published with reviewer ≠ author, `content-assets` presigned uploads, asynchronous publisher via `content-publish-q` (202 + job ID) → S3 bundles incl. `{locale}/catalog.json` and course outlines, `@qmath/render` sanitiser, widget registry (ADR-0032, ADR-0034) | 5 |

## Functional — Learning & AI tutor (FR-LRN / FR-AI)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-LRN-01 | Structured authored courses (not AI-generated) as source of truth | CMS-authored content published as immutable JSON bundles on S3 `content-published` via CloudFront (ADR-0012) | 5 |
| FR-LRN-02 | Browser-side interactive graphs/3D/animations; no server-side viz compute | Static widget bundles (KaTeX, three.js/D3) in SPA, CloudFront delivery, no server-side compute | 5 |
| FR-AI-01 | Contextual AI tutor (Claude via Bedrock, EU) using active lesson/exercise; LaTeX output | Tutor REST API streaming + `tutor-stream` Lambda (125 s), Bedrock Claude via EU profile, tutor context packs from S3 (in-memory cache), pipeline pre-flight → guardrail → reserve → route, golden-set CI gate, weekly sampled LLM-judge + output guardrail, `promptVersion`, SSE + KaTeX rendering (ADR-0006, ADR-0016, ADR-0035, ADR-0036) | 6 |
| FR-AI-02 | Daily/monthly AI quotas per tier | Tutor table per-user daily/monthly counters (TransactWriteItems reservation, conflicts retried then `503 TUTOR_BUSY`), AppConfig `ai-limits` tier quotas (paid deep 50/month), per-user monthly spend soft caps, tier projection from `subscription.changed`, Bedrock quota register (ADR-0015, ADR-0035) | 6 |
| FR-AI-03 | Route simple questions to cheaper models | Heuristic router + Nova Micro classifier (on anonymised text, after guardrail and reservation), routes R1/R2 Haiku 5.5, R3 Sonnet 5.5, application inference profiles, per-cache-point toggles (ADR-0014, ADR-0035) | 6 |
| FR-AI-04 | Global monthly AI spending cap | **Dynamic** global cap (≤ USD 120) = Σ free/paid pool items in the tutor table (no `G#…#TOTAL` item), recalculated monthly from non-AI actuals; per-pool and global degradation ladders; Budgets (Bedrock + Marketplace, 1.1 × cap) + deny action; `ai.spend.threshold.crossed`; AI at 100 % to business-hours Slack (ADR-0015, ADR-0030, ADR-0035, ADR-0037) | 6, 10 |
| FR-AI-05 | Store tutor Q&A for learning-difficulty insights, subject to privacy/retention | Scrubbed Q&A in tutor table (TTL 180 d), text-free `tutor.question.answered` → adaptive and analytics, invocation logging off in prod | 6, 8 |

## Functional — Adaptive learning & analytics (FR-ADP / FR-ANL)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-ADP-01 | Student profile: strengths, weaknesses, habits, interactions, time, achievements, scores, attempts | Adaptive module (`adaptive` table: mastery, exam summaries, habits) fed by events; analytics lake for interactions | 5, 7 |
| FR-ADP-02 | Adaptive learning paths, questions, exam practice, recommendations | adaptive-engine recommendations, `POST /adaptive/v1/practice-sets` → exams, `profile.mastery.updated` | 5 |
| FR-ADP-03 | Smart dashboard: progress, strengths/weaknesses, habits, "study next" | `GET /adaptive/v1/dashboard` precomputed `SUMMARY` read model, SPA dashboard | 5 |
| FR-ANL-01 | Async independent tracking pipeline; failures can't interrupt learning | Analytics HTTP API + `analytics-ingest` (reserved cap 30) → Firehose, fire-and-forget client, separate module (ADR-0013) | 8 |
| FR-ANL-02 | Non-essential tracking requires consent | Consent ledger in profile, `user.consent.changed` → analytics consent cache, ingest/transform drop non-consented categories | 8 |
| FR-ANL-03 | Product owners analyze consented interaction data | Firehose → Parquet raw → Iceberg curated/aggregate, Glue catalog, Athena `product-analytics` workgroup, Identity Center `QmathAnalyst` | 8 |

## Functional — Exams (FR-EXM)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-EXM-01 | Timed practice exams, auto-submitted | exams-api, EventBridge Scheduler `at()` auto-submit → SQS → exams-autosubmit, conditional writes (ADR-0017) | 5 |
| FR-EXM-02 | Randomized questions & numeric parameters | exams question-bank projection (from `content.published`), seeded PRNG parameters stored per attempt | 5 |
| FR-EXM-03 | Auto-grade MC, T/F, numeric (tolerance+units), symbolic (SymPy equivalence) | In-process MC/TF/numeric grading; `exams-grader-symbolic` Python 3.13 SymPy Lambda — asynchronous via `exams-symbolic-q` on exam submit (`PARTIAL`), synchronous for single exercises within the timeout-budget rule (`GRADING_DEFERRED` on timeout) (ADR-0032) | 5 |
| FR-EXM-04 | AI grading of step-by-step/free-text with step feedback; counts against AI quota | `ai.grading.requested` → SQS → `tutor-ai-grader` (Bedrock Haiku → Sonnet), quota-counted, `ai.grading.completed` with `promptVersion`; grades **provisional** until the calibration gate (≥ 200 labelled items per course and locale, 90 % within ±10 %), named grader role with 5-working-day SLA, guardrail intervention → `NEEDS_REVIEW`; grading P95 < 2 h at deadlines (ADR-0032, ADR-0035, ADR-0036) | 5, 6, 7 |
| FR-EXM-05 | Exam results feed student profile | `exam.graded` (outbox with bounded retries, S3 failure destination, `publishedAt` + hourly sweeper) → adaptive, gamification, planner, analytics; provisional AI grades excluded from pass/fail and mastery until calibrated (ADR-0033, ADR-0036) | 5, 7 |

## Functional — Planning & gamification (FR-PLN / FR-GAM)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-PLN-01 | Study planner: deadlines, exam dates, to-dos | Planner HTTP API + `planner` table (tasks, deadlines, exam dates) | 5 |
| FR-PLN-02 | Email (SES) and in-app reminders | EventBridge Scheduler reminders → `planner.reminder.due` → notifications (SES + in-app inbox table) | 5, 7 |
| FR-PLN-03 | iCal feed for Google/Outlook/Apple | `GET /api/planner/v1/ical/{token}.ics` (hashed token GSI), CloudFront 15 min cache, WAF `rl-ical` | 3, 5 |
| FR-PLN-04 | Habit chains & progress indicators | Planner `DAY#`/`STREAK` items from learning events, `study.streak.updated`, `GET /planner/v1/habits` | 5 |
| FR-GAM-01 | City-building gamification driven by study events | Gamification module (`gamification` table, idempotent ledger) consuming learning events, `achievement.unlocked`, `city.level.changed` | 5, 7 |

## Data collection & privacy (PRV)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| PRV-01 | Purpose-limited collection; opt-in consent banner; withdrawal any time | Consent banner + `PUT /profile/v1/me/consent`, append-only `CONSENTLOG#`, `user.consent.changed`; client telemetry limited to essential technical events without PII; **DPIA + DPO sign-off is a launch gate** (ADR-0037, ADR-0040) | 4, 8 |
| PRV-02 | Consented device/browser signals; skip unsupported | Analytics `deviceSignals` category gated by consent, client skips unsupported signals, Permissions-Policy headers; device signals covered by the DPIA launch gate (ADR-0037) | 8 |
| PRV-03 | Pseudonymized analytics, IDs separated from PII | `qmathUserId` from the profile `IDMAP` as the only internal key (`sub` only in `IDMAP#`, CI-checked); isolated `pseudonym` table keyed on `qmathUserId` (random UUID, no reverse index, CMK `qmath-pseudo`), ingest/transform swap `qmathUserId → pseudoId` (ADR-0013, ADR-0026, ADR-0028) | 8, 9 |
| PRV-04 | Retention periods; aggregate then delete raw events | Retention schedule: DynamoDB TTL, S3 lifecycle (raw 30 d; every bucket incl. `backups`, `web-releases`, `edge-logs`, `athena-results`, `canary` in the inventory), Iceberg retention job, log retention Aspect, retention-sweep cron; erasure-ledger objects ≈ 100 d (DPO sign-off) (ADR-0019, ADR-0029, ADR-0039) | 8, 9 |
| PRV-05 | Student data access, export, erasure | Export/erasure choreography (`user.export.requested`, `user.deleted`, `gdpr.*`), `PrivacyParticipant` construct, `gdpr-exports` bucket; **erasure ledger** `erasure-ledger/{qmathUserId}` in the audit Object Lock bucket written before `AdminDeleteUser`, `privacy-ledger-replay` before any restore cut-over or archive replay (tables, S3 prefixes, RB-11 Cognito users); breach runbook RB-12 with IMY notification ≤ 72 h (ADR-0029, ADR-0037, ADR-0039) | 7, 9 |
| PRV-06 | Card data only at payment provider | Stripe hosted Checkout/Portal (SAQ-A), billing table stores Stripe IDs only, restricted Stripe key in Secrets Manager | 5 |
| PRV-07 | EU residency for storage, processing and AI inference | eu-north-1 stores, Bedrock `eu.` profiles only, `scp-bedrock-eu-only` as an allow-list, SCP/RCP/IAM boundary denies (RCP with scoped federation exemptions), invocation logging off; cross-region EU inference covered by the DPIA (ADR-0002, ADR-0035, ADR-0037, ADR-0038) | 2, 6 |

## Non-functional (NFR)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| NFR-01 | Independently deployable modules: auth, content, tutor, exams, analytics, planner, notifications, admin | One HTTP/REST API, Lambda set, DynamoDB table and Data/Svc CDK stacks per module; GitHub Actions per-module matrix deploys (ADR-0005, ADR-0023) | 1, 2 |
| NFR-02 | Failure isolation (tutor outage ≠ lessons/exams outage) | Per-module APIs/tables/queues/DLQs, reserved concurrency, circuit breakers, static content bundles, async AI and symbolic grading on exam submit, timeout-budget Aspect, outbox sweeper, SPA degradation via `client.json` (ADR-0032, ADR-0033) | 1, 7 |
| NFR-03 | Well-defined APIs + async events; future teacher dashboards, licences, languages, native apps | contracts/api.md (OpenAPI per module), EventBridge bus + schema registry + contracts/events.md, tenant-ready keys and claims (ADR-0009) | 7 |
| NFR-04 | Serverless / pay-per-use; minimal idle cost | Lambda/API GW/DynamoDB on-demand/SQS/Firehose/Athena, no VPC/NAT/ALB, Free/Pro CloudFront plans (ADR-0003) | 1, 10 |
| NFR-05 | Independent scaling per module | Independent APIs and route throttles, on-demand tables, per-module concurrency and ESM MaximumConcurrency (grading concurrency as an AppConfig knob), Bedrock TPM/RPM sized per route in the quota register, exam-deadline k6 spike test (10× peak) in the ORR (ADR-0031, ADR-0035, ADR-0040) | 1 |
| NFR-06 | HTTPS, encryption at rest/in transit, least-privilege IAM, managed secrets, WAF, rate limiting | CloudFront TLS 1.2+, WAF per plane (+ regional WAF on the student pool), **origin enforcement**: route-level throttles on every `public` route + cached Lambda REQUEST authorizer on `x-qmath-origin` (student), origin mTLS (admin); JWT authorizers requiring `qm:uid`; HttpOnly refresh-token cookie via token handler; KMS CMKs per data class (dev included); Secrets Manager; one IAM role per function + boundaries; RCP federation exemptions; Lambda code signing; STRIDE per module and external penetration test; CSPM in prod, management and security; forensic CloudTrail data events; security findings routed to `alarms-critical`; RB-12/13/14 (ADR-0021, ADR-0028, ADR-0031, ADR-0037, ADR-0038, ADR-0040) | 3, 4 |
| NFR-07 | Mandatory admin MFA + admin audit logs | Admin pool MFA required, Object Lock COMPLIANCE audit bucket in security account, fail-closed BFF audit writes, alarms on admin-pool user/group/MFA changes, quarterly access review recorded in the audit bucket (ADR-0018, ADR-0037) | 2, 4 |
| NFR-08 | Network segmentation where applicable, cost-aware | Account (5 accounts incl. `qmath-recovery`) + plane (student/admin) + IAM segmentation; no VPC by decision with documented trigger; origin enforcement instead of network isolation (ADR-0003, ADR-0031, ADR-0039) | 2, 3 |
| NFR-09 | Observability: errors, latency, uptime, AWS cost, AI tokens; dashboards and alarms | CloudWatch Logs/EMF metrics (≈ 60 series, CI-tested)/per-module alarms (≤ 60)/dashboards, X-Ray, Route 53 checks (`/health.json`, profile, billing), Synthetics canary, **SLOs** (API p95, exercise check, exam submit, tutor TTFT, AI grading, 99.5 % availability) with burn-rate alarms and a monthly SLI, business-KPI alarm, client error and Web Vitals beacon, queue-age and `IteratorAge` alarms, per-Region paging with re-page, AI token and cache-hit metrics, Budgets, Cost Anomaly Detection, unit-cost KPIs (ADR-0022, ADR-0030, ADR-0033, ADR-0040) | 10 |
| NFR-10 | Maintainability; maintenance tooling only for authorized devs/admins with MFA | **Maintenance plan** (README §14.7: Renovate weekly, monthly patch, runtime upgrade ≥ 6 months before deprecation on `nodejs24.x`, quarterly model/Power-Tuning review, 90-day secret rotation, yearly admin mTLS rotation, quarterly restore drill, yearly RB-11/RB-15/ORR, named owners); runbook and playbook catalogue RB-01..15 / PB-01..06 (README §14.6) with alarm-to-runbook links enforced by a CDK Aspect; post-incident template; `aws.health` rule; Identity Center MFA permission sets, SSM Automation runbooks via `prod-ops` environment + `aws:approve`, break-glass users, docs/ADRs (ADR-0027, ADR-0040) | 2, 4 |
| NFR-11 | IaC (CDK), automated CI/CD, separate dev and prod | AWS CDK TypeScript monorepo, GitHub Actions OIDC (RCP federation exemption), dev/prod accounts (lean dev, ADR-0030), manual prod approval, CodeDeploy canary with `AfterAllowTraffic` smoke suite, quarterly rollback rehearsal, exam-deadline freeze, Lambda code signing, SPA automatic re-sync rollback, cfn-guard runtime pinning (ADR-0023, ADR-0030, ADR-0038, ADR-0040) | 2 |
| NFR-12 | Daily backups, recovery process within one working day | DynamoDB PITR, AWS Backup daily + monthly (Tier A, incremental, advanced features) with LAG copy in security account, Backup/Copy FAILED alarms and `LastBackupAgeHours`; hardened RB-01 with erasure-ledger replay; **`qmath-recovery` account + MPA + RB-15** platform rebuild (yearly LAG restore drill); RB-11 from the profile table filtered by the ledger, **identity RPO 24 h** (README §12.1) (ADR-0020, ADR-0029, ADR-0033, ADR-0039) | 9 |

## v1.1 components and ADRs → requirements

| ADR | Component / decision | Requirements |
|---|---|---|
| ADR-0028 | `qm:uid` only from profile `IDMAP` (pre-token trigger, fail-closed); `qmathUserId` pseudonyms; `sub` removed from privacy stores | FR-AUTH-01/02, PRV-03, PRV-05, NFR-06 |
| ADR-0029 | Erasure ledger in the audit Object Lock bucket; `privacy-ledger-replay` | FR-AUTH-04, FR-ADM-04, PRV-04, PRV-05, NFR-12, C-07 |
| ADR-0030 | Per-module alarms, scoped AppConfig + SSM maintenance flag, dynamic AI cap, lean dev | C-06, FR-AI-04, FR-ADM-06, NFR-04, NFR-09, NFR-11 |
| ADR-0031 | Route throttles + origin authorizer (student), origin mTLS (admin), health check on `/health.json` | NFR-06, NFR-08, FR-ADM-01, C-07 |
| ADR-0032 | Async symbolic grading, `content-publish-q`, timeout-budget Aspect | FR-EXM-03, FR-EXM-04, FR-ADM-07, NFR-02 |
| ADR-0033 | Outbox relay hardening, sweeper, queue-age and `IteratorAge` alarms, cron failure destinations, backup freshness | FR-EXM-05, NFR-02, NFR-09, NFR-12 |
| ADR-0034 | Static catalogue/outline/plan bundles, no API edge caching on Pro, Pro S3 credit | C-04, C-06, FR-ADM-07, FR-LRN-01 |
| ADR-0035 | AI accounting v2 (no global item, conflict handling, per-pool ladder, spend soft caps, deep 50), cache toggles, quota register, pipeline order, Bedrock allow-list SCP | FR-AI-01..04, C-05, C-08, NFR-05, PRV-07 |
| ADR-0036 | Golden set + sampled evaluation, `promptVersion`, calibration gate, human grader role | FR-AI-01, FR-AI-05, FR-EXM-04, FR-EXM-05 |
| ADR-0037 | Breach response RB-12/13/14, forensic data events, security finding routing, CSPM in security, admin identity lifecycle, STRIDE + pen test, **DPIA launch gate** | PRV-01..07, NFR-06, NFR-07, FR-ADM-02 |
| ADR-0038 | Cognito WAF, same-origin token handler, RCP federation exemptions | FR-AUTH-01..03, NFR-06, NFR-11, PRV-07 |
| ADR-0039 | `qmath-recovery` account + MPA, RB-15, hardened RB-01, RB-11 from profile table (identity RPO 24 h), backup tiers, data inventory | C-07, NFR-12, NFR-08, PRV-04, PRV-05 |
| ADR-0040 | Per-Region paging, SEV scheme + re-page, runbook/playbook catalogue, **SLOs**, **ORR**, delivery safety, code signing, client telemetry, **maintenance plan** | NFR-09, NFR-10, NFR-11, C-07, NFR-05, NFR-02 |
| cost-estimate.md v2 | Verified prices (Price List API, 2026-12-02), v1.0 vs v1.1 at 1k, dynamic cap worked example, exam-month scenario | C-06, C-05 |

## Open launch gates

Launch is blocked until each gate is closed and recorded in `docs/runbooks/orr.md` (ADR-0040).

| # | Gate | Owner | Source | Traces to |
|---|---|---|---|---|
| G-1 | **DPIA completed and DPO sign-off** on README §17 Q8–Q15 (profiling, device signals, AI tutor and grading, minors 13–17, EU cross-region inference, Anthropic's role, WAF logs in us-east-1, Art. 22 position, erasure-ledger retention, lawful basis for Q&A quality review) | PO + DPO | ADR-0037, ADR-0029, ADR-0036 | PRV-01..07 |
| G-2 | **External penetration test** (identity flows, token handler, admin plane incl. mTLS) passed, findings closed or accepted; STRIDE pass per module | Platform owner | ADR-0037 | NFR-06, NFR-07 |
| G-3 | **Operational Readiness Review** signed: roster named, both paging paths fired end to end, SMS sandbox exited, RB-01/02/06/08 + break-glass + canary rollback rehearsed, Lambda and Bedrock quotas granted, exam-deadline k6 spike test (10× peak) passed, Power Tuning on the 6 hot functions, AWS Support tier chosen | Platform owner, PO sponsor | ADR-0040 | NFR-09, NFR-10, NFR-05, C-07 |
| G-4 | **AI grading calibration gate**: until ≥ 200 human-labelled items per course and locale with ≥ 90 % within ±10 %, AI grades launch as *provisional* only (excluded from pass/fail and mastery) | PO + content lead | ADR-0036 | FR-EXM-04, FR-EXM-05 |
| G-5 | **Human reviewer staffing**: named grader role (teacher/TA pool) with 5-working-day SLA and queue-age alarm | PO | ADR-0036 | FR-EXM-04 |
| G-6 | Cost baseline committed: AppConfig receipts measured in dev for one week, alarm-metric count ≤ 60 (prod) / ≤ 10 (dev) checked in CI, cost allocation tags activated, first dynamic cap published | Platform owner | ADR-0030, cost-estimate.md §3.5 | C-06 |

## Coverage check

All 62 requirement IDs in this matrix (C-01..09, FR-AUTH-01..04, FR-ADM-01..07, FR-LRN-01..02, FR-AI-01..05, FR-ADP-01..03, FR-ANL-01..03, FR-EXM-01..05, FR-PLN-01..04, FR-GAM-01, PRV-01..07, NFR-01..12) map to at least one AWS component and diagram page. Every SRS bullet in `SRS.md` §1 (business and scope), §2.1–2.5, §3 and §4 is covered by one of these IDs; the SRS "Vercel" allowance is unused by decision (no Vercel component). Re-run this check whenever an ADR adds or removes a component.

