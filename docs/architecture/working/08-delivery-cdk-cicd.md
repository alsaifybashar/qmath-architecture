# 08 — Delivery: CDK app structure, accounts and CI/CD

Scope: monorepo layout, CDK app and stack design, account bootstrap, the CI/CD pipeline, release safety (canary, rollback, migrations), secrets in CI, preview environments, and maintenance tooling. Design only. Guidance follows the `aws-cdk` and `aws-deployment` skills: OIDC instead of static keys, cdk-nag with `--strict` in CI, stateful resources in termination-protected stacks, no hotswap or `--express` in prod, SSM parameters instead of exports to avoid deadly-embrace coupling, and CodeDeploy Lambda canaries with alarm rollback.

## 1. Summary

- **Monorepo with pnpm workspaces and Turborepo.** It holds `infra/` (one CDK app), `services/<module>/` (handlers and migrations), `apps/student-web`, `apps/admin-web`, `packages/contracts` (zod/JSON Schema for API and EventBridge events, used by producers, consumers and SPAs), and `packages/cdk-constructs` (the Qmath L3 constructs). I chose Turborepo over Nx because it is simpler, and `turbo --filter=...[origin/main]` gives affected-only builds.
- **CI/CD runs on GitHub Actions with OIDC, not CodePipeline V2.** The AWS cost is about the same (USD 0 against USD 10–15/month). GitHub Actions gives PR checks, path filters, matrix-per-module deploys and environment approvals in one place, and it needs **no tooling account and no cross-account trust**. Each account trusts GitHub's OIDC provider directly, with `sub` pinned to the repo and the GitHub environment. There are no long-lived AWS keys anywhere (NFR-06, NFR-11).
- **Build once, promote the same artifact.** `cdk synth` runs once per commit and produces one cloud assembly with two Stages (`dev`, `prod`). The same `cdk.out` and Lambda assets go to dev, then integration tests run, then a manual approval in the `prod` GitHub environment, then prod. Nothing uses `fromLookup`, so synthesis is deterministic and `cdk.context.json` is committed.
- **Stacks:** 4 shared foundation stacks per account in eu-north-1 (Platform, Security, Bus, Observability), plus Budgets, Backup and Ops stacks, and 1 edge stack in us-east-1 (CloudFront certs and both CLOUDFRONT-scope WAF web ACLs). Each module has **two stacks**: `<Module>-Data` (stateful, termination-protected, RETAIN) and `<Module>-Svc` (stateless, freely redeployable). Each SPA has its own stack, and Admin gets its own data, service and web stacks. That comes to about 31 stacks per environment.
- **Cross-stack wiring goes only through SSM parameters** (`/qmath/<env>/<owner>/<name>`, resolved at deploy time with `valueForStringParameter`). There are **zero `Fn::ImportValue` exports** between stacks. The one exception is the us-east-1 to eu-north-1 cert and WAF ARNs, which use CDK `crossRegionReferences` because those values never change. Modules can therefore deploy in any order and never deadlock (NFR-01).
- **The `QmathModuleService` L3 construct** packages a module into one unit: arm64 Lambda, `live` alias, CodeDeploy canary group, HTTP API routes with the JWT authorizer, on-failure DLQ, standard alarms, dashboard widget, scoped `events:PutEvents` (source = `qmath.<module>`), AppConfig maintenance-mode wiring, and log retention. `QmathModuleData`, `QmathEventConsumer`, `QmathStaticSite` and `QmathRunbook` complete the set. cdk-nag (AwsSolutions and Serverless packs) runs as an Aspect. cfn-guard runs on `cdk.out` with Qmath rules covering EU region, PITR, CMK, log retention and tags.
- **Per-module independent deploys (NFR-01):** a single `deploy.yml` uses `dorny/paths-filter` to build a matrix of changed modules. Each matrix leg runs dev deploy, integration tests, approval and prod deploy on its own, under `concurrency: deploy-<env>-<module>`. A tutor failure never blocks an exams release.
- **Release safety:** prod Lambdas shift traffic through CodeDeploy (`Canary10Percent5Minutes`) with a pre-traffic smoke-test hook and auto-rollback on alias error and latency alarms. Dev deploys all at once. CloudFormation rolls back automatically. A "diff guard" fails the pipeline if any stateful resource would be replaced or deleted. DynamoDB migrations follow expand/backfill/contract and run as idempotent, versioned migration Lambdas after an on-demand backup.
- **Frontends:** Vite builds are environment-agnostic. The deploy step writes `config.json` from SSM, runs `aws s3 sync` (hashed assets `immutable`, `index.html` `no-cache`), and invalidates `/index.html` and `/config.json` only, which stays inside the free 1,000 paths/month. Rollback re-syncs the previous release.
- **Preview environments:** **no** ephemeral backend stacks, because of cost, Cognito and domain complexity. **Yes** to cheap frontend PR previews on one shared dev distribution (`pr-<n>.preview.dev.qmath.<tld>`) pointed at the dev API. Maintenance (NFR-10) is SSM Automation runbooks deployed by CDK and started only from a `workflow_dispatch` job in the `prod-ops` environment (required reviewers, org-enforced 2FA). Destructive runbooks add an `aws:approve` step that an Identity Center MFA principal must approve.

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| Monorepo | GitHub (private), pnpm 9 workspaces, Turborepo | `infra/`, `services/{auth,content,tutor,exams,analytics,planner,notifications,gamification,billing,admin}/`, `apps/{student-web,admin-web}`, `packages/{contracts,cdk-constructs,shared-lambda,eslint-config}`, `runbooks/`, `.github/workflows/`; CODEOWNERS per module | Delivery | NFR-01, NFR-10, NFR-11 |
| CDK app | AWS CDK v2 (TypeScript), `npx tsx bin/qmath.ts` | `QmathStage` instantiated for `dev` and `prod` from typed `infra/config/{dev,prod}.ts`; `--strict`; `cdk.context.json` committed; no `fromLookup` | Delivery | NFR-11 |
| CDK bootstrap (×4) | CloudFormation `CDKToolkit` | dev and prod accounts × eu-north-1 and us-east-1; `--qualifier qmath`; `--cloudformation-execution-policies arn:…:policy/QmathCfnExec` (scoped, not AdministratorAccess); `--custom-permissions-boundary QmathWorkloadBoundary`; termination protection on | Delivery | NFR-06, NFR-11 |
| GitHub OIDC trust | IAM OIDC provider `token.actions.githubusercontent.com` + roles | Per account: `qmath-gh-plan` (read-only + diff), `qmath-gh-deploy` (may only assume `cdk-qmath-*` bootstrap roles), `qmath-gh-web` (S3 put on web buckets + `cloudfront:CreateInvalidation`), `qmath-gh-ops` (`ssm:StartAutomationExecution` on allowlisted docs). `aud=sts.amazonaws.com`; `sub` StringEquals `repo:<org>/qmath:environment:{dev\|prod\|prod-ops}`; 1 h sessions | Delivery | NFR-06, NFR-10 |
| `Qmath-<env>-Edge` (us-east-1) | ACM, WAFv2 (CLOUDFRONT scope) | Certs for `app.`, `admin.` and `auth.` (Cognito custom domain); `qmath-student-acl` (AWS managed Common/KnownBadInputs/IpReputation + rate rule 1,000 req/5 min/IP); `qmath-admin-acl` (IP-set allow-list, default block); ARNs published via `crossRegionReferences` | Platform / Security | NFR-06, FR-ADM-01 |
| `Qmath-<env>-Platform` | Route 53, ACM (regional), API Gateway HTTP API, AppConfig | Hosted zone (prod `qmath.<tld>`; dev `dev.qmath.<tld>` delegated by a static NS record in prod); `api.` custom domain; shared student HTTP API `$default` stage with auto-deploy, CORS and throttling 50 rps/100 burst; JWT authorizer (student pool); AppConfig app `qmath` with `feature-flags` and `maintenance` profiles; IDs written to SSM | Platform | NFR-03, FR-ADM-06 |
| `Qmath-<env>-Security` (stateful) | KMS | `alias/qmath-data` (tables, buckets, SQS), `alias/qmath-audit` (admin audit, Object Lock bucket key); rotation on; RETAIN | Security | NFR-06 |
| `Qmath-<env>-Bus` (stateful) | EventBridge | Bus `qmath-<env>-domain`; archive 30 days (dev 7); resource policy limits `PutEvents` to in-account roles | Integration | NFR-03 |
| `Qmath-<env>-Observability` | CloudWatch, SNS | `qmath-<env>-alarms` topic (email + Slack via webhook Lambda); platform dashboard; log retention default 30 days (prod), 7 days (dev) via construct | Observability | NFR-09 |
| `Qmath-<env>-Budgets` | AWS Budgets, Cost Anomaly Detection | Account budget USD 250 (prod) / 40 (dev) at 50/80/100 %; anomaly monitor at USD 20 impact; SNS → alarms topic. Org-level consolidated budget lives in the management-account app `QmathOrg` | FinOps | C-06, NFR-09 |
| `Qmath-<env>-Backup` (stateful) | AWS Backup | Vault (KMS `qmath-data`), daily plan with 35-day retention, tag selection `qmath:backup=daily` set by `QmathModuleData` | Resilience | NFR-12, C-07 |
| `Qmath-<env>-<Module>-Data` ×10 (stateful) | DynamoDB on-demand, S3, Cognito (auth only) | `QmathModuleData`: PITR, CMK, `deletionProtection`, `RemovalPolicy.RETAIN`, TTL attribute, backup tag; buckets versioned + BPA + SSL-only; termination protection; dev may use DESTROY for buckets via config | Each module | NFR-01, NFR-12 |
| `Qmath-<env>-<Module>-Svc` ×10 (stateless) | Lambda, API GW routes, SQS, EventBridge rules, CodeDeploy, CloudWatch | `QmathModuleService` + `QmathEventConsumer`; Node.js 22 arm64 (exams grader: Python 3.13 arm64 SymPy zip); alias `live`; X-Ray active; Powertools | Each module | NFR-01, NFR-02, NFR-05 |
| `Qmath-<env>-StudentWeb` | S3, CloudFront, Route 53 | `QmathStaticSite`: private bucket + OAC, SPA fallback CloudFront Function, security-headers policy (CSP, HSTS), `PriceClass_100`, WAF `qmath-student-acl`, alias `app.` | Frontend | C-03, NFR-06 |
| `Qmath-<env>-Admin-{Data,Svc,Web}` | Cognito admin pool, separate HTTP API, S3/CloudFront | Admin pool MFA required (TOTP/passkey), separate `admin-api.` HTTP API + JWT authorizer (admin pool), admin SPA on `admin.` distribution with `qmath-admin-acl`; audit bucket with Object Lock in Admin-Data | Admin | FR-ADM-01/02, NFR-07 |
| `Qmath-<env>-Ops` | SSM Automation, IAM | `QmathRunbook` documents from `runbooks/*.yaml`; `qmath-runbook-exec-<name>` roles (one per runbook, least privilege); approver principal = Identity Center `QmathOpsApprover` permission set | Delivery / Ops | NFR-10 |
| `Qmath-dev-Previews` (dev only) | S3, CloudFront, CloudFront Function | One bucket `qmath-dev-previews`, wildcard `*.preview.dev.qmath.<tld>`, function maps host `pr-<n>` → prefix `/pr-<n>/`; 14-day lifecycle | Frontend | NFR-11 |
| Web release store | S3 `qmath-<env>-web-releases` | Immutable build tarballs per SHA, 90-day lifecycle, used for rollback | Delivery | C-07 |
| Contracts | `packages/contracts` | zod schemas → JSON Schema for each `detail-type` and REST DTOs; CI compat check (no removed/required-added fields vs `main`) | All modules | NFR-03 |

