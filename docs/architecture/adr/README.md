# Architecture Decision Records

Short-form ADRs (Status, Context, Decision, Alternatives, Consequences). To change a decision, add a new ADR that supersedes the old one. Do not edit an accepted ADR's decision.

| ADR | Title | Sources |
|---|---|---|
| [ADR-0001](ADR-0001-aws-account-structure.md) | Four AWS accounts, backup vault in the security account, no Control Tower | Binding decision 1; working/02 §4.3, working/04 §2, working/06 §1 |
| [ADR-0002](ADR-0002-eu-residency-guardrails.md) | EU residency enforced by region SCPs, an RCP and EU-only Bedrock profiles | working/02 §4.5, working/05 §4, working/06 §4.5 |
| [ADR-0003](ADR-0003-edge-planes-same-origin-apis.md) | Two edge planes; APIs only through CloudFront `/api/*`; no VPC | Binding decision 2; working/01 ADR-E1/E4/E7, working/06 ADR-SEC-02/11 |
| [ADR-0004](ADR-0004-cloudfront-pricing-plans.md) | CloudFront flat-rate Pro for the student distribution, pay-as-you-go for admin | Binding decision 2; working/01 ADR-E3/E5 |
| [ADR-0005](ADR-0005-api-per-module.md) | One HTTP API per module on a shared origin domain | Binding decision 3; working/03 ADR-C1/C2, working/08 ADR-D5 (rejected) |
| [ADR-0006](ADR-0006-tutor-streaming-rest-api.md) | Tutor uses API Gateway REST API response streaming | Binding decision 3; working/01 ADR-E2, working/03 ADR-C3, working/05 ADR-AI-5 |
| [ADR-0007](ADR-0007-admin-api-bff.md) | Admin API is an HTTP API behind the admin distribution, with a BFF and per-module admin ports | Binding decision 3; working/03 ADR-C11, working/02 ADR-IA-04 (rejected) |
| [ADR-0008](ADR-0008-identity-cognito-pools.md) | Separate Cognito pools; claims from a pre-token trigger; entitlements enforced server-side | working/02 ADR-IA-01/02/03/08/09, working/01 ADR-E8, working/06 §2 |
| [ADR-0009](ADR-0009-event-backbone.md) | One classic EventBridge bus with rule → SQS → DLQ per consumer; agent 03 catalogue is canonical | Binding decision 4; working/03 ADR-C4/C5, §5 |
| [ADR-0010](ADR-0010-transactional-outbox.md) | Transactional outbox via DynamoDB Streams and a relay Lambda for critical events | Binding decision 4; working/03 ADR-C12, working/04 ADR 11 |
| [ADR-0011](ADR-0011-dynamodb-table-per-module.md) | DynamoDB on-demand, one table per module plus an isolated pseudonym table; Aurora DSQL deferred | Binding decision 5; working/04 ADR 1–3 |
| [ADR-0012](ADR-0012-static-content-delivery.md) | Published content as immutable JSON on S3/CloudFront; signed cookies for premium; exams keep their own projection | Binding decision 5; working/03 ADR-C9, working/04 ADR 4–5 |
| [ADR-0013](ADR-0013-analytics-pseudonymization.md) | Consent-gated Firehose → Parquet lake with random-UUID pseudonyms | working/04 ADR 6–7, working/06 ADR-SEC-06, working/03 flow 12 |
| [ADR-0014](ADR-0014-ai-model-portfolio.md) | Claude Haiku 5.5 default, Sonnet 5.5 for deep answers and grading escalation, Nova fallbacks, EU profiles | Binding decision 6; working/05 ADR-AI-1/2 |
| [ADR-0015](ADR-0015-ai-quotas-spend-cap.md) | AI quotas, USD 120 global cap with free/paid pools, degradation ladder; Bedrock called only from the tutor module | Binding decision 6; working/05 ADR-AI-4/9, working/03 ADR-C8, working/07 ADR-COST-01 |
| [ADR-0016](ADR-0016-tutor-context-guardrails-logging.md) | Injected lesson context packs, input-only Guardrails, invocation logging off in prod | working/05 ADR-AI-3/6/7/8 |
| [ADR-0017](ADR-0017-timed-exams-grading.md) | Timed exams auto-submit through Scheduler one-time schedules; SymPy grader as a Python zip Lambda | working/03 ADR-C6/C7 |
| [ADR-0018](ADR-0018-admin-audit-object-lock.md) | Admin audit: synchronous, fail-closed write to an S3 Object Lock bucket in the security account | Binding decision 7; working/04 ADR 10, working/06 ADR-SEC-03 |
| [ADR-0019](ADR-0019-gdpr-rights-and-retention.md) | GDPR export/erasure by event choreography with a tracker, a 7-day erasure grace and an erasure ledger; retention schedule | working/03 ADR-C13, working/04 ADR 8, working/06 ADR-SEC-07/08 and §5 |
| [ADR-0020](ADR-0020-backup-dr.md) | PITR plus daily AWS Backup with a logically air-gapped copy in the security account; no cross-region copy | Binding decision 1; working/04 §5.6, ADR 9, working/07 ADR-COST-04 |
| [ADR-0021](ADR-0021-security-tooling-keys.md) | Cost-aware detective baseline and KMS keys per data class | working/06 ADR-SEC-04/05/09 |
| [ADR-0022](ADR-0022-observability-cost-controls.md) | EMF metrics, selective tracing, cheap uptime checks and layered cost controls | working/07 ADR-OBS-01..04, ADR-COST-02/05 |
| [ADR-0023](ADR-0023-delivery-cicd.md) | GitHub Actions with OIDC, pnpm + Turborepo monorepo, Data/Svc stacks per module, SSM cross-stack references | Binding decision 8; working/08 ADR-D1..D9, working/02 ADR-IA-07 |
| [ADR-0024](ADR-0024-budget-posture.md) | Budget posture: 1k students within USD 200–300; 10k exceeds USD 300 and needs PO confirmation of the ceiling | Binding decision 9; working/05 §6, working/07 §6 |
| [ADR-0025](ADR-0025-edge-path-conventions.md) | Public path and naming conventions across planes | working/01, 03, 05, 06 (reconciled) |
| [ADR-0026](ADR-0026-internal-user-id.md) | Internal immutable `qmathUserId`, decoupled from the Cognito `sub` | Well-Architected review F-01 |
| [ADR-0027](ADR-0027-operating-model-paging.md) | Operating model, paging and single-operator break-glass | Well-Architected review F-02, F-04 |
