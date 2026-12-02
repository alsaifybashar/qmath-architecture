# 07 — Observability & Cost

> Scope: NFR-09, FR-ADM-05, FR-AI-04 (spend-cap integration), C-06 (budget), NFR-04, NFR-12 (backup cost). Design only. All USD figures are **estimates** from public list prices for eu-north-1 as best known (the pricing MCP server was unavailable). Re-check them in the AWS Pricing Calculator before committing. The arithmetic was done with a script (`cost.py` model, assumptions in §6).

## 1. Summary

- **One observability stack per account** (`qmath-<env>-observability` CDK stack) owns SNS topics, dashboards, the canary, cross-module alarms and the log-retention guard. Each module stack owns its own log groups, alarms and EMF metrics through a shared CDK construct `QmathMonitoredFunction`, so modules stay independently deployable (NFR-01).
- **Logs are the hidden cost driver, so every log group is created explicitly in CDK with a retention period.** Prod uses 14–90 days, dev 7 days. A CDK Aspect fails `cdk synth` when a log group has no retention. Lambda uses JSON logging with app level INFO and system level WARN, and Powertools debug sampling is set to 1%. Prompts, answers and PII are never logged.
- **Lambda Powertools (TypeScript, plus Python for the SymPy grader)** provides Logger, Metrics (EMF), Tracer and Parameters. EMF publishes about 40 low-cardinality business metrics in namespace `Qmath`: AI tokens and cost per model and tier, quota rejections, exam submissions, sign-ups and subscription events. Cardinality is fixed by design, so metric cost does not grow with students.
- **Tracing is selective.** X-Ray active tracing is on for tutor, exams/AI grading, billing webhook and notifications. It is pass-through for high-volume read paths (content, analytics ingest). Dev traces 100%. Estimated prod cost is USD 0–5/month.
- **Uptime monitoring has two cheap layers.** A Route 53 HTTPS health check (multi-region vantage, 30 s) runs on `/api/health`. One Synthetics API canary runs every 30 minutes for a deeper check (public catalog, Cognito JWKS, admin SPA). The combined cost is about USD 4–5/month. A canary every 5 minutes would cost about USD 10/month and adds little value at 99.5% best effort.
- **Alarms route to SNS email in two tiers.** `qmath-prod-alarms-critical` handles customer-facing failures and spend-cap breaches. `qmath-prod-alarms-warning` handles DLQs, analytics, SES reputation and EMF errors. A billing topic in us-east-1 receives Budgets and Cost Anomaly Detection alerts. A composite alarm `prod-platform-degraded` reduces page noise.
- **The admin health and cost view (FR-ADM-05) never calls paid APIs per page view.** Health data comes from `GetMetricData` and `DescribeAlarms`, cached for 5 minutes. Costs come from a daily Cost Explorer snapshot (about 5 calls per day, ≈ USD 1.5/month) written to the admin DynamoDB table. Real-time AI spend is read from the tutor's DynamoDB spend counter. CUR 2.0 with Athena is deferred until about 10k students.
- **Cost controls have four layers.** (1) The application-level AI spend cap in DynamoDB is the hard, real-time control. (2) AWS Budgets (org USD 300, prod USD 250, dev USD 50, Bedrock USD 120, plus per-module tag budgets) give alerts with up to a day of lag. (3) Budget actions deny Bedrock automatically in dev and with manual approval in prod. (4) Cost Anomaly Detection runs per service, per account and per `qmath:module` tag.
- **Cost model.** At **1k students** the whole org (prod, dev and management) costs about **USD 200–260/month, midpoint ≈ 232** (≈ 222 after Always-Free offsets). That is inside C-06, and AI is about 45% of it. At **10k students** the cost is about **USD 985–1,485/month**, which **exceeds USD 300**. Non-AI prod alone is ≈ USD 318. Mitigations are listed in §6. At that scale the platform costs about USD 0.11 per student per month against SEK 100–200 per paying student.
- **Bedrock cost allocation uses Bedrock application inference profiles.** There is one taggable profile per feature/tier (for example `tutor-free`, `tutor-paid`, `exam-grading`) copied from the EU cross-region profile. This makes Bedrock spend visible per module and tier in Cost Explorer and Budgets. It needs coordination with the AI agent.

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| `QmathMonitoredFunction` construct | CDK (TS) + Lambda + CloudWatch | Creates an explicit `LogGroup` (`/aws/lambda/qmath-<env>-<module>-<fn>`) with retention and KMS key `alias/qmath-logs`. Sets `loggingFormat: JSON`, `applicationLogLevel: INFO` (prod) or `DEBUG` (dev), `systemLogLevel: WARN`, the Powertools env vars, tracing mode per module, and default alarms (error rate, throttles, p95 duration). | platform/observability (used by all modules) | NFR-09, NFR-01, NFR-11 |
| Log retention guard | CDK Aspect + AWS Config managed rule `cw-loggroup-retention-period-check` | The Aspect fails synth when a `LogGroup` has no retention or a retention above 400 days (except approved exceptions). The Config rule catches drift and any log group created outside CDK. | observability | NFR-09, NFR-04 |
| Structured logging | Powertools Logger | Required keys: `service`, `env`, `module`, `correlation_id`, `xray_trace_id`, `route`, `status`, `latency_ms`, `tier`, `pseudo_uid` (HMAC of `sub`, never email). `POWERTOOLS_LOGGER_LOG_EVENT=false`, `POWERTOOLS_LOGGER_SAMPLE_RATE=0.01`. A redaction formatter drops `email`, `name`, `prompt`, `answer` and `Authorization`. | all modules | NFR-09, PRV-03 |
| Business metrics | Powertools Metrics → EMF → CloudWatch namespace `Qmath` | A single dimension set per metric. `ColdStart` metric disabled. No user, session or request IDs as dimensions. Metric list in §5. | tutor, exams, auth, billing, analytics, notifications | NFR-09, FR-AI-02/03/04, FR-EXM-03/04 |
| AI spend gauge | Lambda `qmath-prod-tutor-spend-publisher` (EventBridge Scheduler, every 5 min) | Reads `GLOBAL#<yyyy-mm>` spend counter in the tutor table and publishes `AISpendMonthToDateUSD` and `AISpendCapUSD`. | tutor | FR-AI-04, NFR-09 |
| Tracing | X-Ray via Powertools Tracer (Lambda active tracing) | Active tracing on: tutor, exam-grade-sympy, exam-grade-ai, billing-webhook, notifications. PassThrough on: content, analytics-ingest, gamification, planner reads. `POWERTOOLS_TRACER_CAPTURE_RESPONSE=false` (no PII in traces). Dev: active on all. | observability (policy), modules (code) | NFR-09 |
| Uptime: health check | Route 53 health check `qmath-prod-api-health` | HTTPS on `app.qmath.<tld>/api/health` with string match `"ok"`, 30 s interval, failure threshold 3. The `/api/health` handler checks the DynamoDB `GetItem` and AppConfig reachability and never calls Bedrock. The alarm is in us-east-1. | observability | NFR-09, C-07 |
| Uptime: canary | CloudWatch Synthetics `qmath-prod-api-canary` | `syn-nodejs-puppeteer` (latest) multi-check/API blueprint, every 30 min (`rate(30 minutes)`). Steps: SPA `index.html` 200, `GET /api/content/catalog` 200, Cognito JWKS 200, admin SPA returns 403 from a non-allow-listed IP (proves the WAF rule). Artifacts bucket with a 14-day lifecycle, no VPC. | observability | NFR-09, FR-ADM-01 |
| Dashboards | CloudWatch dashboards `qmath-prod-ops`, `qmath-prod-ai`, `qmath-prod-cost` (dev: `qmath-dev-ops`) | Three dashboards, within the free allowance (verify the current Always-Free limits). Contents in §9. | observability | NFR-09 |
| Alarm routing | SNS `qmath-prod-alarms-critical`, `qmath-prod-alarms-warning` (eu-north-1), `qmath-billing-alerts` (us-east-1, management account) | Email subscriptions to the ops distribution list, SSE-KMS (`alias/qmath-ops`). Topic policy allows `cloudwatch.amazonaws.com`, `budgets.amazonaws.com` and `costalerts.amazonaws.com` with `aws:SourceAccount`. | observability | NFR-09 |
| Admin monitoring API | Lambda `qmath-prod-admin-monitoring` behind the admin HTTP API | Routes `GET /admin/health`, `GET /admin/costs`, `GET /admin/ai-spend`, `PUT /admin/ai-cap` (writes to AppConfig, group `superadmin`). Responses cached for 5 min (in-memory plus a DynamoDB item with TTL). | admin | FR-ADM-05, FR-ADM-06, NFR-09 |
| Cost snapshot job | Lambda `qmath-prod-admin-cost-snapshot` (Scheduler `cron(0 6 * * ? *)` UTC) | Calls Cost Explorer `GetCostAndUsage` (DAILY, `UnblendedCost`, credits/refunds excluded) grouped by SERVICE, by TAG `qmath:module` and by LINKED_ACCOUNT, plus `GetCostForecast`. About 5 calls per day. Writes `COSTSNAP#<date>` to the admin table. Optionally assumes the `qmath-cost-reader` role in the management account for the org view. | admin | FR-ADM-05, NFR-09 |
| AI spend reconciliation | Same job | Compares yesterday's metered AI cost (DynamoDB) with Cost Explorer `Amazon Bedrock` cost, publishes `AISpendDriftPct`, and alarms above 15% (the price table in AppConfig is stale). | admin + tutor | FR-AI-04 |
| Budgets | AWS Budgets (management account, us-east-1 API) | Defined in §4/§6: `qmath-org-total` 300, `qmath-prod` 250, `qmath-dev` 50, `qmath-bedrock` 120 (service = Amazon Bedrock), per-module tag budgets (tutor 130, exams 25, analytics 15). ACTUAL alerts at 50/80/100% and FORECASTED at 100%. | management/FinOps | C-06, NFR-09 |
| Budget actions | AWS Budgets actions (two action-enabled budgets, free) | `qmath-dev-bedrock` at 100% applies the SCP `DenyBedrockInvoke` to the dev OU (automatic). `qmath-prod-bedrock` at 110% attaches the IAM deny policy `qmath-deny-bedrock` to the tutor and grading roles (**requires manual approval**). | management/FinOps | FR-AI-04, C-06 |
| Cost Anomaly Detection | AWS Cost Anomaly Detection | Monitors: `AWS services` (dimensional), `linked-accounts` (prod, dev), and a cost-allocation-tag monitor on `qmath:module`. Subscriptions: immediate SNS alert when impact ≥ USD 10 **and** ≥ 20%, plus a daily email summary when impact ≥ USD 5. Free. | management/FinOps | NFR-09 |
| Cost allocation tags | Organizations tag policy + CDK `Tags.of()` + Billing cost-allocation-tag activation | Tags `qmath:env`, `qmath:module`, `qmath:owner`, `qmath:data-class`. Also activate the AWS-generated tag `aws:cloudformation:stack-name`. The tag policy enforces allowed values. | platform / every stack | NFR-09, NFR-11 |
| Bedrock application inference profiles | Bedrock | `qmath-prod-tutor-free`, `qmath-prod-tutor-paid`, `qmath-prod-exam-grading` copied from the EU cross-region system profile and tagged `qmath:module` plus `qmath:tier`. | tutor/exams (AI agent) | FR-AI-02/03/04, NFR-09 |
| Org cost data (deferred to about 10k) | Data Exports CUR 2.0 → S3 (eu-north-1) → Glue table (CDK-defined, no crawler) → Athena workgroup `qmath-finops` | Parquet, daily, resource IDs included. Athena per-query bytes-scanned limit of 1 GB. | management/FinOps | NFR-09 |
| Athena cost guard | Athena workgroups `qmath-analytics`, `qmath-finops` | `BytesScannedCutoffPerQuery` = 1 GB (analytics 5 GB), results bucket lifecycle 7 days, workgroup metrics enabled. | analytics/FinOps | NFR-04 |

