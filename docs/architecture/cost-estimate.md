# Qmath — Consolidated cost estimate

> **These figures are estimates.** The AWS pricing MCP server was unavailable during design. The numbers come from public list prices (eu-north-1 where known, otherwise us-east-1 plus about 10 %), as quoted by the specialist agents (working/01, 02, 04, 05, 06, 07, 08) and reconciled here. **Verify every line with the AWS Pricing Calculator** before you commit a budget. Prices are in USD, exclude VAT, and apply to the month after free trials end.

## 1. Assumptions

| Item | 1k students | 10k students |
|---|---|---|
| Registered students / MAU / DAU | 1,000 / ≈ 500–700 / ≈ 300–350 | 10,000 / ≈ 5,000–7,000 / ≈ 3,000–3,500 |
| Paid share (SEK 100–200/month) | 15 % → 150 paid | 15 % → 1,500 paid |
| Edge requests per month (student distribution) | ≈ 3–4M | ≈ 35M |
| API requests per month (including analytics) | ≈ 2–3M | ≈ 20–30M |
| Tutor questions per month | ≈ 20.5k (≈ 1.5k deep) | ≈ 205k (≈ 14.5k deep) |
| AI-graded items per month | ≈ 5.3k | ≈ 53k |
| DynamoDB data | ≈ 2.5 GB | ≈ 25 GB |
| Analytics consent rate | ≈ 60 % | ≈ 60 % |
| Exchange rate | SEK 10.5 = USD 1 | |

These follow working/05 (AI usage) and working/04 and working/07 (platform volume). Where agents differed, the more conservative figure is used (marked **R** in the tables below).

## 2. Reconciliation notes (avoiding double counting)

1. **WAF and logs for the student distribution are included in the CloudFront Pro flat-rate plan (USD 15).** The separate WAF lines in working/06 (USD 13) and working/07 (USD 12.51) are therefore **not** added at 1k. Only the admin web ACL (pay-as-you-go, about USD 11) is charged separately.
2. **The Bedrock Guardrails cost (≈ USD 4.7 at 1k) is already in the AI subtotal in working/05**, which uses `ApplyGuardrail` on input only. The USD 11.81 Guardrails line in working/07 assumed a different volume and is **not** added.
3. **Bedrock models:** working/05's bottom-up figure (≈ USD 80 at 1k) is used, not working/07's placeholder of USD 90.
4. **The Route 53 hosted zone is included in Pro.** Only the health check, the dev zone and registration are charged.
5. **Lambda:** working/03's per-function model is used, with `tutor-stream` at 512 MB (working/05 assumed 1 GB, and working/07 a blended USD 6.80).
6. **DynamoDB:** working/04's figures **R** (≈ USD 5.5 at 1k), with tutor and AI quota items folded into the tutor table (ADR-0011), so the AI table cost in working/05 is not added separately.
7. **AWS Backup** is re-sized for the decided plan (daily kept 7 d plus monthly kept 90 d, plus a logically air-gapped copy in the security account). working/04's 35-day daily retention would cost about 5× more.
8. **Regional WAF on Cognito** (working/01, USD 8.50) is **deferred** until triggered (ADR-0008). It is shown at 10k as switched on.
9. **Security Hub CSPM and Config** use working/06's periodic-recording configuration **R** at USD 12, between working/06 (USD 10) and working/07 (USD 14.30). **Inspector** is deferred until about 10k.
10. **Non-AWS costs** (GitHub Team, Apple Developer Program) are shown separately. The C-06 envelope covers AWS, Vercel and AI.
11. **Free credits** (USD 200 for 6 months on new accounts) and the 30-day GuardDuty and Security Hub trials are **not** deducted. They make months 1–6 cheaper.

## 3. Per-service monthly estimate (USD)

### 3.1 Prod account