## 3. Connections & flows

1. **PR check:** developer push → GitHub Actions `ci.yml` (`pull_request`). Sync. Auth: GitHub token. Steps: `pnpm install --frozen-lockfile` (cached), `turbo lint typecheck test --filter=...[origin/main]`, contract compatibility check, `cdk synth --strict` (cdk-nag errors fail the build), cfn-guard on `cdk.out`, gitleaks, OSV-Scanner, Semgrep OSS. The job then assumes `qmath-gh-plan` through OIDC and posts `cdk diff` for the affected dev and prod stacks as a PR comment, running the diff guard on the result.
2. **Merge to main → `deploy.yml`:** the `changes` job (paths-filter) emits `foundation`, `modules[]` and `web[]`. The `build` job synthesizes once and uploads `cdk.out`, Lambda zips and SPA bundles as a run artifact (SHA-tagged).
3. **Foundation deploy** (only if `infra/lib/foundation/**` changed): GitHub Actions → STS `AssumeRoleWithWebIdentity` (`qmath-gh-deploy`, `sub=…:environment:dev`) → `cdk-qmath-deploy-role` → CloudFormation. Order: Edge (us-east-1) → Security → Bus → Platform → Observability/Budgets/Backup/Ops. Module jobs `needs:` this job only when it ran.
4. **Module deploy (per matrix leg `m`):** `cdk deploy --app cdk.out "dev/Qmath-dev-<m>-Data" "dev/Qmath-dev-<m>-Svc" --require-approval never` → CloudFormation → CodeDeploy (dev: AllAtOnce) → migration step `aws lambda invoke qmath-dev-<m>-migrate` (sync) → integration tests (Vitest against `https://api.dev.qmath.<tld>` using a test Cognito user whose password is read from Secrets Manager `qmath/dev/it-user` through the OIDC role) → `environment: prod` gate (required reviewers) → the same steps in prod with CodeDeploy `Canary10Percent5Minutes` → prod smoke tests (read-only).
5. **CodeDeploy canary (prod):** CloudFormation `UpdatePolicy: CodeDeployLambdaAliasUpdate` → CodeDeploy invokes `qmath-prod-<m>-pretraffic` hook (calls the new version directly with synthetic requests, Sync) → shifts 10 % of alias `live` → watches alarms `<m>-alias-errors` (≥3 errors in 5 min) and `<m>-alias-p95` → at 100 % on success, or rolls back the alias and fails the stack update (CloudFormation rolls back).
6. **Frontend deploy:** `vite build` (once) → per env: assume `qmath-gh-web` → read `/qmath/<env>/web/*` SSM params → write `config.json` → `aws s3 sync dist/ s3://qmath-<env>-student-web --delete` (assets `Cache-Control: public,max-age=31536000,immutable`; `index.html` and `config.json` `no-cache`) → `aws cloudfront create-invalidation --paths /index.html /config.json` → archive tarball to `qmath-<env>-web-releases/<sha>.tgz` → Playwright smoke test. Admin SPA uses the same flow against `qmath-<env>-admin-web`.
7. **Frontend PR preview:** `ci.yml` → assume `qmath-gh-web` (dev, `sub=…:pull_request`) → `s3 sync` to `qmath-dev-previews/pr-<n>/` → comment the URL. Previews are deleted when the PR closes.
8. **Cross-stack reads:** a module Svc stack resolves `/qmath/<env>/platform/http-api-id`, `/qmath/<env>/platform/jwt-authorizer-id`, `/qmath/<env>/bus/arn`, `/qmath/<env>/security/data-key-arn`, `/qmath/<env>/<m>/table-name` as `AWS::SSM::Parameter::Value<String>` CloudFormation parameters, resolved on every deploy.
9. **Runbook execution (NFR-10):** operator triggers `ops-run.yml` (`workflow_dispatch`, inputs `runbook`, `params`) → `environment: prod-ops` (2 required reviewers, org 2FA) → OIDC `qmath-gh-ops` → `ssm:StartAutomationExecution` (document must be in the allow-list) → the Automation runs as `qmath-runbook-exec-<name>`. Destructive documents pause at `aws:approve` until a human approves through the console or CLI, signed in through Identity Center with MFA.
10. **Rollback (manual):** `deploy.yml` `workflow_dispatch` with `ref=<previous-sha>` and `module=<m>` → redeploys the old assembly. A web rollback re-syncs `web-releases/<sha>.tgz`. The `RB-06` runbook gives a near-instant prod Lambda rollback by repointing alias `live` to the previous version without CloudFormation, and is then reconciled by redeploying.
11. **Deployment events (optional):** after a prod deploy, CI does `events:PutEvents` with source `qmath.platform`, detail-type `platform.deployment.completed` (module, sha, duration) for the admin system-health page (FR-ADM-05).

