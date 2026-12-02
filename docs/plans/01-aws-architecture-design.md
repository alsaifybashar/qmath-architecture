# Plan: AWS architecture design for the math-learning platform

## Context

`SRS.md` is the only file in the repo; nothing is built. The SRS asks for a cheap, secure, decoupled AWS architecture in eu-north-1 for a B2C math-learning site (<1k students in year 1, ~10k by year 3, USD 200–300/month, 99.5% best effort, EN + SV, web only).

Three research agents used the AWS plugin skills (serverless, auth, networking, database, Bedrock, messaging, storage, CDK, IAM, security, observability, billing, deployment) plus vendor docs, and a fourth reviewed the combined draft for contradictions. This plan records the resulting target architecture and how we turn it into written design documents, verify the risky parts, and then build.

The `aws-mcp` server did not connect (`uvx` missing), so nothing was checked against a live AWS account. Prices and some eu-north-1 availability facts are unverified; Phase 0 exists to settle them.

**What approving this plan does:** I write the design documents in step 1 into the repo. Steps 2–3 (spikes and build) are the roadmap those documents describe, and each needs its own go-ahead.

## Target architecture

### Modules (each = own CDK stack, own API, own DynamoDB table(s), own failure domain)

| Module | Owns | SRS requirement |
|---|---|---|
| users/auth | Cognito pools, profile, consent record, uid↔pid mapping (only PII table) | Login, MFA, account deletion |
| content | Lessons, widgets, versions, draft/review/published, publishing | Learn a part of a course; CMS |
| tutor (AI) | Chat, quotas, global AI cap, async free-text grading | Ask questions; AI-graded answers |
| exams | Question bank, attempts, timer, SymPy grader | Simulated exams |
| tracking | Consent-gated event ingest → S3 → Athena | Behavioural + technical data collection |
| profile | Learner profile, streaks (habit chain), insights, recommendations | Profile, chain, insights |
| planner | Deadlines, exam periods, to-dos, iCal feed | Planning space |
| notifications | Email (SES) + in-app | Reminders |
| billing | Stripe webhook, entitlements | Freemium + subscription |
| admin | Admin API, audit log, flags, health/cost snapshot, GDPR export/erasure | IT-admin platform |

### Decisions

