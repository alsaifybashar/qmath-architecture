# Plan: connection design and draw.io diagrams for the math-learning platform on AWS

## Context

`SRS.md` is the only file in the repo; nothing is built. Earlier in this session, three research agents (using the AWS plugin skills) and one review agent produced a target architecture for the SRS: a serverless, modular design in eu-north-1 costing an estimated USD 55–105/month at 1k students.

This plan takes that architecture one level deeper, as requested:

1. Decide **which parts connect to which, and how** (protocol, authentication, sync or async, permissions, what happens on failure).
2. Have **specialised agents write** that connection design, and **separate agents verify** it against the AWS plugin skills.
3. When verified, **draw the full design in draw.io**.

The `aws-mcp` server is not connected (`uvx` missing), so verification uses the AWS plugin skills and vendor docs, not a live account. Anything a verifier cannot confirm is marked "unverified" in the output rather than assumed.

## Baseline architecture (already decided, input to this work)

- **Modules**, each with its own CDK stack, API, DynamoDB table(s) and failure domain: users/auth, content, tutor (AI), exams, tracking, profile (streaks, insights), planner, notifications, billing, admin.
- **Edge:** S3 + CloudFront static Next.js site (`/en`, `/sv`); three behaviours (`*`, `/content/*`, `/api/*`); a CloudFront Function + KeyValueStore routes `/api/<module>` to that module's API; WAF. Separate distribution and domain for `admin-web`.
- **Identity:** two Cognito pools (students: email, Google, Apple, Microsoft, optional TOTP; admins: TOTP required).
- **APIs/compute:** one API Gateway HTTP API per module with JWT authorizer; Lambda arm64 (Node.js; Python + SymPy for grading). Tutor streams through an API Gateway REST API.
- **Data:** DynamoDB on-demand per module; S3 for lesson bodies, media and raw events.
- **AI:** Bedrock EU inference profiles (Claude Haiku 5.5 default, Sonnet 5.5 for escalation and grading), per-user quotas and a global cap.
- **Integration:** one EventBridge bus; rule → SQS → Lambda per consumer, with DLQs. EventBridge Scheduler for exam deadlines and the reminder sweep.
- **Tracking:** API → Lambda (consent gate) → Firehose → S3 → Athena → profile table.
- **Payments/email:** Stripe webhook Lambda; SES.
- **Ops:** Organizations (management, dev, prod), GitHub Actions OIDC → CDK, CloudWatch, CloudTrail, GuardDuty, Budgets.

## Draft connection inventory (starting point for the agents)

Sync = caller waits. Async = via bus, queue or stream.