## 4. Security & IAM boundaries

- **No long-lived credentials.** GitHub Actions authenticates only through OIDC. Trust policies require `token.actions.githubusercontent.com:aud = sts.amazonaws.com` and an exact `sub`: `repo:<org>/qmath:environment:prod` for prod deploy, `…:environment:prod-ops` for runbooks, and `…:pull_request` for the dev-only plan and preview roles. Where the org supports it, the OIDC sub claim is customized to include `job_workflow_ref`, so only the reviewed reusable workflow `.github/workflows/_deploy-module.yml@refs/heads/main` can deploy to prod. No IAM users exist in workload accounts.
- **Least-privilege chain.** `qmath-gh-deploy` can only `sts:AssumeRole` on `cdk-qmath-deploy-role-*` and `cdk-qmath-file-publishing-role-*`. CloudFormation runs as `cdk-qmath-cfn-exec-role`, which carries `QmathCfnExec`. That policy allows the services used (Lambda, DynamoDB, S3, API GW, EventBridge, SQS, SNS, CloudWatch, Logs, KMS, Cognito, CloudFront, WAF, ACM, Route 53, AppConfig, SSM, CodeDeploy, Backup, Budgets, Scheduler, Firehose, Glue, Athena, Bedrock-related IAM) and denies `iam:CreateUser`, `iam:CreateAccessKey`, `organizations:*`, `account:*`, and any action without `iam:PermissionsBoundary = QmathWorkloadBoundary` on role creation. Every CDK-created role gets the boundary (`PermissionsBoundary.of(app)` plus bootstrap `--custom-permissions-boundary`).
- **Human access.** Developers reach dev through Identity Center (MFA) with `QmathDeveloper` (PowerUser minus IAM writes). In prod, `QmathReadOnly` is the default. `QmathOpsApprover` can only `ssm:SendAutomationSignal` and read. Break-glass `QmathAdmin` requires MFA, sends a CloudTrail alert, and is time-boxed. No human runs `cdk deploy` against prod; an SCP (security domain) denies `cloudformation:*` in prod to all principals except `cdk-qmath-*` and break-glass roles.
- **Prod approvals.** The GitHub environment `prod` requires 1 reviewer from `@qmath/maintainers`, and `prod-ops` requires 2. "Prevent self-review" is on, deployment branches are limited to `main`, and org-wide 2FA is enforced. Branch protection on `main` requires PR review, green CI and signed commits. CODEOWNERS covers `infra/lib/foundation/**`, `packages/cdk-constructs/**` and `runbooks/**`.
- **Application secrets** (Stripe keys, webhook signing secret, OIDC IdP client secrets) never pass through CI. They are created and rotated in Secrets Manager by runbook `RB-04`, and CDK references them only by name or ARN (`Secret.fromSecretNameV2`) and grants `secretsmanager:GetSecretValue` to the one consuming function. Secret values never appear in templates, `cdk.out` or logs. CI-only secrets are limited to dev integration-test credentials in Secrets Manager dev, read through OIDC.
- **Encryption.** The bootstrap asset bucket uses SSE-S3 with BPA and SSL-only. Web and release buckets use SSE-S3 (public static content; this avoids KMS request costs on CloudFront through OAC). Module data uses `alias/qmath-data`. GitHub run artifacts are retained for 7 days and contain no secrets.
- **Supply chain.** `pnpm --frozen-lockfile`, Renovate with grouped weekly updates, OSV-Scanner fail on high/critical, gitleaks on every PR, third-party GitHub Actions pinned by commit SHA, and `permissions: id-token: write, contents: read` granted per job only.
- **cdk-nag** runs `AwsSolutionsChecks` and `ServerlessChecks` as Aspects, and errors fail synthesis. Every suppression goes through `NagSuppressions` with a written reason, reviewed through CODEOWNERS. cfn-guard rules (`infra/guard/qmath.guard`) check that: every non-Edge resource region is eu-north-1; DynamoDB has PITR and an SSE CMK; S3 has BPA and SSL-only; every LogGroup has `RetentionInDays`; every Lambda has `TracingConfig` Active and an arm64 architecture; and tags `qmath:module` and `qmath:env` are present.