| # | Service | 1k | 10k | Basis / notes |
|---|---|---|---|---|
| 1 | CloudFront student distribution: **Pro flat-rate** (includes WAF ACL + 15 rules + requests, log ingestion, `qmath.<tld>` zone) | 15.00 | 80.00 | At 10k (≈ 35M requests) it moves to pay-as-you-go: CloudFront ≈ 30 + WAF 5 + 15 rules + 35M × 0.60/M ≈ 41 + logs ≈ 9 (ADR-0004) |
| 2 | CloudFront admin distribution + admin WAF (PAYG, 6 rules) | 11.00 | 11.50 | Negligible requests |
| 3 | Apex redirect distribution (Free plan) | 0.00 | 0.00 | |
| 4 | Route 53 HTTPS health check (string match); zone/queries off-plan at 10k | 2.00 | 3.50 | |
| 5 | Edge logs (CloudFront std logs v2 → S3), WAF logs (BLOCK/COUNT only) | 0.50 | 3.00 | |
| 6 | Regional WAF on the student Cognito pool | 0.00 | 9.50 | Deferred; trigger-based |
| 7 | Cognito student pool (Essentials; only Microsoft OIDC MAU billed) | 1.00 | 15.00 | 10k free MAU covers direct and social users |
| 8 | Cognito admin pool (Plus) | 0.20 | 0.40 | ≈ 10–20 admins |
| 9 | Cognito triggers (Lambda) | 0.50 | 2.00 | |
| 10 | API Gateway HTTP APIs (×11) | 3.00 | 30.00 | ≈ USD 1.0–1.1/M |
| 11 | API Gateway REST API (tutor, streaming) | 0.20 | 1.50 | |
| 12 | Lambda (≈ 45 functions, arm64; tutor-stream waits on Bedrock) | 5.00 | 51.00 | working/03 |
| 13 | EventBridge (custom events, archive, schema registry, Scheduler) | 0.40 | 3.50 | Scheduler stays inside its free tier |
| 14 | SQS (≈ 16 queues, including idle long-polling) | 3.50 | 6.00 | The price of per-consumer isolation (ADR-0009) |
| 15 | Step Functions (analytics aggregation) | 0.10 | 0.50 | |
| 16 | AppConfig | 0.50 | 2.00 | |
| 17 | Secrets Manager (8 secrets) | 3.50 | 4.00 | |
| 18 | DynamoDB on-demand (12 tables, PITR, Streams) | 5.50 | 46.00 | **R** working/04 |
| 19 | S3 storage + requests (content, lake, exports, SPA, artifacts) | 3.00 | 15.00 | |
| 20 | AWS Backup (daily 7 d + monthly 90 d, plus LAG copy in security) | 5.00 | 35.00 | Exclude the tutor table at 10k to save ≈ 10 |
| 21 | Firehose + Glue catalog + Athena | 3.00 | 16.00 | Partition projection, scan cutoffs |
| 22 | KMS (5 CMKs + requests, Bucket Keys) | 6.00 | 9.00 | |
| 23 | CloudWatch Logs (retention 14–90 d) | 2.80 | 28.00 | |
| 24 | CloudWatch custom metrics (≈ 40 EMF series, fixed cardinality) | 10.80 | 10.80 | Does not grow with users |
| 25 | CloudWatch alarms, dashboards, API | 4.50 | 4.50 | |
| 26 | X-Ray (selective) | 0.10 | 5.00 | |
| 27 | Synthetics canary (every 30 min) | 1.90 | 1.90 | |
| 28 | GuardDuty (S3 + Lambda protection) | 3.70 | 10.00 | |
| 29 | Security Hub CSPM (FSBP) + Config (periodic) | 12.00 | 17.00 | **R** |
| 30 | Inspector Lambda scanning | 0.00 | 8.00 | Deferred until about 10k |
| 31 | CloudTrail data events (audit, exports, pseudonym) | 1.00 | 2.00 | Management events free (first copy) |
| 32 | SES (notifications + Cognito email) | 1.00 | 10.00 | |
| 33 | **Bedrock: tutor models** (Haiku 5.5, Sonnet 5.5, Nova Micro router) | 48.00 | 426.00 | working/05 |
| 34 | **Bedrock: AI grading models** | 32.00 | 316.00 | working/05 |
| 35 | **Bedrock Guardrails** (`ApplyGuardrail` input only) | 4.70 | 47.00 | working/05 (not added a second time) |
| | **Prod total** | **191.40** | **1,230.60** | |
| | of which AI (rows 33–35) | 84.70 | 789.00 | Hard cap USD 120 at 1k; cap formula at 10k ≈ USD 900 (ADR-0015) |
| | of which non-AI | 106.70 | 441.60 | |

