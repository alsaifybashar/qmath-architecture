# Qmath engineering conventions

These rules bind agents and humans. Each rule is concrete and checkable. Where CI enforces a rule, the check is named. Sources and their order are in section 1.

## 1. Sources of truth

1. ADRs in `docs/architecture/adr/`. When two documents disagree, the ADR with the higher number wins.
2. `docs/architecture/contracts/api.md` and `contracts/events.md`. Route names, event names and fields are a contract: copy them exactly.
3. `docs/architecture/README.md`.
4. `docs/architecture/working/*.md` is background only. Never cite it as the source of a rule.
5. Accepted ADRs are not edited. To change a decision, add a new ADR that supersedes the old one (`adr/README.md`).

## 2. Architecture

### 2.1 Serverless, EU-only, no VPC
- No VPC, NAT gateway, load balancer, EC2 instance, provisioned-capacity table, ElastiCache, interface VPC endpoint or always-on container (README §2.1, ADR-0003).
- New components cost about USD 0 when idle. Fixed-fee resources are limited to KMS keys, Secrets Manager, CloudFront plans, WAF and posture tooling (README §2.1).
- Every resource is in `eu-north-1`. The only exceptions are edge resources in `us-east-1`: ACM certificates, CLOUDFRONT-scope WAF ACLs and CloudFront Functions (README §2.5, ADR-0002).
- Bedrock is called only through `eu.` inference profiles. Never `global.`, `us.` or `apac.` (ADR-0002).
- SCPs and RCPs enforce the `eu-north-1` and `eu.` inference-profile rules at the organisation level. cfn-guard checks the region in CI (README §2.5, §14.3).
- Only the tutor module calls Bedrock (ADR-0015).

### 2.2 Module ownership
- The 11 modules are `profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing` and `admin` (README §14.1).
- Each module owns its HTTP API, Lambdas, DynamoDB table, queues and DLQ (README §2.2, ADR-0005, ADR-0011).
- A module never reads or writes another module's table.
- Data moves between modules only through EventBridge events, or through IAM-invoked admin ports on the admin plane.
- `events:PutEvents` IAM is allowed only for `events:source = qmath.<own module>` (events.md §2).
- Two planes: the student and admin planes each have their own CloudFront distribution, WAF ACL, Cognito pool and origin domain. No student token can reach an admin route (README §2.4, ADR-0003).

### 2.3 Naming
- Resource names are `qmath-{env}-{module}-{name}`, where `{env}` is `dev` or `prod` (ADR-0025).
- Event sources are `qmath.<module>` (ADR-0025).
- Public paths follow `/api/{module}/v1/...` for students and `/api/admin/v1/...` for admins (ADR-0025).
- A breaking API change gets a new path version (`/v2`), served in parallel for at least one release (api.md §2.6).
- Cross-stack references use SSM parameters `/qmath/{env}/{owner}/{name}`. Never use `Fn::ImportValue`, CloudFormation exports or CDK `crossRegionReferences`. us-east-1 edge values (certificate and WAF ARNs) are SSM parameters `/qmath/{env}/edge/*` in us-east-1, read from eu-north-1 with `CrossRegionSsmParameter` (ADR-0042).

### 2.4 Stacks and state
- Each module has two stacks (ADR-0023):
  - `{Module}-Data` holds stateful resources: tables, buckets, Cognito pools, KMS keys and archives. Each uses RETAIN, termination protection, PITR and a customer-managed KMS key (README §14.2, §14.4).
  - `{Module}-Svc` holds stateless resources: Lambdas, APIs, queues and aliases.
- A `Svc` redeploy never touches `Data` (README §14.4).
- The stateful diff guard blocks a PR that replaces or deletes a table, bucket, pool, key or archive. Such a PR needs the label `allow-stateful-change` and approval from a second CODEOWNER (README §14.4).
- Never use hotswap or `--express` deploys in prod (README §14.4).
- DynamoDB is the only database. Migrations use expand → backfill → contract. They are idempotent and record progress in the `_meta#migrations` cursor (README §2.8, §14.4).

### 2.5 Lambdas
- Node Lambdas use `nodejs24.x`. The SymPy grader uses `python3.13`. All Lambdas use arm64. cfn-guard rejects any other runtime or architecture (README §14.3, ADR-0040).
- Code is TypeScript in strict mode, using ESM. Python appears only in the SymPy grader (README §2.8, ADR-0017).
- Every Lambda has an alias, a log group with explicit retention, and reserved or capped concurrency. The CDK Aspects fail synth on a missing retention period (README §2.3, §14.2, §14.3).
- Timeouts follow ADR-0032: integration timeout > function timeout ≥ Σ(downstream timeout × attempts) + 1 s. Student HTTP API integrations time out at 12 s.
- Use Powertools for logging, metrics, tracing and idempotency through `@qmath/shared-lambda` (README §14.1, ADR-0022).
  - Logs are JSON, and every log group has retention.
  - Metrics are EMF with fixed cardinality. Do not use user IDs or release strings as metric dimensions (ADR-0040).
  - X-Ray is active only on the tutor, exams, billing webhook and notifications (ADR-0022).
- `@qmath/shared-lambda` gzips JSON responses over 1 KB when `Accept-Encoding` allows it, except on SSE (api.md §2.8).

### 2.6 Identity
- A student's `userId` comes from the JWT claim `qm:uid` (ULID, `qmathUserId`). It never comes from the Cognito `sub`, the path or the body (api.md §2.1, ADR-0026, ADR-0028).
- Only the profile module's `IDMAP#sub#` code handles `sub` (ADR-0028).
- `qm:tier` is never trusted for access. Entitlements are checked on the server against the module's own copy (api.md §2.1).