## 3. Connections & flows

1. **Lambda → CloudWatch Logs** (async, Lambda service writes). Powertools JSON lines with EMF blobs go to `/aws/lambda/qmath-<env>-<module>-<fn>`. CloudWatch extracts EMF metrics into `Qmath`. Auth uses the Lambda execution role (`logs:CreateLogStream`/`PutLogEvents` only on its own log group, which CDK pre-creates).
2. **API Gateway HTTP API → CloudWatch Logs** (async). Access logs go to `/qmath/<env>/apigw/<api>` in a compact JSON format (`requestId`, `routeKey`, `status`, `integrationLatency`, `responseLatency`, `ip` truncated /24). Retention is 14 days.
3. **Lambda → X-Ray** (async, UDP to the Lambda X-Ray daemon). Only sampled requests are sent, using the Lambda default rule of first request per second plus 5% for functions with active tracing. HTTP APIs do not emit X-Ray segments, so traces start at Lambda. The correlation ID is propagated in EventBridge `detail.meta.correlationId` and SQS message attributes.
4. **Tutor Lambda → DynamoDB `qmath-<env>-tutor`** (sync, IAM). After each Converse call it runs `UpdateItem ADD spendMicroUSD :c` on `GLOBAL#<yyyy-mm>` and on the user daily and monthly counters, with `ConditionExpression spendMicroUSD < :cap`. It then emits EMF `AITokensInput/Output`, `AICostMicroUSD` and `QuotaRejections`. (The AI agent owns the quota logic. This domain owns the metrics and alarms.)
5. **Scheduler → `tutor-spend-publisher`** (async, every 5 min, Scheduler role). It reads the global counter and publishes the `AISpendMonthToDateUSD` gauge. Alarms fire at 80% (warning) and 100% (critical).
6. **CloudWatch alarm → SNS → email** (async). Critical and warning topics use `cloudwatch.amazonaws.com` as principal with an `aws:SourceArn` condition.
7. **Route 53 health check → CloudWatch (us-east-1) alarm → SNS `qmath-billing-alerts`/`qmath-uptime-us-east-1` → email** (async). This topic carries no student data.
8. **Synthetics canary → CloudFront `app.`/`admin.` endpoints** (sync HTTPS, unauthenticated public paths only). Results go to `CloudWatchSynthetics` metrics and the alarm `prod-canary-failed` (2 of 2 datapoints).
9. **Admin SPA → admin HTTP API → `admin-monitoring` Lambda** (sync HTTPS, Cognito **admin pool** JWT authorizer with group claim `ops` or `superadmin`, behind the admin WAF IP allow-list). The Lambda calls CloudWatch `GetMetricData` (about 30 metric queries per refresh) and `DescribeAlarms`, both cached for 5 min. It reads `COSTSNAP#*` and the AI-spend counter from DynamoDB.
10. **Scheduler → `admin-cost-snapshot` → Cost Explorer (`ce.us-east-1.amazonaws.com`)** (sync, daily, IAM `ce:GetCostAndUsage`/`ce:GetCostForecast`). For the org view it optionally runs `sts:AssumeRole` into the management account role `qmath-cost-reader`. Results go to the admin table.
11. **Budgets / Cost Anomaly Detection → SNS `qmath-billing-alerts` (us-east-1) → email** (async). Budget actions: Budgets → Organizations SCP attach (dev, automatic) or IAM policy attach in prod (after approval in the Budgets console), using the role `qmath-budgets-action`.
12. **Admin `PUT /admin/ai-cap` → AppConfig** (`qmath-prod-tutor` / `ai-limits` profile) (sync). It starts a deployment with strategy `AllAtOnce`. The tutor reads the cap through the AppConfig Lambda extension (45 s poll). An admin audit event goes to the admin audit log (security domain).
13. **(Phase 2, about 10k) Data Exports → S3 `qmath-mgmt-cur-<acct>` → Athena** (async daily, Data Exports service principal). Queries come from the FinOps workgroup or the cost-snapshot job.