### 3.2 Dev account (prod-like stacks, near-zero traffic)

| Service | 1k phase | 10k phase | Notes |
|---|---|---|---|
| CloudFront 2 × Free plan (WAF included, default BLOCK) | 0.00 | 0.00 | |
| Route 53 `dev.qmath.<tld>` zone | 0.50 | 0.50 | |
| API Gateway, Lambda, EventBridge (test traffic) | 1.50 | 2.50 | |
| SQS idle polling (≈ 16 queues) | 3.50 | 3.50 | |
| DynamoDB (no PITR or Backup) | 1.00 | 1.50 | |
| S3, Firehose, Athena | 1.00 | 1.50 | |
| KMS (5 CMKs) | 5.00 | 5.00 | Use AWS-owned keys in dev to save 4 (lean option) |
| Secrets Manager (7 + CI test user) | 3.20 | 3.20 | |
| CloudWatch logs (7 d), metrics, alarms | 4.00 | 4.50 | |
| GuardDuty | 2.00 | 2.00 | |
| AppConfig, X-Ray, misc | 1.00 | 1.50 | |
| Bedrock (typical; **hard cap USD 15** by Budgets action) | 10.00 | 12.00 | |
| **Dev total** | **32.70** | **37.70** | |

### 3.3 Management and security accounts

| Account | Items | 1k | 10k |
|---|---|---|---|
| management | Organizations, Identity Center (0), Budgets with 2 free action budgets, Cost Explorer API, Anomaly Detection (≈ 1.5), domain registration (≈ 1.5/month amortised), Config/GuardDuty baseline (≈ 2) | 5.00 | 6.00 |
| security | Org CloudTrail bucket, admin audit bucket (Object Lock), KMS `qmath-audit` and `qmath-backup-copy` (2), GuardDuty/Security Hub delegated-admin usage, security SNS | 4.80 | 8.00 |

### 3.4 Totals

| Scenario | Prod | Dev | Mgmt + Security | **AWS total** | With AI at full cap | Non-AWS (GitHub Team, Apple Dev) | All-in |
|---|---|---|---|---|---|---|---|
| **1k students** | 191.40 | 32.70 | 9.80 | **≈ 234** | ≈ 269 (AI = 120) | ≈ 20 | ≈ 254 (≈ 289 at cap) |
| **10k students** | 1,230.60 | 37.70 | 14.00 | **≈ 1,282** | ≈ 1,394 (cap ≈ 900) | ≈ 28 | ≈ 1,310 |

- **1k: inside the USD 200–300 target**, including AI at the full USD 120 cap (≈ USD 269 AWS), with ≈ USD 30 of headroom. AI is ≈ 36–45 % of the bill.
- **10k: ≈ USD 1,280/month, which exceeds USD 300.** AI is ≈ 62 %, and non-AI prod alone (≈ USD 442) is also above USD 300. **The SRS figure of "USD 3,000/month" must be confirmed by the product owner as the growth ceiling** (ADR-0024). If it is, 10k fits at ≈ 43 % of the ceiling.

Sensitivity:
- AI is ±15 % on the prompt-cache hit rate and ±25 % on usage.
- Edge at 10k could be USD 80 (PAYG) or USD 200 (Business plan).
- The largest uncertainties are the Bedrock EU-profile prices (Marketplace billing) and the Cognito OIDC MAU pricing.