### 2.7 Events and privacy
- Events carry IDs, never personal data: no names, emails or free text from users (README §2.6).
- Analytics events carry only pseudonymous IDs. Every other event carries only the fields its consumers need (README §2.6).
- Delivery is at-least-once and unordered (events.md §2). Consumers must:
  - be idempotent on `meta.eventId`;
  - apply version or time guards to state;
  - drop events for tombstoned users (`TOMBSTONE#<userId>`);
  - skip external side effects (email, push, Stripe calls) when the event has `replay-name`.
- Critical events go through the transactional outbox (ADR-0010, events.md §2.1): `subscription.changed`, `exam.graded`, `content.published`, `user.deletion.requested`, `user.deleted` and `gdpr.erasure.completed`.
- Direct publishers check `FailedEntryCount`, retry once, then log and emit a publish-failure metric. Batches hold at most 10 entries (events.md §2).
- Every privacy-relevant store has a defined retention period and an erasure handler (README §2.6).

### 2.8 API
- Errors are RFC 9457 `application/problem+json`. Use a `code` from the table in api.md §2.3 and include `correlationId`.
- Every response carries `x-correlation-id`. It propagates to events as `meta.correlationId` (api.md §2.2).
- Timestamps are RFC 3339 UTC. IDs are ULIDs. Bilingual fields are `{ "en": "...", "sv": "..." }` (api.md §2.2).
- Body limits: 16 KB for most routes, 64 KB for analytics and 2 MB for admin CMS saves (api.md §2.2).
- Lists use cursor pagination: `?cursor=<opaque>&limit=<1..50>`, default 20. The response is `{ "items": [], "nextCursor": ... }` (api.md §2.4).
- Mutating routes listed in api.md §2.5 require `Idempotency-Key`. A key is stored for 24 h, or 30 d for Stripe. The same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- Every module exposes `GET /v1/health`. It returns `{"status","module","version"}`, checks only DynamoDB and configuration, and never calls Bedrock or Stripe (api.md §2.7).
- A module in maintenance returns `503 MAINTENANCE` on all routes except health and admin routes (api.md §2.6, ADR-0030).

### 2.9 Cost
- AI spend has a hard, real-time cap (README §2.7, ADR-0015). Budgets and anomaly detection are only a lagging backstop.
- Metric cardinality is fixed (ADR-0022).

### 2.10 Failure isolation
- Each module has its own API, reserved or capped concurrency, queue and DLQ. The event DLQ is `{module}-events-dlq` (README §2.3, events.md §2).
- Each module has circuit breakers on every external call (README §2.3).
- Lessons are static files. They must render with every backend down, so a lesson page never calls a module API to render (README §2.3).
- Exams and content never call the tutor or Bedrock synchronously. A tutor or Bedrock outage must not block lessons or exams (README §2.3).

### 2.11 Technology choices
- DynamoDB is the only database (README §2.8).
- Code is TypeScript. Python appears only in the SymPy grader (README §2.8).
- CDK (TypeScript) is the only IaC tool. Do not add Terraform, SAM, the Serverless Framework or hand-written CloudFormation templates (README §2.8).
- GitHub Actions is the only CI/CD system. Workflows live in `.github/workflows/` (README §2.8, §14.1).
- Runbooks are code: SSM Automation documents under `runbooks/`. Procedures that exist only on a wiki are not runbooks (README §2.8, §14.1).

## 3. Delivery

- PR CI (`ci.yml`) must pass before merge: lint, typecheck and unit tests (affected packages); contract compatibility; `cdk synth --strict` with cdk-nag; cfn-guard; SCP and RCP policy-simulator tests; gitleaks, OSV-Scanner and Semgrep; and a `cdk diff` comment (README §14.3).
- Main deploys go to dev first, then migrations, then integration tests. Prod needs approval from the GitHub environment `prod`: one reviewer, no self-review, `main` only (README §14.3).
- Prod uses a CodeDeploy canary (`Canary10Percent5Minutes`) with alarm rollback and a read-only smoke test after traffic shifts (README §14.3, ADR-0040).
- Lambda packages are signed. The signing config enforces in prod and warns in dev (ADR-0040).
- Rollback is RB-06, an alias repoint that takes about one minute (README §14.4).
- Prod module deploys are frozen during exam deadline clusters and declared incidents (ADR-0040).

## 4. Secrets and data

- Never commit secrets or real personal data. Tests use synthetic data.
- AWS account IDs appear only in `infra/config/`. Everything else reads them from there.

## 5. Operations

- Runbooks are SSM Automation YAML under `runbooks/`, numbered RB-01..RB-15. Playbooks are PB-01..PB-06 (README §14.6).
- Every runbook states its trigger, diagnosis, actions, rollback and escalation path, and is linked from the alarm that fires it (ADR-0040).
- Every critical alarm description links to an `RB-` or `PB-` ID. A CDK Aspect fails synth otherwise (ADR-0040).
- Break-glass runbooks are RB-01, RB-02, RB-06 and RB-08 (ADR-0040).

## 6. Working in this repo

- Stay inside the paths your task owns. Do not change `backlog/`, `factory/`, `docs/architecture/adr/` or `SRS.md` unless the task says so.
- Write tests alongside code. Core logic needs unit tests, including failure paths.
- Default to no comments. Write one only when the reason is not obvious.
- Local Node version comes from `.nvmrc`. Use `pnpm` (version pinned by `packageManager`).
- Contributor workflow and commit format are in `CONTRIBUTING.md`.