## 5. Data stores & events

**Stores owned by Delivery:**
- `cdk-qmath-assets-<acct>-<region>` (bootstrap asset bucket, ×4). Lambda zips and templates go here, with a lifecycle rule expiring noncurrent objects after 30 days. There is no bootstrap ECR use: no Docker image assets, and Python bundling is done locally in CI.
- `qmath-<env>-web-releases`: SPA tarballs per SHA, 90-day expiry.
- `qmath-dev-previews`: PR previews, 14-day expiry.
- SSM Parameter Store namespace `/qmath/<env>/…` (standard tier, free) for cross-stack contracts, plus per-module migration state stored as `_meta#migrations` items in each module's own table.
- GitHub run artifacts (`cdk.out`, 7 days). CloudFormation stack history.

**Events:**
- **Emits (optional):** `qmath.platform` / `platform.deployment.completed` `{module, env, sha, startedAt, finishedAt, result}` on `qmath-<env>-domain`.
- **Consumes:** none at runtime.
- **CI enforces event contracts:** each module declares `publishes[]` and `consumes[]` detail-types (for example `subscription.changed`, `exam.completed`) in `packages/contracts`. `QmathModuleService` grants `events:PutEvents` with condition `events:source = qmath.<module>`. `QmathEventConsumer` builds rules only from declared contract types, so an undeclared consumer fails synth.