## 4. Security & IAM boundaries

- **Who can read telemetry.** Developers use Identity Center (MFA) with permission set `QmathDeveloper`: CloudWatch read and Logs Insights in dev, read-only in prod. `QmathOperator` (prod) can also acknowledge alarms and set `cloudwatch:DisableAlarmActions` with a session tag. No one gets `logs:DeleteLogGroup` or `logs:PutRetentionPolicy` in prod except the CDK deploy role (an SCP denies the rest). This meets NFR-10.
- **`admin-monitoring` role.** Allowed: `cloudwatch:GetMetricData` and `cloudwatch:DescribeAlarms` (Resource `*`, read-only), `dynamodb:GetItem/Query` on the admin table and `GetItem` on the tutor table key prefix `GLOBAL#` (via `dynamodb:LeadingKeys`), `appconfig:StartDeployment` only on the `ai-limits` profile. Denied: Logs Insights (avoids per-GB scan cost and PII exposure).
- **`admin-cost-snapshot` role.** Allowed: `ce:GetCostAndUsage`, `ce:GetCostForecast`, `dynamodb:PutItem` on the admin table, and `sts:AssumeRole` on `arn:aws:iam::<mgmt>:role/qmath-cost-reader`. That role trusts only this function's role ARN, uses an external ID, and allows only `ce:Get*`.
- **Budget actions role** `qmath-budgets-action` trusts `budgets.amazonaws.com` with `aws:SourceAccount` = management account. It can attach only `DenyBedrockInvoke` / `qmath-deny-bedrock`.
- **Encryption.** Log groups use CMK `alias/qmath-logs` (key policy grants `logs.eu-north-1.amazonaws.com` with an encryption-context condition on the log group ARN). SNS uses `alias/qmath-ops`. Canary artifacts and CUR buckets use SSE-S3 with bucket keys (no PII). EMF and X-Ray data hold no direct identifiers.
- **Privacy in telemetry (PRV-03, PRV-07).** Logs, metrics and traces carry `pseudo_uid` only. Tutor prompts and answers are never logged; they are stored only as FR-AI-05 data under the tutor domain's retention. **Bedrock model invocation logging stays disabled** in prod; in dev it is enabled to S3 with a 7-day lifecycle. WAF logs contain IP addresses, so log only BLOCK/COUNT actions through a logging filter (see §8 for region).
- **Secrets.** No observability component needs secrets. The SNS email endpoints are configuration, not secrets.