- **Accounts:** AWS Organizations with management, dev and prod accounts; IAM Identity Center with MFA. One SCP limits regions to eu-north-1, us-east-1 (ACM/WAF/Budgets only), and every EU region the Bedrock EU profiles route to; it denies `global.*` inference profiles.
- **Frontend:** Next.js static export on S3 + CloudFront, `/en` and `/sv` routes, SPA-shell rewrite for lesson deep links. No Vercel (not cheaper; Hobby forbids commercial use). Separate `admin-web` on its own distribution and domain.
- **Edge:** three CloudFront behaviours only: `*` (site), `/content/*` (published free lessons + media), `/api/*`. A CloudFront Function with a KeyValueStore maps `/api/<module>` to that module's origin, so modules register themselves and stay independent. WAF managed rules + rate limiting. Pricing: flat-rate Pro plan (USD 15) if the account is eligible, otherwise pay-as-you-go (~USD 10–12 at 1k); move to pay-as-you-go at ~8M requests/month.
- **Auth:** two Cognito pools, Essentials tier (10k MAU free). Students: email + password, Google, Apple, Microsoft (OIDC), optional TOTP, account linking via pre-sign-up trigger, `pid` added as a token claim. Admins: no self sign-up, TOTP required. Access tokens ≤15 min so suspension takes effect. Managed login unless it lacks Swedish.
- **APIs:** one API Gateway HTTP API per module with a JWT authorizer; every function also verifies auth, because the API endpoints are reachable without CloudFront.
- **Compute:** Lambda arm64, Node.js/TypeScript; the grader is Python + SymPy with a whitelisted expression parser (never `sympify` on raw input), size/depth caps, hard timeout, and a role with no data access.
- **Data:** DynamoDB on-demand, one table per module, PITR on all prod tables, daily AWS Backup for users/content/exams, nightly Cognito export. S3 for lesson bodies and media.
- **Content publishing:** publish writes immutable `content/{locale}/{id}/v{n}.json` plus a short-TTL manifest; the site fetches at runtime, so no rebuild. Free lessons are served from CloudFront; premium lessons go through the content API with an entitlement check. Admin preview uses the same `packages/lesson-renderer` as the student site.
- **AI tutor:** Bedrock EU inference profiles from eu-north-1: Claude Haiku 5.5 by default, Claude Sonnet 5.5 for escalation and step-by-step grading. Low effort, `maxTokens` always set, refusals handled, LLM markdown sanitised. Current lesson JSON in the prompt with prompt caching; no vector store, no Guardrails at launch. Streaming via API Gateway REST API response streaming with a Cognito authorizer.
- **AI cost control:** per-user daily/monthly DynamoDB counters (starting point: free 5/day and 30/month Haiku only; paid 40/day and 300/month incl. 10–15 Sonnet). Global monthly cap metered in the app: 80% → Haiku only, 100% → tutor off by flag. Backstop: account-total AWS Budget (Claude is billed through Marketplace) with an action denying `bedrock:InvokeModel`.
- **Exams:** server-owned deadline, conditional writes, EventBridge Scheduler one-time finalise plus finalise-on-read; parameters instantiated server-side from a seed. MCQ, numeric (with units) and symbolic answers graded immediately; free-text grading is asynchronous (`exam.freetext.submitted` → tutor → `ai.grading.completed`) so exams work when AI is down.
- **Events:** one EventBridge custom bus; each consumer gets rule → SQS → Lambda with a DLQ and alarm. Versioned schemas in `packages/shared-contracts`, no PII in events.
- **Entitlements:** Stripe Checkout + Billing + Customer Portal + Stripe Tax. Webhook Lambda (signature check, idempotency by event id) emits `billing.entitlement.changed.v1`; content, tutor and exams keep local copies and never call billing. Nightly reconcile against Stripe.
- **Tracking:** browser batches → tracking API → Lambda (authoritative consent check against its own pid-keyed copy) → Firehose → S3 gzip JSON lines → nightly Athena job writes Parquet aggregates into the profile table. Raw events expire after 30 days.
- **Profile, streaks, insights:** streaks come from essential domain events (`lesson.completed`, `exam.submitted`), so they work without tracking consent; day boundary uses the student's time zone. Recommendations are rule-based from profile aggregates.
- **GDPR:** consent has separate `behavioural` and `device` categories; withdrawal purges consent-derived aggregates. Erasure is an orchestrated `user.erasure.requested` with per-module acknowledgement, covering chat text, Cognito export, backups and Stripe. PITR keeps deleted rows up to 35 days (stated in the privacy notice).
- **Planner/notifications:** SES in eu-north-1 (DKIM, custom MAIL FROM, bounce handling); 15-minute sweep Lambda for reminders; iCal feed as a no-auth planner route with a hashed random token.
- **Config:** SSM Parameter Store SecureString for secrets; feature flags and maintenance mode in a DynamoDB table plus a public `flags.json` so the banner works when APIs are down.
- **Security baseline:** CloudTrail, GuardDuty, IAM Access Analyzer, one role per Lambda, cdk-nag in CI. Security Hub, Config, Inspector deferred; Macie skipped.
- **Observability:** structured logs with retention set in code, EMF metrics, a few alarms per module → SNS → email. Admin dashboard reads a daily snapshot (Cost Explorer, CloudWatch, AI token counters).
- **IaC/CI:** CDK TypeScript monorepo (`infra/lib/foundation/*`, `infra/lib/modules/*`, `services/<module>`, `web/`, `admin-web/`, `packages/*`). Cross-stack values through SSM parameters, no CloudFormation exports. GitHub Actions with OIDC, path-filtered per module, dev → manual approval → prod.

### Estimated monthly cost (USD, unverified until Phase 0)

| Line | 1k students | 10k students |
|---|---|---|
| CloudFront + WAF | 10–15 | 15–45 |
| Cognito, Route 53 | 2 | 2 |
| API Gateway + Lambda | 1–3 | 10–25 |
| DynamoDB + backups | 2–5 | 15–30 |
| Tracking, events, SES | 2–3 | 10–18 |
| CloudWatch, GuardDuty, Cost Explorer | 8–21 | 38–75 |
| Bedrock (with quotas) | 25–40 | 120–180 |
| Dev account | 5–15 | 10–20 |
| **Total** | **55–105** | **220–395** |