**Migrations:**
- DynamoDB is schemaless, so "migrations" mean data reshapes. Each lives in `services/<m>/migrations/NNNN-<name>.ts`, is idempotent, and is bundled into `qmath-<env>-<m>-migrate`. That Lambda has 15-minute max runtime and segment-parallel scans; longer jobs hand off to a Step Functions Distributed Map. Run order: an on-demand DynamoDB backup (`CreateBackup`) first, then pending migrations in order, each recorded in `_meta#migrations`.
- Releases follow expand (new code reads old and new shapes) → backfill (migration) → contract (a later release removes old-shape reads).
- Changes to key schemas or GSIs go through a new GSI or table plus backfill, never in-place replacement; the diff guard blocks replacement.
- Glue table and partition changes are CDK-managed (partition projection), with no runtime migration.

## 6. Cost drivers

| Item | 1k students | 10k students | Assumptions |
|---|---|---|---|
| GitHub Actions minutes | USD 0 (inside 3,000 min of GitHub Team) | USD 0–8 | About 120 runs/month × ~15 min ≈ 1,800 min; overage USD 0.008/min Linux |
| GitHub Team seats (not AWS) | USD 12 | USD 20 | 3 seats now, 5 later at USD 4/seat. Needed for environments and required reviewers on a private repo; verify the plan (see §11) |
| CodeDeploy (Lambda) | USD 0 | USD 0 | Free for Lambda deployments |
| CloudFormation | USD 0 | USD 0 | AWS resource types only; ~70 custom-resource invocations/month are negligible |
| Pre-traffic hooks and migration Lambdas | < USD 0.10 | < USD 0.50 | A few hundred invocations/month |
| CDK asset and release buckets (both accounts, both regions) | ~USD 0.50 | ~USD 1 | < 15 GB with lifecycle |
| PR preview distribution and bucket (dev) | ~USD 0.20 | ~USD 0.20 | Negligible traffic; free invalidation quota |
| CloudFront invalidations | USD 0 | USD 0 | ~200 paths/month, under 1,000 free |
| SSM Parameter Store (standard) and SSM Automation | USD 0 | USD 0 | Standard parameters free; Automation steps well within free tier |
| Secrets Manager (CI test user, dev) | USD 0.40 | USD 0.40 | 1 secret |
| AWS Budgets | USD 0 | ~USD 0.20 | First 2 action-enabled budgets free; extra budgets USD 0.02/day each |
| **Delivery total (AWS)** | **≈ USD 1–2/month** | **≈ USD 2–3/month** | Plus GitHub seats |
| *Alternative: CodePipeline V2 + CodeBuild* | *≈ USD 10–15* | *≈ USD 20–30* | *USD 0.002/action-min, CodeBuild `arm1.small` ≈ USD 0.0034/min × 1,800 min, about 12 pipelines for per-module independence, KMS CMK USD 1 for cross-account artifacts* |

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| Bad Lambda code reaches prod | One module (NFR-02) | Pre-traffic hook smoke test. The canary sends 10 % for 5 min, and alarms trigger auto-rollback. At < 1k students, canary traffic is too thin for rate alarms, so alarms use absolute error counts (≥ 3) and the hook is the main gate. `RB-06` repoints the alias by hand in about 1 min |
| CloudFormation update fails | One stack | Automatic rollback. If the stack is stuck in `UPDATE_ROLLBACK_FAILED`, the runbook path is `cdk rollback <stack>` (with `--orphan` only by reviewed decision). Never `--express` or hotswap in prod (enforced by the wrapper script and SCP) |
| Accidental replacement or deletion of a table, pool or bucket | Data loss for a module | Data and Svc stacks are separate. Data stacks have termination protection, `RETAIN`, DynamoDB `deletionProtection` and Cognito `deletionProtection: ACTIVE`. The diff guard rejects any `Replacement: True` or `Remove` on `AWS::DynamoDB::Table`, `AWS::S3::Bucket`, `AWS::Cognito::UserPool`, `AWS::KMS::Key` or `AWS::Events::Archive` unless the PR carries the `allow-stateful-change` label and a second CODEOWNER approves. Construct IDs of stateful resources are frozen, and refactors use `cdk refactor`. PITR and daily Backup cover the rest |
| Cross-stack deadlock (deadly embrace) | Pipeline blocked | No exports; SSM parameters only. A lint rule bans `Fn.importValue` and passing constructs across stacks inside `infra/lib/modules/**`. The edge cross-region refs are limited to static cert and WAF ARNs |
| Foundation change breaks modules | Potentially all modules | Foundation runs first in its own job. Module jobs run only after it succeeds. Shared-construct changes fan out to all modules with `max-parallel: 3`, and prod waits on dev success for all of them |
| Bad data migration | One module's table | On-demand backup before the run. Migrations are idempotent and resumable through the `_meta` cursor, and expand/contract means old code still works. Restore is `RB-01` (PITR to a new table, then repoint the SSM table-name parameter, then redeploy Svc), within the RTO of 1 working day |
| Bad SPA release | Student or admin UI | Previous tarball re-synced plus an `index.html` invalidation (< 3 min). Hashed assets are immutable, so old clients keep working |
| GitHub Actions outage | No deploys; runtime unaffected | Documented break-glass: an Identity Center `QmathAdmin` (MFA) runs the same `scripts/deploy.sh` from a laptop against the same commit. Runbooks stay callable directly in SSM |
| OIDC role misconfiguration (too broad `sub`) | Prod compromise risk | `StringEquals` on the exact `sub`, IAM Access Analyzer policy checks in CI (`aws accessanalyzer validate-policy` on synthesized roles), quarterly review |
| Concurrent deploys of the same module | Stack lock and conflicts | `concurrency: group: deploy-${env}-${module}`, `cancel-in-progress: false` (queued) |
| A Lambda alias is not used by a trigger, so the canary does not cover it | Untested traffic path | `QmathModuleService` points API integrations, ESMs, EventBridge targets and Scheduler targets at alias `live`, never `$LATEST`, and cfn-guard checks this |