## 5. Data stores & events

**Stores owned**

| Store | Retention | Notes |
|---|---|---|
| `/aws/lambda/qmath-prod-*` (general) | 30 days | Standard log class (required for EMF extraction) |
| `/aws/lambda/qmath-prod-analytics-ingest`, `-content-*` | 14 days | Highest volume, lowest diagnostic value |
| `/aws/lambda/qmath-prod-billing-*` | 90 days | Stripe dispute and troubleshooting window. Stripe IDs only. |
| `/aws/lambda/qmath-prod-admin-*` | 90 days | Application logs. The authoritative admin audit trail is the S3 Object Lock log (security domain). |
| `/qmath/prod/apigw/*` access logs | 14 days | |
| `/aws/lambda/cwsyn-*` canary, `/aws/kinesisfirehose/*` errors | 14 days | |
| `aws-waf-logs-qmath-prod` (BLOCK/COUNT only) | 30 days | See §8 |
| All dev log groups | 7 days (API access logs 3 days) | |
| Canary artifacts S3 `qmath-prod-canary-<acct>` | lifecycle 14 days | |
| CloudFront standard logs v2 → S3 `qmath-prod-edge-logs-<acct>` (eu-north-1, Parquet) | lifecycle 30 days | Student distribution only |
| Admin table items `COSTSNAP#<date>`, `HEALTHCACHE#<key>` | 400 days / TTL 5 min | In the admin module's table |
| CUR 2.0 bucket (Phase 2) | 13 months | Management account |

**Custom metrics (`Qmath` namespace, about 40 billed series)**

| Metric | Unit | Dimensions | Emitter |
|---|---|---|---|
| `AITokensInput`, `AITokensOutput` | Count | `Model`, `Tier` | tutor, exam-grade-ai |
| `AICostMicroUSD` | Count | `Model`, `Tier` | tutor, exam-grade-ai |
| `AISpendMonthToDateUSD`, `AISpendCapUSD` | None (gauge) | none | spend-publisher |
| `QuotaRejections` | Count | `Tier`, `Reason` (`daily`/`monthly`/`global_cap`) | tutor |
| `TutorRequests`, `TutorTTFTMs` | Count / Milliseconds | `Model` | tutor |
| `GuardrailInterventions` | Count | none | tutor |
| `ExamSubmissions` | Count | `SubmitType` (`manual`/`auto`) | exams |
| `GradingDurationMs` | Milliseconds | `Grader` (`sympy`/`ai`) | exams |
| `GradingFailures` | Count | `Grader` | exams |
| `SignUps` | Count | `Provider` | auth (Cognito post-confirmation trigger) |
| `SubscriptionEvents` | Count | `Type` (`created`/`cancelled`/`payment_failed`) | billing |
| `AnalyticsEventsAccepted`, `AnalyticsEventsDropped` | Count | none | analytics-ingest |
| `EmailsSent` | Count | none | notifications |
| `ActiveStudentsDaily` | Count | none | analytics (daily job) |
| `AISpendDriftPct` | Percent | none | admin-cost-snapshot |

**Events.** None are emitted by default. Consumed (optional, warning-level): `qmath.tutor` / `ai.globalcap.reached` (detail-type `AiGlobalCapReached`) to trigger an immediate SNS critical notification, and `qmath.billing` / `subscription.changed` for counting `SubscriptionEvents` if billing does not emit EMF itself. Event names must match the integration catalogue.

**Alarm catalogue (prod, about 35 alarm metrics plus 1 composite)**

| Alarm | Condition | Topic |
|---|---|---|
| `prod-api-5xx-rate` | metric math `5xx/Count > 2%`, 5 min, 3 of 3, `Count ≥ 20` | critical |
| `prod-api-p95-latency` | `Latency p95 > 2000 ms` excluding tutor routes, 3 of 5 | warning |
| `prod-<module>-errors` (×10) | Lambda `Errors/Invocations > 5%` with ≥ 10 invocations, 5 min | critical: auth, content, exams, billing. Warning: the rest. |
| `prod-lambda-throttles` | account `Throttles > 0`, 2 of 3 | critical |
| `prod-dlq-depth` | metric math SUM of all DLQ `ApproximateNumberOfMessagesVisible > 0` (≤ 10 metrics per alarm) | warning |
| `prod-ddb-errors` | SUM `SystemErrors` + `ThrottledRequests` across tables `> 0`, 2 of 3 | critical |
| `prod-canary-failed` | `SuccessPercent < 100`, 2 of 2, missing data = breaching | critical |
| `prod-health-check` (us-east-1) | Route 53 `HealthCheckStatus < 1`, 2 of 2 | critical |
| `prod-ai-spend-80` / `-100` | `AISpendMonthToDateUSD ≥ 0.8×cap` / `≥ cap` | warning / critical |
| `prod-ai-globalcap-rejections` | `QuotaRejections{Reason=global_cap} > 0` | critical |
| `prod-bedrock-throttles` | `AWS/Bedrock InvocationThrottles > 5` / 5 min | warning |
| `prod-tutor-ttft-p95` | `TutorTTFTMs p95 > 6000` | warning |
| `prod-ai-spend-drift` | `AISpendDriftPct > 15` | warning |
| `prod-ses-bounce` / `-complaint` | `Reputation.BounceRate > 0.05` / `ComplaintRate > 0.001` | critical |
| `prod-firehose-delivery` | `DeliveryToS3.Success < 1`, 3 of 3 | warning |
| `prod-emf-errors` | `AWS/Logs EMFValidationErrors > 0` | warning |
| `prod-stripe-webhook-errors` | billing-webhook `Errors > 0`, 2 of 2 | critical |
| `prod-platform-degraded` (composite) | `canary-failed OR health-check OR api-5xx-rate` | critical (the paging alarm; child alarms have actions suppressed) |