Within budget at launch. Stress case at 10k (loose quotas, heavy Sonnet use) is USD 400–1,100, so AI quotas are the main cost lever.

## Steps

### 1. Write the design documents (this plan's deliverable)

Create under `docs/architecture/`, with Mermaid diagrams:

- `00-overview.md` — constraints, decisions summary, SRS-to-module traceability matrix
- `01-context.md`, `02-containers.md` — C4 context and container diagrams
- `03-module-catalogue.md` — per module: API, tables, events, failure behaviour
- `04-event-catalogue.md` — event names, schemas, versioning
- `05-edge-and-routing.md`, `06-identity.md`, `07-data-model.md`
- `08-privacy-gdpr.md` — consent, pseudonymisation, retention, export/erasure sequences
- `09-ai-tutor.md`, `10-exams.md`, `11-content-publishing.md`, `12-billing-entitlements.md`
- `13-observability-cost.md`, `14-security-baseline.md`, `15-cicd-environments.md`, `16-dr-runbook.md`
- `adr/` — one short ADR per decision: static export vs Vercel; edge pricing plan; CloudFront router; REST streaming; DynamoDB per module; flags table; Stripe webhook; consent enforcement point; entitlement copies; async AI grading; model choice; no Guardrails; erasure and backup retention

Also add the unverified-facts list to `00-overview.md` so Phase 0 has a checklist.

### 2. Phase 0 — verification spikes (needs an AWS account; ordered by risk)

1. Bedrock from eu-north-1: EU profiles for both models, real token/thinking usage on 20 sample questions, prompt-cache thresholds, SCP region list
2. REST API response streaming through CloudFront with a Cognito authorizer
3. CloudFront Function origin routing; flat-rate plan eligibility in an Organizations member account
4. Cognito: Google/Apple/Microsoft sign-in, account linking, Swedish managed login, `pid` claim
5. SymPy grader: cold start, package size, adversarial inputs, timeout
6. Runtime-fetched lessons on a static export: deep links, KaTeX, widgets
7. Stripe: webhook → entitlement event, Stripe Tax, refunds
8. SES sandbox exit; PITR/Backup restore drill

Each spike ends by updating its ADR (confirmed or changed).

### 3. Build roadmap

| Phase | Scope | Demonstrable result |
|---|---|---|
| 1 | Foundation: org, SCP, CDK, CI, edge + router, bus, flags, alarms, budgets | "Hello" module deploys dev → approval → prod |
| 2 | Thin slice: email sign-up, one EN/SV lesson with a widget, streak | Student learns and sees the chain |
| 3 | Content module, admin-web CMS, admin pool, audit log, social login | Author publishes without a deploy |
| 4 | Billing + entitlements | Upgrade unlocks premium; refund reverts |
| 5 | AI tutor: streaming, quotas, cap, kill switch | Grounded answers; turning AI off leaves lessons working |
| 6 | Exams: pool, timer, SymPy, async AI grading | Timed exam auto-submits and is graded |
| 7 | Consent, tracking, profile, insights | Opt-in changes what is collected; recommendations appear |
| 8 | Planner + notifications | Reminder email arrives; calendar subscribes |
| 9 | Admin ops: export/erasure, health/cost dashboard, restore drill, load test | Launch readiness |

## Verification

- **Design docs:** every SRS bullet maps to a module in the traceability matrix; Mermaid diagrams render (validate with the Mermaid tool); each decision above has an ADR.
- **Phase 0:** each spike has a written pass/fail result and measured numbers (tokens per question, cold start, request counts) replacing the unverified cost lines.
- **Each build phase:** `cdk synth` + cdk-nag clean, deploy to dev, run the phase's demo scenario end to end, and confirm independence by disabling one module's flag and checking the others still work.
- **Before launch:** restore drill from PITR, erasure request traced through every module, load test at 10k-student traffic against the cost table.
