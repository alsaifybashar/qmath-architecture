# Plan: Qmath AWS Architecture Design (multi-agent, skill-driven → `.drawio`)

## Context
`SRS.md` (only file in the repo) describes Qmath: a bilingual (EN/SV) B2C math learning platform with an AI tutor, adaptive learning, simulated exams, a study planner, gamification, an admin app with a CMS, and Stripe subscriptions. The hard limits are: <1k → 10k students, **USD 200–300/month** including AI, **eu-north-1** with EU-only AI inference, 99.5% availability, daily backups with recovery within one working day, independently deployable modules that fail independently, defense in depth, and IaC with CI/CD across dev and prod.

The goal is a complete, developer-ready AWS architecture: components, connections, communication, network, storage, security, observability and delivery. It is delivered as a multi-page `.drawio` with supporting docs. The design is split across AWS-specialist agents, each of which loads a different AWS plugin skill.

**Decisions already made:** AWS CDK (TypeScript). Both frontends hosted on AWS only (S3 + CloudFront). Deliverables are a multi-page `.drawio`, an architecture doc with ADRs, a cost estimate, and API and event contracts.

**Environment note:** the `aws-mcp` server failed to start because `uvx` is not installed. The skills still work without it. Installing `uv` (`pipx install uv`) and restarting would add live AWS docs and pricing lookups, which help the cost and Bedrock-region checks.

## Output layout (new files)
```
docs/architecture/
  qmath-aws-architecture.drawio      # main deliverable, multi-page
  README.md                          # architecture document (per-module sections)
  traceability.md                    # SRS requirement → AWS component(s) matrix
  cost-estimate.md                   # 1k / 10k students, per-service, vs budget
  contracts/api.md                   # per-module REST routes, auth, owner
  contracts/events.md                # EventBridge event catalog (source, detail-type, schema, consumers)
  adr/ADR-0001-*.md …                # one per key decision
  working/<agent>.md                 # raw specialist outputs (kept for traceability)
```

## Baseline architecture (seed given to every agent; each agent may challenge it with an ADR)
- **Accounts:** AWS Organizations with `management`, `dev` and `prod` accounts. IAM Identity Center with mandatory MFA for developers. A maintenance tooling role is reached via SSM Session Manager only.
- **Edge:** Route 53, ACM, CloudFront and WAF. The student SPA is served from S3 through OAC at `app.qmath.*`. The admin SPA uses a separate domain and a separate CloudFront distribution, with a WAF IP or geo restriction.
- **Identity:** a Cognito **student pool** (email/password, Google, Microsoft via OIDC, Apple, optional TOTP) and a separate **admin pool** (MFA required, passkey or TOTP). JWT authorizers on the APIs.
- **API/compute:** an API Gateway HTTP API, either one per module or one with per-module routes, backed by one Lambda per module, each in its own CDK stack. Modules: auth-profile, content/CMS, tutor, exams, analytics-ingest, planner, notifications, gamification, billing, admin. Rate limiting comes from WAF rate rules plus API throttling.
- **Async backbone:** an EventBridge custom bus for domain events (`lesson.completed`, `exam.graded`, `subscription.changed`, and so on). SQS with DLQs per consumer. EventBridge Scheduler handles exam auto-submit and reminders.
- **AI tutor:** Bedrock Claude through an EU cross-region inference profile. Streaming uses a Lambda response stream or WebSocket. A cheap/expensive model router, per-tier quotas and a global spend cap are tracked in DynamoDB, plus Bedrock Guardrails. Tutor failures stay isolated from lessons and exams.
- **Exams:** a grading Lambda (Python with SymPy) for deterministic answers, and async AI grading through SQS that counts against the quota.
- **Data:** DynamoDB on-demand, one table per module. Content and assets in S3 (versioned). Feature flags and maintenance mode in AppConfig. The database specialist decides whether any relational store, such as Aurora Serverless v2 scaled to zero, is justified.
- **Analytics:** a consent-gated event ingest endpoint feeds Firehose, which writes Parquet to S3. Glue Catalog and Athena on top. IDs are pseudonymized, S3 lifecycle rules handle retention, and the pipeline is fully decoupled from the learning path.
- **Billing:** Stripe webhooks go through API GW to a Lambda that publishes `subscription.changed`. No card data is stored.
- **Notifications:** SES (eu-north-1) plus an in-app notifications table. The iCal feed is a Lambda behind a tokenized URL.
- **Network:** serverless-first with no NAT Gateway. A VPC is used only if a VPC-bound resource exists, with isolated subnets and VPC endpoints.
- **Security:** KMS, Secrets Manager, CloudTrail (org trail), GuardDuty, Security Hub (cost-aware) and an admin audit log in S3 with Object Lock.
- **Ops:** CloudWatch with X-Ray, dashboards and alarms, Budgets, Cost Anomaly Detection and AI token metrics. DynamoDB PITR, AWS Backup daily, S3 versioning.
- **Delivery:** a CDK app with a stack per module. A CI/CD pipeline deploys to dev, then a manual approval gate, then prod.

## Development flow (agent orchestration)