## 6. Cost drivers

**Usage assumptions (prod):** DAU = 35% of registered students and MAU = 70%. Per DAU per day: 150 API calls, 15 batched analytics posts (20 events each), 5 tutor messages, 0.3 exams of 20 answers, 20 domain events, 3 SPA loads (25 objects, 5 MB). The API is fronted by CloudFront so that WAF covers it, because WAF cannot attach to HTTP APIs. 10 emails per student per month. DynamoDB holds 2.5 GB per 1k students and S3 holds 20 GB of content plus 5 GB per 1k students. Lambda is arm64 at 512 MB and 120 ms for the API, and a tutor invocation waits about 12 s for Bedrock. Microsoft OIDC accounts for 15% of MAU (the OIDC free tier is small). Derived volumes at 1k / 10k: 1.73M / 17.3M API requests, 52.5k / 525k tutor messages, 4.6 / 46 GB logs, 114k / 1.14M traces.

**Unit prices used (eu-north-1, estimated):** HTTP API USD 1.11/M. Lambda USD 0.20/M plus USD 0.0000133/GB-s (arm64). DynamoDB USD 0.66/M WRU and USD 0.13/M RRU. Logs ingest USD 0.57/GB. Custom metric USD 0.30. Alarm metric USD 0.10. X-Ray USD 5/M traces. Canary USD 0.0012/run. WAF USD 5/ACL, USD 1/rule, USD 0.60/M requests. CloudFront EU USD 0.085/GB and USD 0.012/10k HTTPS requests (Always Free 1 TB / 10M requests). Firehose USD 0.031/GB plus USD 0.019/GB format conversion, with 5 KB record rounding. Backup USD 0.11/GB.

**Prod, per-service monthly estimate (USD)**

| Service | 1k students | 10k students | Notes |
|---|---|---|---|
| CloudFront | 0.40 | 22.24 | Inside the Always-Free 1 TB/10M at 1k. At 10k, requests above 10M are billed. Includes standard logs v2 to S3. |
| WAF (1 web ACL shared by both distributions, 6 rules) | 12.51 | 26.12 | CRS, KnownBadInputs, IpReputation, 2 rate-based rules, admin-host IP allow-list. No Bot Control. |
| Route 53 (zone + HTTPS health check) | 2.70 | 4.50 | Alias queries to CloudFront are free |
| Cognito (Essentials) | 0.82 | 15.00 | Direct and social users are inside the 10k-MAU free tier. Only OIDC (Microsoft) MAU is billed. Plus tier / threat protection is not enabled (would be +≈ USD 14 / 140). |
| API Gateway HTTP API | 1.92 | 19.23 | |
| Lambda (arm64, list price) | 6.80 | 68.04 | Roughly 60% is the tutor waiting on Bedrock |
| DynamoDB on-demand + PITR | 2.07 | 20.66 | |
| S3 | 1.10 | 6.68 | |
| Firehose (Parquet conversion) | 0.04 | 0.38 | Requires batching events into ≤ 5 KB records. No dynamic partitioning. |
| Athena | 0.60 | 5.10 | Partition projection, 1 GB per-query cutoff |
| Glue Data Catalog | 0.00 | 0.00 | CDK-defined tables, no crawlers |
| EventBridge bus + Scheduler | 0.21 | 2.10 | Scheduler is inside its free tier |
| SQS (10 queues) | 2.33 | 3.46 | **Mostly idle Lambda long-polling** (≈ 650k requests per queue per month) |
| SES | 1.00 | 10.00 | |
| Secrets Manager (4 secrets) | 1.70 | 1.70 | Cognito stores IdP secrets itself |
| KMS (4 CMKs) | 4.50 | 5.58 | S3 bucket keys reduce request charges |
| CloudWatch Logs | 2.78 | 27.85 | Retention per §5 |
| CloudWatch custom metrics (about 40) | 10.80 | 10.80 | Fixed cardinality, does not scale with users |
| CloudWatch alarms, dashboards and API | 4.50 | 4.50 | 3 dashboards within the free allowance |
| X-Ray (selective) | 0.07 | 5.22 | |
| Synthetics (1 canary every 30 min) | 1.93 | 1.93 | |
| GuardDuty | 3.70 | 10.00 | Management events, S3 and Lambda protection. No EKS/RDS/EC2. |
| Security Hub CSPM + AWS Config | 14.30 | 17.00 | FSBP standard only. Config uses daily (periodic) recording for high-churn types. |
| CloudTrail (org trail to S3) | 0.55 | 1.00 | First management-event copy is free. No data events except the audit bucket. |
| AWS Backup (DynamoDB: 7 daily + 5 weekly) | 2.64 | 26.40 | Full-table backups grow with data |
| AppConfig | 0.60 | 1.50 | |
| SNS (email) | 0.00 | 0.00 | |
| Budgets, Anomaly Detection, CE API | 1.50 | 1.50 | CE API is about 150 calls/month. Budgets have 2 free action-enabled budgets. |
| **Bedrock** (from AI agent) | **90.00** (60–120) | **700.00** (500–1,000) | Assumes 10k scales roughly linearly under tier quotas |
| **Bedrock Guardrails** (input content filter, ≈ 1.5 text units per message) | 11.81 | 118.12 | Confirm with the AI agent whether this is already in their figure |
| **Prod total** | **183.89** | **1,136.62** | Prod non-AI: 82.08 / 318.49 |