## 8. eu-north-1 availability notes

- **us-east-1 is used only for edge control-plane artifacts:** ACM certificates for CloudFront (`app.`, `admin.`, `auth.`) and CLOUDFRONT-scope WAF web ACLs must live there. No student data is stored in us-east-1. Bootstrap both regions in each account. The `crossRegionReferences` mechanism adds a small SSM writer/reader custom-resource Lambda in us-east-1, which holds no personal data.
- **WAF logging for the CloudFront-scope ACLs** may require us-east-1 destinations for CloudWatch Logs or Firehose. WAF logs contain client IPs (personal data). This is flagged to Security; preferred option is an S3 destination in eu-north-1 if supported, otherwise sampled requests only or short-retention logs.
- **Lambda@Edge is avoided.** It replicates to all regions and writes logs in edge regions. CloudFront Functions handle SPA routing, headers and preview host mapping.
- CodeDeploy (Lambda), CloudFormation, SSM Automation, AppConfig, AWS Backup and Secrets Manager are all available in eu-north-1. CodePipeline V2 and CodeBuild are also available there if the alternative in ADR-D1 is ever chosen.
- GitHub-hosted runners run outside the EU (GitHub-managed). They handle only source code and build artifacts, never student data. Integration tests use synthetic users in dev only. If needed later, self-hosted runners on CodeBuild in eu-north-1 can be used.
- AWS Budgets and Cost Explorer are global (billing data in us-east-1). This is acceptable because it is not student data.

