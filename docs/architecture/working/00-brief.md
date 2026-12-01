# Shared brief for Qmath AWS specialist agents

## Inputs
- `/home/kali/qmath-architecture/SRS.md`: the full requirements. Read it first.
- `/home/kali/qmath-architecture/docs/architecture/traceability.md`: requirement IDs. Cite them, for example FR-AI-02 or NFR-06.

## Hard constraints
- Budget: **USD 200–300/month at launch for everything** (AWS and AI) at under 1k students. Design must scale to about 10k with no redesign. Prefer pay-per-use. **No always-on resources unless justified**, including NAT Gateways, provisioned DBs, ALB, ElastiCache and Interface Endpoints, each of which costs roughly USD 7–35/month.
- Region **eu-north-1** (Stockholm) for all student data. AI inference must stay in the EU, with cross-region allowed only within EU regions.
- 99.5% best-effort availability, daily backups, RTO ≤ 1 working day. Single region.
- **IaC is AWS CDK (TypeScript).** Two environments, dev and prod, in separate AWS accounts.
- **Frontends on AWS only:** S3 + CloudFront for the student SPA and the separate admin SPA (different domain).
- Modules must be independently deployable and fail independently: auth/profile, content/CMS, tutor, exams, analytics, planner, notifications, gamification, billing, admin.

## Baseline architecture (challenge it where your expertise says so, but justify the change)
- Organizations with management, dev and prod accounts. Identity Center with MFA for developers.
- Route 53, ACM, CloudFront, WAF. The student SPA is at `app.qmath.<tld>` and the admin SPA at `admin.qmath.<tld>` on a separate distribution, with a WAF IP restriction.
- Cognito student pool (email, Google, Microsoft via OIDC, Apple, optional TOTP) and a separate Cognito admin pool (MFA required, passkey or TOTP).
- API Gateway HTTP API, JWT authorizers, one Lambda per module, one CDK stack per module.
- EventBridge custom bus for domain events. SQS and DLQs per consumer. EventBridge Scheduler.
- Bedrock Claude via an EU cross-region inference profile. Model router, per-tier quotas and a global spend cap in DynamoDB, plus Guardrails.
- Exams: a Python SymPy grading Lambda, and async AI grading through SQS.
- DynamoDB on-demand, one table per module. S3 (versioned) for content and assets. AppConfig for feature flags and maintenance mode.
- Analytics: consent-gated ingest feeds Firehose, which writes Parquet to S3. Glue and Athena on top. Pseudonymized IDs, lifecycle retention.
- Stripe webhook goes through API GW to a Lambda, which publishes `subscription.changed`.
- SES plus an in-app notifications table. The iCal feed is a Lambda behind a tokenized URL.
- Serverless-first, no NAT. VPC only if something needs it.
- KMS, Secrets Manager, CloudTrail org trail, GuardDuty, Security Hub (cost-aware), admin audit log in S3 with Object Lock.
- CloudWatch with X-Ray, Budgets, Cost Anomaly Detection, AI token metrics. DynamoDB PITR, AWS Backup daily.
- CDK app with a stack per module. Pipeline deploys to dev, then a manual approval, then prod.

## Rules
1. **Load your assigned AWS skill(s) with the Skill tool BEFORE designing.** Rely on them over memory, especially for service limits, eu-north-1 availability and recent features.
2. Stay within your scope. Note cross-cutting issues under "Interfaces with other domains".
3. Do not create AWS resources and do not run anything that changes AWS. Design only.
4. Write your output to the file path given in your task, using **exactly** the section structure below. Be concrete: name services, configurations, resource names, flows and numbers.

## Required output structure
```
# <n> — <Focus>
## 1. Summary (5–10 bullets of the key design decisions)
## 2. Components (table: Component | AWS service | Key configuration | Module/owner | SRS IDs)
## 3. Connections & flows (numbered flows: source → target, protocol/sync|async, auth mechanism)
## 4. Security & IAM boundaries (who can call what; encryption; secrets)
## 5. Data stores & events (stores owned; events emitted/consumed with detail-type names)
## 6. Cost drivers (per-service USD/month estimate at 1k and 10k students, with assumptions)
## 7. Failure modes & resilience (what fails, blast radius, mitigation)
## 8. eu-north-1 availability notes (any service/feature not available + EU fallback)
## 9. Diagram notes (nodes, groups/containers and edges the diagram author must draw for your domain)
## 10. ADR candidates (decision, options considered, recommendation, rationale)
## 11. Interfaces with other domains / open risks
```