**Dev (prod-like stacks, near-zero traffic): ≈ USD 43.80/month.** WAF 7.05, Bedrock capped at 15 plus Guardrails (16.00), Security Hub/Config 6.00, CloudWatch metrics and alarms 3.50, SQS idle polling 2.20, KMS 2.10, GuardDuty 2.00, Secrets 1.65, everything else about 3.3. Dev has no canary, Backup, PITR or health check. **Management account ≈ USD 4** (CloudTrail S3, Config and GuardDuty baseline).

**Organization totals**

| Scenario | Low (Bedrock low) | Midpoint | High (Bedrock high) |
|---|---|---|---|
| 1k students (prod + dev + mgmt) | 201.69 | **231.69** (≈ 221.51 after Always-Free offsets ≈ 10) | 261.69 |
| 10k students (prod + dev + mgmt) | 984.42 | **1,184.42** | 1,484.42 |

**⚠ The budget is exceeded at 10k students. The total is far above USD 300, and prod non-AI cost alone (≈ 318) is above it.** The AI share is about 70%. For context, the platform costs about USD 0.11 per student per month (USD 0.032 non-AI), and 5% paid conversion at SEK 150 is roughly USD 7k/month in revenue. The SRS's USD 3,000 ceiling needs confirmation (open risk). Mitigations, roughly in order of impact:
1. **Bedrock:** tier quotas sized to the budget (free tier only on the cheapest model with a small daily quota), the router defaulting to the cheapest model, prompt caching of the lesson context (large input-token cut), a tighter `max_tokens`, and a global cap computed as a percentage of MRR (owned by the AI agent).
2. **Guardrails:** apply only input content filters with a short input, and use the denied-topic policy only on the paid model, or rely on the system prompt for output. Expected saving of ≈ USD 50–90 at 10k.
3. **Tutor Lambda memory 512 → 256 MB** (I/O-bound wait) saves ≈ USD 21 at 10k. Response streaming does not reduce GB-s, so keep the timeout tight.
4. **AWS Backup:** keep 7 daily backups only and rely on PITR (35 days) for older restores. Saves ≈ USD 11 at 10k. Set TTL or archive tutor Q&A to S3 after 90 days to shrink the tables.
5. **Logs:** move high-volume, non-EMF log groups (API access logs, analytics ingest) to the **Infrequent Access** log class (half the ingest price) and cut retention to 7 days. Saves ≈ USD 5–8 at 10k.
6. **CloudFront flat-rate plan (verify availability and terms):** a Pro-tier flat plan bundling WAF, CloudFront requests and logs could replace about USD 13 at 1k. At 10k compare plan tiers against pay-as-you-go (≈ USD 48), because request allowances may push to a higher tier.
7. **SQS idle polling:** replace SQS between EventBridge and low-volume consumers (planner, gamification, notifications) with EventBridge → Lambda targets with a retry policy and a target DLQ. Keep SQS only for AI grading and other buffering paths. Saves ≈ USD 1.5 per env.
8. **Security Hub/Config:** FSBP only, consolidated control findings, periodic recording for `AWS::Lambda::Function` versions, and exclude resource types that are never evaluated.
9. **Cognito OIDC:** if Microsoft OIDC MAU becomes material (≈ USD 15 at 10k), check whether Microsoft can be offered as a social provider or accept the cost.

**Free Tier, year one.** Accounts created after 15 July 2025 receive **USD 200 in credits for 6 months** (Free or Paid plan) instead of the legacy 12-month offers. That is enough to cover dev plus much of the non-AI prod cost early on, but **check whether credits apply to Bedrock and Marketplace-billed models**. Always-Free offers persist and were modelled as ≈ USD 10/month at 1k: Lambda requests and compute, CloudWatch basic metrics and alarms and dashboards, DynamoDB storage, SQS, SNS, X-Ray, CloudFront 1 TB/10M, Cognito 10k MAU, and Scheduler. Per the skill guidance, **do not rely on remembered limits**. Check `aws freetier get-account-plan-state` and `get-free-tier-usage` in each new account at launch and monthly. Each account (mgmt, dev, prod) has its own Always-Free allowance, so the split-account design does not lose it. GuardDuty and Security Hub have 30-day trials, so expect a step up in month 2.

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| Log group created without retention (for example a Lambda auto-created one) | Logs cost grows indefinitely | CDK creates log groups explicitly, the Aspect fails synth, and the Config rule alarms on drift |
| A log statement accidentally logs prompts or PII | Privacy breach, cost spike | Powertools redaction formatter, unit test on the log schema, `IncomingBytes` anomaly alarm per log group in the cost dashboard, 14–30 day retention limits exposure |
| EMF flushed late or malformed | Missing business metrics, false alarms | Powertools handles the flush. `EMFValidationErrors` alarm. Business alarms use `treatMissingData=notBreaching`, except the canary and health check, which use breaching. |
| High-cardinality dimension added | Metric cost explodes | Code review rule plus a `Qmath` metric-count widget. A CloudWatch billing anomaly is caught by Cost Anomaly Detection. |
| AI spend counter wrong (stale price table) | Overspend beyond cap | Daily reconciliation against Cost Explorer (`AISpendDriftPct` > 15% alarm), the Bedrock budget as backstop, and budget action at 110% (manual approval) |
| Budget action fires in prod | Tutor and AI grading denied. Lessons and exams keep working (NFR-02). | Manual-approval mode in prod. Tutor returns a "tutor paused" UX on `AccessDenied`. Runbook to detach the policy. |
| Budgets / Cost Explorer lag (up to 24 h) | Late cost alerts | The real-time control is the application cap. FORECASTED alerts. Anomaly Detection runs about 3 times a day. |
| Cost Explorer API unavailable | Admin cost view stale | The view shows the last snapshot with its timestamp. The job retries the next day. |
| CloudWatch or the canary in eu-north-1 is impaired with the platform | Outage not detected by in-region checks | The Route 53 health check runs from global checkers with its alarm in us-east-1 (out-of-region signal) |
| SNS email subscription unconfirmed or bouncing | Silent alarms | Subscription confirmation is a deploy checklist item. A monthly synthetic "test alarm" (`SetAlarmState`) is part of the runbook. Two recipients. |
| Alarm storm during an incident | Alert fatigue | The composite alarm `prod-platform-degraded` is the only paging alarm. Child alarm actions are suppressed. |
| Canary false positive (a site change breaks a step) | Noise | 2 of 2 datapoints. The canary code lives in the observability stack and is updated in the same PR as UI route changes. |