## 4. Unit economics against SEK 100–200 per month

| Metric | 1k | 10k |
|---|---|---|
| Revenue (15 % paid × SEK 150 ≈ USD 14.3) | ≈ USD 2,140/month | ≈ USD 21,400/month |
| AWS cost per **registered** student | ≈ USD 0.23 | ≈ USD 0.13 |
| AWS cost per **paying** student | ≈ USD 1.56 (≈ SEK 16) | ≈ USD 0.85 (≈ SEK 9) |
| AWS cost as % of revenue | ≈ 11 % | ≈ 6 % |
| AI cost: average active paid student | ≈ USD 0.50 | ≈ USD 0.50 |
| AI cost: paid student maxing every quota | ≈ USD 5.5 (vs USD 9.5–19 revenue) | same |
| AI cost: free student maxing every quota | ≈ USD 0.38 | same |

Neither tier loses money per user at the quota ceilings, and the global cap bounds the aggregate. The platform's fixed floor is about USD 120–150/month (non-AI prod plus dev plus org), so unit costs fall as the platform grows.

## 5. Mitigations (if spend runs hot, in order of impact)

1. **AI (AppConfig changes, no redeploy):** free deep quota → 0. Grading escalation threshold 0.75 → 0.65 (Sonnet share ≈ 25 % → ≈ 12 %). Lesson pack 3k → 2k tokens. Free tier R2 → R1 only. Size the cap to revenue (USD 40 + USD 0.55 × paid subscribers).
2. **Edge at 10k:** stay on pay-as-you-go rather than Business. Cache `catalog.json` and the public course outline longer.
3. **Backup:** exclude the tutor table (TTL data) and the analytics table from AWS Backup and rely on PITR (≈ −10 at 10k).
4. **Lambda:** reduce `tutor-stream` memory to 256 MB (I/O-bound; ≈ −20 at 10k). Evaluate Lambda Web Functions with active-CPU billing for the Bedrock wait when it is GA in eu-north-1.
5. **Logs:** use the Infrequent Access log class and 7-day retention for API access logs and analytics ingest (≈ −5 to −8 at 10k).
6. **SQS idle polling:** for very low-volume consumers, EventBridge → Lambda with a target DLQ (≈ −1.5 per environment). Only if cost pressure appears (ADR-0009).
7. **Security tooling:** the lean option (CSPM delayed to month 3, AWS-owned keys in dev, Inspector off) saves ≈ USD 15–20.
8. **DynamoDB:** move the tutor table to Standard-IA above about 50 GB, and use eventually consistent reads throughout.
9. **Dev:** turn off GuardDuty in dev and use AWS-owned keys (≈ −6).
10. **Credits:** apply for AWS Activate. Check whether new-account credits cover Marketplace-billed Claude usage.

## 6. Budgets configured (management account)

| Budget | Amount (USD) | Alerts | Action |
|---|---|---|---|
| `qmath-org-total` | 300 | 50/80/100 % actual, 100 % forecast | — |
| `qmath-prod` | 250 | same | — |
| `qmath-dev` | 50 | same | — |
| `qmath-bedrock-prod` (Bedrock **+ AWS Marketplace**) | 132 (1.1 × cap) | 50/80/100 % | 110 %: attach `qmath-deny-bedrock` to the AI roles (manual approval) |
| `qmath-bedrock-dev` | 15 | 80/100 % | 100 %: SCP `DenyBedrockInvoke` on the dev OU (automatic) |
| Module tag budgets (`qmath:module`) | tutor 130, exams 25, analytics 15 | 80/100 % | — |

Cost Anomaly Detection runs per service, per linked account and per `qmath:module`. It sends an immediate alert when the impact is ≥ USD 10 and ≥ 20 %, and a daily summary when it is ≥ USD 5. Raise the budgets in step with the cap formula once the PO confirms the growth ceiling.