## 9. Diagram notes

- **Groups:** "GitHub" (repo, Actions workflows `ci.yml`, `deploy.yml`, `ops-run.yml`, environments `dev`/`prod`/`prod-ops`). "Management account" (Organizations, Identity Center, org CloudTrail, `QmathOrg` budget). "Dev account" and "Prod account", each with sub-groups "us-east-1 (edge)" and "eu-north-1".
- **Nodes per workload account:** IAM OIDC provider; roles `qmath-gh-deploy`, `qmath-gh-web`, `qmath-gh-ops`; CDKToolkit (qualifier `qmath`) ×2 regions; stack boxes Edge (us-east-1), Security, Bus, Platform, Observability, Budgets, Backup, Ops, `<Module>-Data`/`<Module>-Svc` pairs (draw one expanded pair for "tutor" and a stacked "×10" icon), StudentWeb, Admin-Data/Svc/Web; CodeDeploy app per module; SSM Parameter Store `/qmath/<env>/*` (central hub); S3 `web-releases`; SSM Automation runbooks.
- **Edges:**
  - (1) GitHub Actions → OIDC → `qmath-gh-deploy` → `cdk-qmath-deploy-role` → CloudFormation → stacks (solid).
  - (2) GitHub Actions → `qmath-gh-web` → S3 web bucket → CloudFront invalidation.
  - (3) Producer stacks → SSM parameters → consumer stacks (dashed "deploy-time resolve", no exports).
  - (4) Edge (us-east-1) → StudentWeb/AdminWeb (dashed "cross-region ref: cert + WebACL ARN").
  - (5) CloudFormation → CodeDeploy → Lambda alias `live` (10 % → 100 %) with alarm → rollback loop.
  - (6) `prod-ops` → `qmath-gh-ops` → SSM Automation → `aws:approve` ← Identity Center MFA approver.
  - (7) Prod hosted zone → NS delegation → dev hosted zone.
- **Pipeline swimlane diagram (separate page):** lint/typecheck → unit tests → contract check → `cdk synth --strict` + cdk-nag → cfn-guard + Access Analyzer → gitleaks/OSV/Semgrep → [artifact] → deploy dev (foundation → modules matrix ∥ web) → migrations → integration tests → ⏸ approval (`prod`) → deploy prod (canary) → smoke → `platform.deployment.completed`.
- Colour stateful stacks (Data, Security, Bus, Backup) differently from stateless ones, with a lock icon for termination protection.

## 10. ADR candidates