## 8. eu-north-1 availability notes

- CloudWatch (Logs, Metrics, EMF, Logs Infrequent Access class), X-Ray, Synthetics, AppConfig, SNS, Athena, Glue, Firehose, Backup, GuardDuty, Security Hub and Config are all expected to be available in eu-north-1. **Verify Synthetics runtime versions** with `describe-runtime-versions` at build time.
- **Global, us-east-1-anchored services.** The AWS Budgets and Cost Explorer APIs use `us-east-1`. Cost Anomaly Detection is global (the SNS topic is created in us-east-1 to be safe). The `EstimatedCharges` billing metric exists only in us-east-1, so the cost dashboard uses a cross-region widget. Route 53 health-check metrics and their alarms live in us-east-1. **CloudFront and WAF (scope CLOUDFRONT) metrics live in us-east-1** (the ops dashboard uses cross-region widgets). These carry billing or operational data only, not student data.
- **WAF logs for CloudFront web ACLs.** A CloudWatch Logs destination must be in us-east-1, and those logs contain client IP addresses (personal data). Prefer an **S3 destination in eu-north-1** if the WAF S3 destination accepts a bucket outside us-east-1 for CLOUDFRONT scope (verify). Otherwise log BLOCK only, truncate retention to 30 days, and document this as security-operations processing in the DPIA. Do not enable full ALLOW logging. *Open item for the Security agent.*
- **Bedrock CloudWatch metrics** (`AWS/Bedrock`) are emitted in the source region (eu-north-1) for EU cross-region inference profiles. The ModelId dimension shows the profile ID, which is useful when combined with application inference profiles.
- CUR 2.0 Data Exports can write to an S3 bucket in eu-north-1.

## 9. Diagram notes

- **Group "Observability (per account: prod / dev)":** nodes CloudWatch Logs (log groups per module), CloudWatch Metrics (`Qmath` namespace plus AWS namespaces), CloudWatch Alarms, the composite alarm `prod-platform-degraded`, Dashboards (3), X-Ray, the Synthetics canary, SNS `alarms-critical` and `alarms-warning`, and an email icon "Ops team".
- **Group "Global / us-east-1":** Route 53 health check, the health-check alarm, and SNS `qmath-billing-alerts`.
- **Group "Management account / FinOps":** AWS Budgets (org, prod, dev, Bedrock, per-module tag budgets), Budget Actions (SCP to dev OU, IAM deny to prod tutor role), Cost Anomaly Detection, Cost Explorer, and (dashed, Phase 2) Data Exports CUR 2.0 → S3 → Athena.
- **Edges:**
  - Every module Lambda → CloudWatch Logs (dotted "EMF") → Metrics.
  - Tutor, exams, billing and notifications Lambdas → X-Ray.
  - Metrics → Alarms → SNS → Email.
  - Canary → CloudFront `app.` and `admin.`.
  - Route 53 health check → `app.qmath.<tld>/api/health`.
  - Scheduler → `tutor-spend-publisher` → Metrics.
  - Tutor Lambda → DynamoDB tutor table (spend counters).
  - Admin SPA → admin API → `admin-monitoring` Lambda → CloudWatch `GetMetricData`, and → DynamoDB admin table (`COSTSNAP`).
  - Scheduler → `admin-cost-snapshot` → Cost Explorer (us-east-1), with an optional dashed edge `AssumeRole` → management account `qmath-cost-reader`.
  - Budgets and Anomaly Detection → SNS `qmath-billing-alerts` → Email.
  - Budgets → Budget Action → (dev) SCP and (prod, "manual approval") IAM deny on the tutor role.
  - Admin `PUT ai-cap` → AppConfig → tutor Lambda.
- **Annotations:**
  - Log retention per group (14/30/90 days; dev 7).
  - "Sampling: Lambda default 1/s + 5%, active only on tutor/exams/billing/notifications".
  - "Canary every 30 min".
  - "Cost tags: `qmath:env`, `qmath:module`".
  - "AI cap: real-time in DynamoDB; Budgets = lagging backstop".
- **Dashboard content (for a legend or appendix):**
  - **ops:** canary/health status, API count/4xx/5xx/p95, Lambda errors/throttles/p95 per module, DynamoDB errors, DLQ depth, EventBridge `FailedInvocations`, Firehose delivery, SES reputation, alarm-status widget.
  - **ai:** tokens by model×tier, `AICostMicroUSD`/day, MTD vs cap, quota rejections by reason, router split, TTFT p95, Bedrock throttles/errors, guardrail interventions, AI-grading queue depth.
  - **cost:** `EstimatedCharges` (us-east-1), AI MTD, log `IncomingBytes` top 10 (Metrics Insights), X-Ray traces, custom-metric count, cost per active student (from the snapshot).

