# Qmath — SRS Traceability Matrix

Each SRS requirement has a stable ID. The "AWS component(s)" column was filled during Phase 2 (integration). "Diagram page" refers to `qmath-aws-architecture.drawio`: 1 System overview, 2 Accounts & environments, 3 Network & edge security, 4 Identity & authorization, 5 Learning core (content & exams), 6 AI tutor, 7 Event-driven integration, 8 Analytics pipeline, 9 Data & backup, 10 Observability & cost controls. Details: `README.md`, `adr/`. Source: `SRS.md`.

## Business & constraints (C)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| C-01 | B2C at launch; future university licences, teacher accounts, institutional SSO, multi-tenancy without redesign | Cognito student pool (same pool + future per-tenant SAML/OIDC IdPs, `qm:tenant` claim), tenant-prefixed DynamoDB keys `T#{tenant}#`, sparse class GSI (adaptive), Aurora DSQL deferred for reporting (ADR-0008, ADR-0011) | 4, 9 |
| C-02 | Freemium + paid tier (SEK 100–200/mo); subscription lifecycle; Stripe; no card data stored | Billing module: Stripe Checkout/Portal (hosted), webhook → SQS FIFO → processor, `subscription.changed` (outbox), per-module entitlement copies, CloudFront signed cookies for premium content, AI tier quotas | 5, 7 |
| C-03 | Desktop-first responsive web app; no native/PWA at launch | S3 + CloudFront SPAs (`app.`, `admin.`), CloudFront Functions SPA rewrite, Vite responsive SPA | 1, 3 |
| C-04 | English + Swedish UI and content; i18n built in | Per-locale CMS versions in DynamoDB `content`, bundles `/content/v1/{locale}/`, Cognito `locale`, bilingual SES templates, bilingual error/maintenance messages | 5 |
| C-05 | <1k students yr1, ~10k yr3, growth beyond without redesign | Serverless on-demand (Lambda, API GW, DynamoDB on-demand, SQS), per-module APIs and tables, CloudFront plan switch trigger, quota/cap formula (ADR-0004, ADR-0024) | 1, 10 |
| C-06 | Budget USD 200–300/month at launch incl. AI; minimize idle/per-user cost | Pay-per-use only, no VPC/NAT, Pro flat-rate plan, AI spend cap USD 120, Budgets + actions, Cost Anomaly Detection, cost allocation tags (cost-estimate.md, ADR-0024) | 10 |
| C-07 | 99.5% availability, daily backups, recovery within one working day | Single-region multi-AZ services, DynamoDB PITR, AWS Backup daily + LAG vault copy (security account), restore runbook RB-01, Route 53 health check + canary (ADR-0020) | 9, 10 |
| C-08 | Single region eu-north-1; EU-only AI inference fallback | Region-lock SCP (eu-north-1 + us-east-1 edge only), Bedrock `eu.` inference profiles, `scp-bedrock-eu-only` (ADR-0002) | 2, 6 |
| C-09 | Student data stored/processed in eu-north-1 | All stores in eu-north-1 (DynamoDB, S3, Cognito, Firehose/Athena), SCP + RCP data perimeter, us-east-1 limited to edge config | 2, 9 |