| # | From → To | How | Type |
|---|---|---|---|
| E1 | Browser → CloudFront | HTTPS, WAF | sync |
| E2 | CloudFront → S3 site / content buckets | Origin access control (OAC) | sync |
| E3 | CloudFront `/api/*` → module API | CloudFront Function + KeyValueStore origin routing | sync |
| E4 | Admin browser → admin CloudFront → admin API | HTTPS, WAF, admin pool JWT | sync |
| I1 | Browser → Cognito student pool | OAuth code + PKCE (managed login) | sync |
| I2 | Cognito → Google / Apple / Microsoft | OIDC federation | sync |
| I3 | Cognito → users Lambda | Pre-sign-up and pre-token triggers (adds `pid` claim) | sync |
| I4 | Module API → Cognito | JWT authorizer (JWKS) | sync |
| A1 | Module API → Lambda → own DynamoDB table | Lambda proxy; one IAM role per function | sync |
| C1 | Admin API → content Lambda → DynamoDB + S3 | Draft, review, publish | sync |
| C2 | Content Lambda → S3 `/content/*` | Publish immutable JSON + manifest | sync |
| C3 | Browser → content API | Premium lesson with entitlement check | sync |
| T1 | Browser → CloudFront → REST API → tutor Lambda | Response streaming, Cognito authorizer | sync |
| T2 | Tutor Lambda → DynamoDB ai-usage | Conditional counter (quota, global cap) | sync |
| T3 | Tutor Lambda → S3 lesson JSON | Read for grounding | sync |
| T4 | Tutor Lambda → Bedrock | ConverseStream, EU inference profile | sync |
| X1 | Exams Lambda → EventBridge Scheduler → finalise Lambda | One-time schedule at deadline | async |
| X2 | Exams Lambda → grader Lambda (SymPy) | Direct invoke, no data access | sync |
| X3 | Exams → bus → tutor (free-text grading) → bus → exams | `exam.freetext.submitted` / `ai.grading.completed` | async |
| B1 | Stripe → billing webhook Lambda | HTTPS, signature check, idempotency table | sync |
| B2 | Billing → bus → content, tutor, exams | `billing.entitlement.changed` → local copies | async |
| B3 | Browser → Stripe Checkout / Customer Portal | Redirect via billing API | sync |
| V1 | Any module → EventBridge bus | `PutEvents` | async |
| V2 | Bus → rule → SQS → consumer Lambda (+ DLQ) | Per consumer | async |
| K1 | Browser → tracking API → ingest Lambda | Batched events, consent gate on `pid` | sync |
| K2 | Ingest Lambda → Firehose → S3 raw events | Direct PUT | async |
| K3 | Scheduler → Athena job Lambda → S3 → profile table | Nightly aggregates | async |
| P1 | Domain events → profile Lambda → profile / streak tables | `lesson.completed`, `exam.submitted` | async |
| P2 | Users → bus → tracking, profile | `consent.changed`, `user.erasure.requested` (+ acks) | async |
| N1 | Scheduler (15 min) → planner sweep Lambda → bus → notifications | Reminder due | async |
| N2 | Notifications Lambda → SES; SES → SNS → bounce handler | Email + bounces | async |
| N3 | Calendar client → CloudFront → planner API | iCal feed, hashed token | sync |
| D1 | Admin Lambda → flags table → S3 `flags.json` | Feature flags, maintenance mode | sync |
| D2 | Admin Lambda → audit table | Append-only | sync |
| D3 | Scheduler → snapshot Lambda → Cost Explorer, CloudWatch | Daily health/cost snapshot | async |
| O1 | GitHub Actions → IAM (OIDC) → CDK deploy | Per module, dev → prod | — |
| O2 | Lambdas → CloudWatch → alarms → SNS → email | Logs, metrics, alarms | async |
| O3 | Budgets → SNS / IAM deny on tutor role | Cost backstop | async |
| O4 | Lambdas → SSM Parameter Store | Secrets and cross-stack values | sync |

## Steps

### 1. Write the connection specification (4 specialised agents in parallel)

Each agent gets the baseline above, its slice of the inventory, and the AWS skills to load. Each writes one file under `docs/architecture/connections/`.

| Agent | Connections | Skills to load | Output file |
|---|---|---|---|
| Edge and identity | E*, I*, A1, N3 | `aws-networking`, `aws-auth`, `aws-serverless` | `01-edge-identity.md` |
| Data, events, tracking | V*, K*, P*, N1–N2, C*, D1–D2 | `aws-database`, `aws-messaging-and-streaming`, `aws-storage`, `aws-serverless` | `02-data-events.md` |
| AI, exams, billing | T*, X*, B* | `amazon-bedrock`, `aws-serverless`, `aws-iam` | `03-ai-exams-billing.md` |
| Operations | O*, D3 | `aws-cdk`, `aws-iam`, `aws-observability`, `aws-billing-and-cost-management`, `aws-deployment` | `04-operations.md` |

For every connection, the file records the same fields:

- source and target (exact AWS resource types), direction
- protocol and API call (e.g. `events:PutEvents`, `bedrock:InvokeModelWithResponseStream`)
- authentication and the IAM or resource policy needed, scoped to the resource
- sync or async; payload summary; whether it carries personal data
- limits that matter (timeouts, payload size, quotas)
- failure behaviour (retry, DLQ, what the student sees) and which other modules keep working
- any connection the agent found missing, or one it recommends removing

Then I merge the four files into `docs/architecture/connections/00-connection-matrix.md`: one table of every connection, a module-to-module dependency matrix, and a check that no module makes a synchronous call to another module (the decoupling rule in the SRS).