## 10. ADR candidates

| # | Decision | Options considered | Recommendation | Rationale |
|---|---|---|---|---|
| ADR-OBS-01 | Custom metrics mechanism | PutMetricData; EMF via Powertools; OTel/ADOT to CloudWatch OTLP; logs-only and Logs Insights | **EMF via Powertools** | No extra API calls or latency. Billed as log ingestion plus per-metric. Native to Lambda. OTLP adds a collector layer and cold-start cost for no benefit at this scale. |
| ADR-OBS-02 | Tracing strategy | X-Ray active on all functions; selective X-Ray; ADOT layer with ratio sampler; CloudWatch Transaction Search (100% spans as logs) | **Selective X-Ray active tracing** with Powertools Tracer | Lambda applies the default 1/s + 5% rule, which samples nearly 100% at low traffic. Selecting critical paths keeps cost near zero. Transaction Search ingests all spans as logs (≈ USD 4–5 at 1k). Revisit ADOT and Application Signals at 10k. |
| ADR-OBS-03 | Uptime monitoring | Synthetics every 5 min (≈ USD 10); every 30 min (≈ USD 2); Route 53 health check (≈ USD 2–3); external free SaaS | **Route 53 health check + 1 canary every 30 min** | Out-of-region vantage, 30 s detection, deep check at low cost, all on AWS (C-08 friendly) |
| ADR-OBS-04 | Admin cost data source | CE API per page view (USD 0.01 per call, unbounded); daily CE snapshot; CUR 2.0 + Athena | **Daily CE snapshot now, CUR 2.0 + Athena at about 10k** | Bounded cost (≈ USD 1.5/month). Cost data lags by up to 24 h anyway. CUR adds resource-level unit economics when needed. |
| ADR-COST-01 | AI spend enforcement | Budgets only; budget action only; app-level counter cap with Budgets backstop | **App-level DynamoDB cap (real time) + Bedrock budget + manual-approval budget action** | Budgets lag by hours. Only the app can enforce per-request. A layered backstop protects against metering bugs. |
| ADR-COST-02 | Bedrock cost attribution | Single shared profile; application inference profiles per feature/tier | **Application inference profiles tagged `qmath:module`/`qmath:tier`** | Cost Explorer and Budgets per feature without CUR parsing. Needed for unit economics per tier (C-02). |
| ADR-COST-03 | WAF topology | One web ACL per distribution (2 × USD 5 plus duplicated rules); one shared ACL with host-scoped admin rule; CloudFront flat-rate plan with bundled WAF | **One shared ACL now. Evaluate the flat-rate plan at launch.** | Saves ≈ USD 8–10/month. Admin isolation is kept by the host-header-scoped IP allow-list rule plus a separate Cognito pool. |
| ADR-COST-04 | Backup depth | PITR only; PITR + Backup daily 35 days; PITR + Backup 7 daily/5 weekly | **PITR (35 d) + AWS Backup 7 daily + 5 weekly (vault lock)** | Meets "daily backups" (NFR-12) with an immutable copy. Full-table backup cost grows linearly with data, so cut to 7 daily at about 10k if needed. |
| ADR-COST-05 | Log class | Standard everywhere; IA for non-EMF high-volume groups | **Standard by default, IA for API access logs and analytics-ingest at 10k** | IA cannot extract EMF or use metric filters, so use it only where neither is needed |

## 11. Interfaces with other domains / open risks

- **AI/tutor agent:** owns the quota and cap logic. This domain needs: (a) EMF metric names and dimensions as in §5; (b) the price table and cap stored in AppConfig profile `ai-limits` (so admins can change the cap per FR-ADM-06); (c) application inference profiles per tier/feature; (d) confirmation whether the Guardrails cost (≈ USD 12 at 1k, ≈ 118 at 10k) is in their Bedrock figure; (e) `AiGlobalCapReached` event; (f) Bedrock invocation logging disabled in prod.
- **Edge/networking agent:** confirm the API is fronted by CloudFront (`/api/*`) because **WAF cannot attach to API Gateway HTTP APIs**. Without that, the API has no WAF (NFR-06). Also confirm the shared-ACL and flat-rate pricing decision, and the `/api/health` path being cacheless and public.
- **Security agent:** WAF log destination and region (IP addresses in us-east-1, §8). The Security Hub/Config cost-aware configuration (periodic recording) is assumed here. The SCP denies `logs:PutRetentionPolicy`/`DeleteLogGroup` except for the deploy role. Admin audit is in S3 Object Lock, not CloudWatch.
- **Integration/events agent:** the SQS idle-polling cost (about 650k requests per queue per month) argues for EventBridge → Lambda direct targets with DLQs for low-volume consumers. Event detail must carry `meta.correlationId`.
- **Data/analytics agent:** the analytics ingest Lambda must batch events into ≤ 5 KB Firehose records (5 KB billing rounding). No Firehose dynamic partitioning (use partition projection). Athena workgroup cutoffs.
- **Admin agent:** `admin-monitoring` and `admin-cost-snapshot` live in the admin module stack, use the admin table, and need admin Cognito groups `ops`/`superadmin`.
- **DevOps/CDK agent:** the shared `QmathMonitoredFunction` construct and log-retention Aspect live in a shared CDK library package. Tag propagation goes through `Tags.of(app)`. Cost allocation tags are activated once in the management account and apply only going forward (activate before launch).
- **Open risks:** (1) the 10k cost (≈ USD 1.0–1.5k) exceeds the USD 300 target, so the business must confirm whether the USD 3,000 ceiling applies at scale; (2) all prices are estimates without pricing-API validation; (3) Cognito OIDC federation pricing and CloudFront flat-rate plan terms need verification; (4) new-account credits may not cover Bedrock; (5) whether centralized X-Ray sampling rules apply to Lambda active tracing must be checked (the design does not depend on it).