## Functional — Authentication & administration (FR-AUTH / FR-ADM)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-AUTH-01 | Email/password sign-up with verified email | Cognito Essentials student pool, managed login v2 `auth.qmath.<tld>`, verified email via SES, post-confirmation trigger | 4 |
| FR-AUTH-02 | Google, Microsoft, Apple sign-in | Cognito IdPs Google, SignInWithApple, Microsoft OIDC (`consumers`), pre-signup linking trigger | 4 |
| FR-AUTH-03 | Optional TOTP MFA, password reset | Cognito optional TOTP/passkey MFA, ForgotPassword via SES, refresh-token rotation | 4 |
| FR-AUTH-04 | Self-service account deletion | `DELETE /profile/v1/me` (auth_time ≤ 5 min), AdminDisableUser, 7-day Scheduler grace, `user.deleted` fan-out, gdpr-orchestrator, AdminDeleteUser last (ADR-0019) | 4, 7 |
| FR-ADM-01 | Separate admin app/domain, not reachable via student auth | Separate `admin.` CloudFront + WAF default-BLOCK IP allowlist, separate Cognito Plus admin pool, admin HTTP API on `origin-admin-api` with admin-pool-only JWT authorizer (ADR-0003, ADR-0007) | 3, 4 |
| FR-ADM-02 | Admin MFA mandatory (TOTP or passkey/hardware key), authorization, audit logging | Admin pool MFA required (passkey/TOTP), threat protection, groups + BFF permission matrix, step-up `auth_time`, synchronous S3 Object Lock audit in security account (ADR-0018) | 4 |
| FR-ADM-03 | Search/view/suspend/manage accounts, subscriptions, refunds | admin-bff → profile/billing admin ports, Cognito AdminDisableUser/GlobalSignOut, Stripe refunds/cancel via billing-admin-port | 4 |
| FR-ADM-04 | GDPR export & erasure from admin | Admin export/erasure routes with step-up + two-person approval, profile gdpr-orchestrator, `gdpr-exports` bucket | 4, 7 |
| FR-ADM-05 | System health & cost monitoring in admin | admin-monitoring (GetMetricData/DescribeAlarms cached), daily Cost Explorer snapshot, AI spend counter, dashboards | 10 |
| FR-ADM-06 | Feature flags & per-module maintenance mode without redeploy | AWS AppConfig `feature-flags` and `maintenance` profiles, Lambda extension, `503 MAINTENANCE` middleware, `/config/client.json` republish | 1, 10 |
| FR-ADM-07 | Bilingual CMS: courses, lessons, visualizations, exam questions; Markdown, LaTeX, widgets; draft/review/published; versioning | Content module: DynamoDB versioned docs per locale, draft/review/approved/published with reviewer ≠ author, `content-assets` presigned uploads, publisher → S3 bundles, `@qmath/render` sanitiser, widget registry | 5 |

## Functional — Learning & AI tutor (FR-LRN / FR-AI)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| FR-LRN-01 | Structured authored courses (not AI-generated) as source of truth | CMS-authored content published as immutable JSON bundles on S3 `content-published` via CloudFront (ADR-0012) | 5 |
| FR-LRN-02 | Browser-side interactive graphs/3D/animations; no server-side viz compute | Static widget bundles (KaTeX, three.js/D3) in SPA, CloudFront delivery, no server-side compute | 5 |
| FR-AI-01 | Contextual AI tutor (Claude via Bedrock, EU) using active lesson/exercise; LaTeX output | Tutor REST API streaming + `tutor-stream` Lambda, Bedrock Claude via EU profile, tutor context packs from S3, SSE + KaTeX rendering (ADR-0006, ADR-0016) | 6 |
| FR-AI-02 | Daily/monthly AI quotas per tier | Tutor table per-user daily/monthly counters (TransactWriteItems reservation), AppConfig `ai-limits` tier quotas, tier projection from `subscription.changed` (ADR-0015) | 6 |
| FR-AI-03 | Route simple questions to cheaper models | Heuristic router + Nova Micro classifier, routes R1/R2 Haiku 5.5, R3 Sonnet 5.5, application inference profiles (ADR-0014) | 6 |
| FR-AI-04 | Global monthly AI spending cap | Global USD 120 cap with free/paid pools in tutor table, degradation ladder, Budgets (Bedrock + Marketplace) + deny action, `ai.spend.threshold.crossed` (ADR-0015) | 6, 10 |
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
| FR-EXM-03 | Auto-grade MC, T/F, numeric (tolerance+units), symbolic (SymPy equivalence) | In-process MC/TF/numeric grading, `exams-grader-symbolic` Python 3.13 SymPy Lambda | 5 |
| FR-EXM-04 | AI grading of step-by-step/free-text with step feedback; counts against AI quota | `ai.grading.requested` → SQS → `tutor-ai-grader` (Bedrock Haiku → Sonnet), quota-counted, `ai.grading.completed` | 5, 6, 7 |
| FR-EXM-05 | Exam results feed student profile | `exam.graded` (outbox) → adaptive, gamification, planner, analytics | 5, 7 |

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
| PRV-01 | Purpose-limited collection; opt-in consent banner; withdrawal any time | Consent banner + `PUT /profile/v1/me/consent`, append-only `CONSENTLOG#`, `user.consent.changed` | 4, 8 |
| PRV-02 | Consented device/browser signals; skip unsupported | Analytics `deviceSignals` category gated by consent, client skips unsupported signals, Permissions-Policy headers | 8 |
| PRV-03 | Pseudonymized analytics, IDs separated from PII | Isolated `pseudonym` table (random UUID, no reverse index, CMK `qmath-pseudo`), ingest/transform swap `sub → pseudoId` (ADR-0013) | 8, 9 |
| PRV-04 | Retention periods; aggregate then delete raw events | Retention schedule: DynamoDB TTL, S3 lifecycle (raw 30 d), Iceberg retention job, log retention Aspect, retention-sweep cron (ADR-0019) | 8, 9 |
| PRV-05 | Student data access, export, erasure | Export/erasure choreography (`user.export.requested`, `user.deleted`, `gdpr.*`), `PrivacyParticipant` construct, `gdpr-exports` bucket, erasure ledger replay | 7, 9 |
| PRV-06 | Card data only at payment provider | Stripe hosted Checkout/Portal (SAQ-A), billing table stores Stripe IDs only, restricted Stripe key in Secrets Manager | 5 |
| PRV-07 | EU residency for storage, processing and AI inference | eu-north-1 stores, Bedrock `eu.` profiles only, SCP/RCP/IAM boundary denies, invocation logging off (ADR-0002) | 2, 6 |