### Phase 0 — Requirements decomposition (lead, me)
- Turn `SRS.md` into numbered requirements (FR-x and NFR-x) in `traceability.md`, with empty component columns.
- Write a shared **brief** containing the baseline above, the constraints (budget, region, availability) and the output format each agent must return: components, connections, IAM boundaries, data stores, events emitted and consumed, cost drivers, open risks and ADR candidates.

### Phase 1 — Specialist design (8 agents in parallel, each told to load its AWS skill(s) first)
| # | Agent focus | Skill(s) to load | Owns |
|---|---|---|---|
| 1 | Edge and networking | `aws-networking` | Route 53, CloudFront (student and admin), WAF rules, ACM, VPC decision, endpoints |
| 2 | Identity and access | `aws-auth`, `aws-iam` | Cognito pools and federation, admin MFA, JWT authorizers, Identity Center, per-module IAM roles, account layout |
| 3 | Compute, API and integration | `aws-serverless`, `aws-messaging-and-streaming` | Module boundaries, API Gateway routes, Lambda layout, EventBridge bus, SQS and DLQs, Scheduler, failure isolation |
| 4 | Data and storage | `aws-database`, `aws-storage` | Per-module data models and access patterns, CMS versioning, student profile, S3 buckets and lifecycle, backups and PITR, retention |
| 5 | AI tutor and AI grading | `amazon-bedrock` | Model choice and EU inference profile availability for eu-north-1, routing, quotas, spend cap, Guardrails, streaming, Q&A logging |
| 6 | Security and compliance | `aws-security` | Defense-in-depth layers, GDPR export and erasure flow, pseudonymization, audit logging, GuardDuty and Security Hub scope |
| 7 | Observability and cost | `aws-observability`, `aws-billing-and-cost-management` | Dashboards, alarms, tracing, AI token metrics, budgets, and the **cost model at 1k and 10k students** |
| 8 | Delivery | `aws-cdk`, `aws-deployment` | CDK app and stack structure, cross-stack contracts, environments, pipeline, secrets handling |

Each agent writes `docs/architecture/working/<n>-<focus>.md`. Agents run in the background and are launched in a single message.

### Phase 2 — Integration (lead)
- Merge the outputs and resolve conflicts, for example VPC versus no VPC, or WebSocket versus streaming. Each resolution becomes an ADR.
- Produce `contracts/api.md` and `contracts/events.md`, the per-module sections of `README.md`, and `cost-estimate.md`.
- Fill in `traceability.md`. Every FR and NFR must map to at least one component.

### Phase 3 — Diagram generation (lead)
- Use `mcp__claude_ai_draw_io__get_drawio_reference` and `search_shapes` to pick the official **AWS 2024/aws4 shapes** (`mxgraph.aws4.*`). Then generate `qmath-aws-architecture.drawio`, either through `create_diagram` or by writing the mxGraph XML directly.
- Planned pages:
  1. **System overview**: users, edge, modules, the event bus, data stores and external services (Stripe, Google/MS/Apple IdPs, Bedrock EU)
  2. **Accounts and environments**: Organizations, dev and prod, Identity Center, CI/CD flow
  3. **Network and edge security**: DNS, CloudFront, WAF, APIs, VPC (if any), trust zones
  4. **Identity and authorization**: student versus admin pools, federation, token flows, IAM boundaries
  5. **Learning core**: content/CMS, lessons, exams with auto-submit and grading
  6. **AI tutor**: request path, model router, quota and spend cap, Guardrails, logging
  7. **Event-driven integration**: EventBridge producers and consumers, SQS and DLQs, Scheduler
  8. **Analytics pipeline**: consent, ingest, Firehose, S3, Athena, retention
  9. **Data and backup**: tables and buckets per module, encryption, PITR, AWS Backup, restore path
  10. **Observability and cost controls**: metrics, alarms, budgets, admin dashboard
- Conventions: AWS group containers (Cloud, Region, Account, VPC), numbered flow labels on the edges, sync calls drawn as solid lines and async as dashed, and a legend on every page.

### Phase 4 — Independent review (1 fresh agent, not anchored on my conclusions)
- Agent loads `aws-well-architected-review` and runs a **quick review across all pillars, plus a Serverless lens** against the docs, contracts and ADRs.
- Findings are prioritized. The lead applies accepted fixes to the docs and the diagram and records rejected findings in an ADR.

### Phase 5 — Finalize
- Do a final consistency pass so the diagram, the docs and the contracts agree.
- Commit on a branch `architecture/aws-design`, only if you ask.

## Verification
- `xmllint --noout docs/architecture/qmath-aws-architecture.drawio` passes, and the file opens in draw.io (desktop or app.diagrams.net) with all 10 pages and AWS icons rendering.
- `traceability.md` has no SRS requirement without a mapped component.
- `cost-estimate.md` puts the 1k-student scenario within USD 200–300/month, including Bedrock. Any overrun is flagged with mitigations.
- Every service used is available in eu-north-1, or has a documented EU fallback (checked by agents 5 and 7).
- The well-architected review has no unresolved high-priority findings.
- Failure-isolation check: walk through a "Bedrock down", "analytics down" and "Stripe down" scenario on the diagram and confirm that lessons and exams still work.