### 2. Verify the specification with the AWS plugins (3 fresh agents in parallel)

Verifiers are new agents with no knowledge of how the spec was written. They get the spec files and the SRS only, load the AWS skills themselves, and give each connection a verdict: **confirmed**, **wrong** (with the correction) or **unverified** (with what would settle it).

| Verifier | Checks | Skills |
|---|---|---|
| Service integration | Every connection is a supported integration with the stated limits, and works in eu-north-1 (e.g. CloudFront → REST API streaming, Scheduler → Lambda, Firehose → S3, Cognito triggers, EU inference profiles) | `aws-serverless`, `aws-networking`, `aws-messaging-and-streaming`, `amazon-bedrock`, `aws-auth`, `aws-database`, `aws-storage` |
| Permissions and data protection | Each IAM/resource policy is sufficient and least-privilege; no personal data in events or analytics; admin side isolated; consent and erasure paths complete | `aws-iam`, `aws-security` |
| Whole-design review | Quick Well-Architected review of the merged matrix across all pillars, plus SRS coverage: every SRS bullet has a path through the connections | `aws-well-architected-review`, `aws-observability`, `aws-billing-and-cost-management` |

I apply every "wrong" finding to the spec files, re-run only the affected verifier on the changed connections, and write the results to `docs/architecture/connections/05-verification-report.md` (verdict per connection, corrections made, remaining unverified items).

### 3. Draw the design in draw.io

Only after step 2 passes. Diagrams are built from the verified matrix with the draw.io tools (`get_drawio_reference` once, AWS icons through `icon=aws …` styles, `create_diagram` with hand-placed XML). Each diagram stays at about 30 shapes or fewer so it is readable, and every arrow is labelled with its connection ID from the matrix.

| File (`docs/architecture/diagrams/`) | Shows |
|---|---|
| `00-overview.drawio` | Whole platform on one page: users, edge, identity, the ten modules, bus, data stores, Bedrock, Stripe, SES |
| `01-edge-identity.drawio` | Browser → CloudFront → APIs, Cognito pools, social providers, admin path |
| `02-event-bus.drawio` | Which module publishes and consumes which event, queues and DLQs |
| `03-ai-tutor.drawio` | Streaming path, quota and cap check, Bedrock, async grading loop |
| `04-exams.drawio` | Attempt, timer, grader, AI grading hand-off |
| `05-content-publishing.drawio` | Admin CMS → draft/review/publish → S3/CloudFront, premium path |
| `06-tracking-profile.drawio` | Consent gate → Firehose → S3 → Athena → profile, streaks, insights |
| `07-billing-entitlements.drawio` | Stripe checkout, webhook, entitlement event, local copies |
| `08-planner-notifications.drawio` | Sweep, reminder event, SES, in-app, iCal feed |
| `09-accounts-cicd-ops.drawio` | Accounts, CI/CD, monitoring, budgets, backups |
| `10-sequences.drawio` | Sequence diagrams: sign-in, tutor question, exam submit, GDPR erasure |

Each diagram is shown in the conversation and saved as a `.drawio` file in the repo so it opens in draw.io desktop or web.

### 4. Check the diagrams against the matrix

One fresh agent reads the `.drawio` files and the connection matrix and reports any connection that is in the matrix but not drawn, drawn but not in the matrix, or drawn with the wrong direction or label. I fix the diagrams and list the result at the end of the verification report.

## Files created

- `docs/architecture/connections/00-connection-matrix.md`, `01`–`04` spec files, `05-verification-report.md`
- `docs/architecture/diagrams/00`–`10` `.drawio` files
- `SRS.md` is not changed

## Verification

- Every connection in the matrix has a verdict in `05-verification-report.md`; none is left as "wrong".
- The dependency matrix shows no synchronous module-to-module calls except the grader invoke (X2), which is inside the exams module.
- Every SRS bullet maps to at least one connection path (table in the verification report).
- Every `.drawio` file is well-formed XML and renders through the draw.io tool; the step 4 agent reports zero mismatches between diagrams and matrix.
- Remaining "unverified" items are listed with the live-account test that would settle each one (these become the Phase 0 spikes before building).