- **ADR-D1 CI/CD orchestrator.** Options: (a) GitHub Actions with OIDC; (b) CodePipeline V2 + CodeBuild in a tooling account with cross-account trust; (c) CDK Pipelines (self-mutating, on CodePipeline). **Recommendation: (a).** AWS cost is about USD 0 against USD 10–30. One tool covers PR checks, previews and deploys. Native path filters and matrices give per-module independence without about 12 pipelines. There is no tooling account, no cross-account KMS/S3/role triple, and no CodeConnections OAuth step. CDK Pipelines' single-pipeline model works against NFR-01 independence and costs more. Revisit if GitHub plan limits or a data-residency rule on build runners appear.
- **ADR-D2 Monorepo tooling.** pnpm + Turborepo vs Nx vs polyrepo. **Turborepo:** minimal config, affected filtering, and GitHub cache for remote caching. Polyrepo is rejected because it would make contract sharing and atomic cross-module changes painful.
- **ADR-D3 Cross-stack references.** CloudFormation exports vs SSM parameters vs a single big stack. **SSM parameters** (deploy-time resolution), with no exports except the static us-east-1 edge refs. This prevents deadly embrace and allows independent module deploy order.
- **ADR-D4 Stack granularity.** One stack per module vs Data/Svc split per module vs per-layer stacks. **Data/Svc split:** a stateless redeploy can never touch data, termination protection applies where it matters, and there are ~31 stacks/env, well under CloudFormation limits.
- **ADR-D5 Shared HTTP API vs API per module.** One student HTTP API in Platform, with modules attaching routes from their own Svc stacks, vs one API per module behind CloudFront path routing. **Shared API + per-module routes:** one domain and authorizer, one throttling surface, and route-level isolation is enough. Per-module APIs remain possible later without client changes, through the custom domain's API mappings. The admin API stays separate (FR-ADM-01).
- **ADR-D6 Lambda release strategy.** AllAtOnce vs CodeDeploy canary vs linear. **Prod `Canary10Percent5Minutes`** with pre-traffic hook and alarm rollback. Dev uses AllAtOnce. The tutor and exams graders may use `Linear10PercentEvery1Minute` later when traffic supports it.
- **ADR-D7 Build-once promotion.** Synth per environment at deploy time vs one assembly with two Stages promoted. **One assembly** gives an identical artifact in dev and prod and needs no lookups.
- **ADR-D8 Ephemeral environments.** Full per-PR stacks vs none vs frontend-only previews. **Frontend-only previews plus a shared dev account.** Full stacks would add Cognito pools, domains, about 30 stacks and 15–25 min deploys per PR for little gain. Developers may deploy a personal sandbox of one Svc stack (`-c sandbox=<user>`) into dev, auto-destroyed nightly by a scheduled workflow.
- **ADR-D9 Maintenance tooling.** Ad-hoc scripts on laptops vs SSM Automation via CI vs an admin UI. **SSM Automation documents in git, deployed by CDK, started only through the `prod-ops` GitHub environment (2 reviewers), with `aws:approve` (Identity Center MFA) for destructive runbooks.** This gives an audit trail in CloudTrail and GitHub, with no standing prod write access.

Initial runbook catalog (`runbooks/`):
- RB-01 restore table from PITR and cut over.
- RB-02 force maintenance mode for a module (AppConfig deployment, fallback if the admin UI is down).
- RB-03 redrive DLQ (`sqs:StartMessageMoveTask`).
- RB-04 rotate a Stripe or IdP secret.
- RB-05 replay a GDPR erasure for a user ID.
- RB-06 Lambda alias rollback.
- RB-07 SPA rollback and invalidate.
- RB-08 temporary AI spend-cap override (bounded).
- RB-09 disable a Cognito user and revoke tokens.
- RB-10 export CloudFormation drift report (`cdk drift --fail`, scheduled weekly).

## 11. Interfaces with other domains / open risks

- **Security/Identity:**
  - SCPs: deny non-EU regions except us-east-1 for ACM, WAF, CloudFront, IAM and Budgets; deny `cloudformation:*` in prod except `cdk-qmath-*` and break-glass.
  - `QmathWorkloadBoundary` content.
  - Identity Center permission sets `QmathDeveloper`, `QmathReadOnly`, `QmathOpsApprover`, `QmathAdmin`.
  - WAF logging region (§8).
  - Whether the admin SPA uses a separate registrable domain instead of `admin.qmath.<tld>`. The brief says "different domain", and Edge and Platform stacks can host a second zone.
- **Every module team:** must use `QmathModuleService`, `QmathModuleData` and `QmathEventConsumer`; declare events in `packages/contracts`; keep migrations idempotent; provide a pre-traffic smoke handler and integration tests runnable against dev.
- **Observability:** owns the alarm thresholds feeding CodeDeploy rollback, the CloudWatch Synthetics canaries (prod uptime), and the dashboard layout. This design supplies the per-module alarm and widget hooks.
- **Resilience/Backup:** relies on the `qmath:backup=daily` tag from `QmathModuleData`. `RB-01` restore procedure and RTO rehearsal should run quarterly in dev.
- **Frontend:** `config.json` runtime-config contract (API URL, Cognito IDs, AppConfig flags endpoint), CSP header list, and the i18n bundle layout (hashed).
- **Open risks:**
  - **GitHub plan.** Required reviewers on environments in *private* repos may need a paid tier (Team or Enterprise, depending on current GitHub plan rules). Confirm before adoption. Fallback: approval through a protected `release/prod` branch with CODEOWNERS review, or a CodePipeline manual-approval action just for prod.
  - **Canary signal at low traffic.** 10 % of near-zero traffic gives weak alarm statistics, so the pre-traffic hook is the real gate until about 10k students.
  - **SymPy Lambda bundling.** Python dependencies with native wheels need arm64-compatible bundling (`uv pip install --platform manylinux2014_aarch64 --only-binary=:all:`). Keep the zip under 250 MB unzipped, or switch to a container image, which would need bootstrap ECR (+ ~USD 0.10/month).
  - **Path-filter limit.** CodePipeline's 100-file evaluation limit does not apply to GitHub Actions, but very large PRs touching `packages/cdk-constructs` intentionally trigger all-module deploys (about 30–40 min end to end).
  - **The USD 3,000 figure** in the SRS does not affect delivery design. Delivery AWS cost is about USD 2/month at either scale.