## Non-functional (NFR)
| ID | Requirement | AWS component(s) | Diagram page |
|---|---|---|---|
| NFR-01 | Independently deployable modules: auth, content, tutor, exams, analytics, planner, notifications, admin | One HTTP/REST API, Lambda set, DynamoDB table and Data/Svc CDK stacks per module; GitHub Actions per-module matrix deploys (ADR-0005, ADR-0023) | 1, 2 |
| NFR-02 | Failure isolation (tutor outage ≠ lessons/exams outage) | Per-module APIs/tables/queues/DLQs, reserved concurrency, circuit breakers, static content bundles, async AI grading, SPA degradation via `client.json` | 1, 7 |
| NFR-03 | Well-defined APIs + async events; future teacher dashboards, licences, languages, native apps | contracts/api.md (OpenAPI per module), EventBridge bus + schema registry + contracts/events.md, tenant-ready keys and claims (ADR-0009) | 7 |
| NFR-04 | Serverless / pay-per-use; minimal idle cost | Lambda/API GW/DynamoDB on-demand/SQS/Firehose/Athena, no VPC/NAT/ALB, Free/Pro CloudFront plans (ADR-0003) | 1, 10 |
| NFR-05 | Independent scaling per module | Independent APIs and throttles, on-demand tables, per-module concurrency and ESM MaximumConcurrency | 1 |
| NFR-06 | HTTPS, encryption at rest/in transit, least-privilege IAM, managed secrets, WAF, rate limiting | CloudFront TLS 1.2+, WAF per plane, origin secret, JWT authorizers, KMS CMKs per data class, Secrets Manager, one IAM role per function + boundaries, throttles (ADR-0021) | 3, 4 |
| NFR-07 | Mandatory admin MFA + admin audit logs | Admin pool MFA required, Object Lock COMPLIANCE audit bucket in security account, fail-closed BFF audit writes (ADR-0018) | 2, 4 |
| NFR-08 | Network segmentation where applicable, cost-aware | Account (4 accounts) + plane (student/admin) + IAM segmentation; no VPC by decision with documented trigger (ADR-0003) | 2, 3 |
| NFR-09 | Observability: errors, latency, uptime, AWS cost, AI tokens; dashboards and alarms | CloudWatch Logs/EMF metrics/alarms/dashboards, X-Ray, Route 53 health check, Synthetics canary, AI token metrics, Budgets, Cost Anomaly Detection (ADR-0022) | 10 |
| NFR-10 | Maintainability; maintenance tooling only for authorized devs/admins with MFA | Identity Center MFA permission sets, SSM Automation runbooks via `prod-ops` environment + `aws:approve`, break-glass users, docs/ADRs | 2, 4 |
| NFR-11 | IaC (CDK), automated CI/CD, separate dev and prod | AWS CDK TypeScript monorepo, GitHub Actions OIDC, dev/prod accounts, manual prod approval, CodeDeploy canary (ADR-0023) | 2 |
| NFR-12 | Daily backups, recovery process within one working day | DynamoDB PITR, AWS Backup daily + monthly with LAG copy in security account, restore runbook RB-01 with erasure-ledger replay (ADR-0020) | 9 |
