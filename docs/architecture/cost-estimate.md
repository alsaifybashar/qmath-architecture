# Qmath — Consolidated cost estimate (v2)

> **Version 2, 2026-12-02.** Replaces the v1 estimate, which used quoted list prices and under-counted several quantities (Well-Architected review v2, W2-03; [`review-v2/05-cost.md`](review-v2/05-cost.md)). This version prices the **v1.1 design**: v1.0 plus ADR-0028..ADR-0040. Binding decisions: ADR-0030 (cost re-base, dynamic AI cap, lean dev), ADR-0034 (Pro S3 credit), ADR-0035 (AI accounting), ADR-0038 (Cognito WAF, token handler), ADR-0039 (recovery account, backup tiers), ADR-0031, ADR-0037 and ADR-0040. Prices are USD, exclude VAT, and apply once the free trials have ended.

**Pricing source.** Unit prices come from the **AWS Price List API** (`aws pricing get-products`), **eu-north-1** unless marked otherwise. CloudFront plans, Route 53 and WAF for CloudFront are **global** (billed in us-east-1). Prices were retrieved on **2026-12-02**. Each line below cites the SKU from the verified table in `review-v2/05-cost.md`. Lines marked **n/v** have no Price List SKU in that table. They are public pricing-page or documentation figures and must be checked in the AWS Pricing Calculator before the budget is committed. Unit prices are verified. Quantities are still estimates: no infrastructure exists yet.

## 1. Assumptions

| Item | 1k students | 10k students |
|---|---|---|
| Registered students / MAU / DAU | 1,000 / ≈ 500–700 / ≈ 300–350 | 10,000 / ≈ 5,000–7,000 / ≈ 3,000–3,500 |
| Paid share (SEK 100–200/month) | 15 % → 150 paid | 15 % → 1,500 paid |
| Monthly active (AI model) | 340 free + 120 paid | 3,400 free + 1,200 paid |
| Edge requests per month (student distribution) | ≈ 3–4M | ≈ 35M |
| API requests per month (including analytics and client telemetry) | ≈ 2–3M | ≈ 20–30M |
| Tutor questions per month | ≈ 20.5k (≈ 1.5k deep) | ≈ 205k (≈ 14.5k deep) |
| AI-graded items per month | ≈ 5.3k | ≈ 53k |
| Paid deep-explanation quota (ADR-0035) | 50/month (was 150) | 50/month, raised only with evidence |
| Lesson-pack prompt-cache hit rate (ADR-0035) | **10–20 %**, so the 5-min checkpoint is switched **off** (auto-off below 25 %) | 10–20 % until measured; v1 assumed 80 % |
| System-prompt cache | 5-min TTL until the measured 1-h hit rate exceeds 60 %; priced at 70 % hits | same |
| Lambda cold starts (drive AppConfig receipts) | ≈ 10k–75k/month | ≈ 30k–200k/month |
| DynamoDB data | ≈ 2.5 GB | ≈ 25 GB |
| Analytics consent rate | ≈ 60 % | ≈ 60 % |
| Exam month | 2× AI demand and ≈ 1.5× usage-driven non-AI (§4.2) | same |
| Exchange rate | SEK 10.5 = USD 1 | |

## 2. Pricing basis and reconciliation notes

1. **Free tier is shared by the AWS Organization.** AWS applies free-tier allowances to the total usage of all accounts in an Organization, not to each account. Free allowances (Lambda 400k GB-s and 1M requests, SQS 1M, CloudWatch 10 metrics and 10 alarm-metrics, DynamoDB 25 GB) are counted once, in prod. The v1 per-account free-tier assumption and the "USD 200 new-account credit" claim are **deleted**: accounts in an Organization do not receive those credits. **AWS Activate** is optional. Apply for it, but do not count it in any budget.
2. **CloudFront Pro (USD 15) includes** the student web ACL with 15 rules, request charges, CloudWatch log ingestion, the `qmath.<tld>` hosted zone and a **50 GB S3 Standard credit** (ADR-0034). The credit covers row 19 at 1k. Pro excludes regex WAF rules and custom cache policies. Both are designed out (ADR-0034).
3. **Bedrock Guardrails** are counted once, in row 35. They are not also in the model rows.
4. **AppConfig is billed on "configurations received"** (USD 0.0008 each), not on polls. Every new Lambda execution environment receives its profiles. The scope is reduced by ADR-0030 (row 16).
5. **CloudWatch alarms are billed per alarm-metric.** A metric-math alarm pays for every metric it references. The v1.1 design alarms **per module**, not per function (ADR-0030).
6. **AWS Backup:** DynamoDB advanced features are on, with **incremental** backups and backup **tiers** A/B/rebuildable (ADR-0039). The logically air-gapped (LAG) vault has its own rates. Whether LAG copies stay incremental is verified in the first drill; the 10k range covers both outcomes.
7. **KMS:** USD 1 per key version. The first and second yearly rotations each add USD 1/month per key, so cost rises in year 2 and year 3 (§3.5).
8. **Admin origin mTLS (ADR-0031)** is priced with a **self-managed private CA** (an offline root, with the client certificate and key in Secrets Manager and the certificate imported into ACM free). **AWS Private CA is not budgeted.** It costs about USD 400/month per CA (general-purpose mode) or USD 50/month (short-lived certificate mode) (n/v, pricing page), and either would break C-06. README §4 currently names "AWS Private CA"; that entry should name the self-managed CA.
9. **Non-AWS costs** (GitHub Team, Apple Developer Program, about USD 20) are shown separately. The C-06 envelope covers AWS, Vercel (none used) and AI.
10. The 30-day GuardDuty and Security Hub trials are not deducted. Use the GuardDuty trial in prod to read the projected cost before trusting row 28 at 10k.

## 3. Per-service monthly estimate (USD)

### 3.1 Prod account

"v1.0" is the as-designed figure recomputed with verified prices (`review-v2/05-cost.md`). "v1.1" is the current design. Ranges are in brackets.

| # | Service | v1.0 1k | **v1.1 1k** | **v1.1 10k** | Unit price (SKU) | v1.1 basis / change |
|---|---|---|---|---|---|---|
| 1 | CloudFront student distribution, **Pro** flat-rate | 15.00 | **15.00** | **80** [80–123] | Pro USD 15 (ZV6NSURPZJGXK373); at 10k PAYG HTTPS 0.012/10k (YA5QZD7XG45UGHCH), DTO 0.085/GB above 1 TB (VU3485RNDU6HBQF6) | 10k moves to pay-as-you-go (ADR-0004). The range depends on edge data transfer (0.4–1.5 TB, to reconcile) |
| 2 | CloudFront admin distribution + admin WAF (PAYG, 6 rules) + origin mTLS | 11.12 | **11.10** | **11.50** | WAF ACL 5 (AP5SU88QZKVCKKQE), rule 1 (ASQBUPHMATQGHXE9), 0.60/M requests (2QHEHRNQZP2MD68S) | mTLS truststore and ACM import: no charge; self-managed CA (note 8) |
| 3 | Apex redirect distribution (Free plan) | 0.00 | **0.00** | **0.00** | Free plan (62NKXBU85SAM2UCH) | |
| 4 | Route 53 health checks | 2.00 | **4.00** [4–6] | **5.50** | AWS-endpoint check, options USD 1 each (T9BUZ8SXFA6XMDPT); zone 0.50 (KVPGEJE88UW8S779), off-plan at 10k | +2 checks for profile and billing (ADR-0040); main check on `/health.json` (ADR-0031). The range covers string match on the new checks |
| 5 | Edge logs (std logs v2 → S3), WAF logs (BLOCK/COUNT) | 0.50 | **0.50** | **3.00** | Pro covers CloudWatch Logs ingestion; S3 delivery **n/v** | |
| 6 | Regional WAF on the student Cognito pool | 0.00 | **8.50** | **9.00** | ACL 5 + 2 rules (rate-based, IP reputation) + 0.60/M (SKUs as row 2) | **At launch** (ADR-0038); no longer deferred |
| 7 | Cognito student pool (Essentials) | 0.60 | **0.60** | **12.75** | 0.015/MAU over 10k free (Y63YB6CSPG7WZHBK); OIDC 0.015 (RX5H9JUWTXXVX875) | |
| 8 | Cognito admin pool (Plus) | 0.40 | **0.40** | **0.40** | 0.02/MAU, no free tier (C4TP2PGR5X8WQU3S) | |
| 9 | Cognito triggers (pre-token `IDMAP` lookup, pre-sign-up, post-confirmation) | 0.50 | **0.50** | **2.00** | Lambda (row 12 SKUs) | 512 MB pre-token trigger (ADR-0028) |
| 10 | API Gateway HTTP APIs (×11 + `/api/auth`) | 2.65 | **2.85** | **27.50** | 1.06/M (863ZPQVR2S7G7A5N) | + token-handler route (ADR-0038) and client-telemetry beacons (ADR-0040) |
| 11 | API Gateway REST API (tutor streaming) | 0.18 | **0.18** | **1.75** | 3.50/M (CFBCYEWAZYGD8CPS) | |
| 12 | Lambda (≈ 50 functions, arm64, `nodejs24.x`) | 5.50 | **5.50** | **58.00** | GB-s 0.0000133334 (VRFJ836X75T58FNT), 0.20/M requests (R3N9VPKCMSVAJDEH); Organization-wide free tier | New small functions are in row 36 |
| 13 | EventBridge + Scheduler | 0.25 | **0.30** | **3.00** | 1.00/M events (9F677KT9UFE9EZQX); Scheduler 14M free (J23QGNYZKAWP2FMK) | + exam-window canary schedules, hourly sweepers |
| 14 | SQS (≈ 18 queues, idle long-polling) | 3.75 | **4.25** | **6.50** | 0.40/M standard (Y8W4TKQWYZFDM9BG), 0.50/M FIFO | + `exams-symbolic-q`, `content-publish-q` (ADR-0032); cron failure queues have no poller |
| 15 | Step Functions | 0.10 | **0.10** | **0.50** | 0.025/1k transitions (3JFHXG48ND6GQ33B) | |
| 16 | **AppConfig** (scoped) | 25.00 | **10.00** [3–30] | **25** [8–65] | 0.0008 per configuration received (7YRBEXP7J4SNTX3E); 0.20/M requests (3Z7ZT77UWJS9D73D) | Only `feature-flags` broadly; `ai-limits` only in tutor and grading; maintenance moved to SSM (ADR-0030). **Caveat:** measure usage type `EUN1-AppConfig-Deployments` in dev for one week before committing the budget |
| 17 | Secrets Manager (≈ 10 secrets) | 4.00 | **4.80** | **5.30** | 0.40/secret (CMSG8A9ZU2DMCFPE), 0.05/10k API | + admin mTLS client certificate (ADR-0031), token-handler client secret (ADR-0038) |
| 18 | DynamoDB on-demand (12 tables, PITR, Streams, sparse `UNPUBLISHED` GSI) | 5.50 | **5.50** | **43** [40–46] | WRU 0.67/M (7VPREYYAVVNTF6HA), RRU 0.1345/M (U3XUEPVEBM989J89), storage 0.269 above 25 GB (7CWH57BC2PWWUQUW), PITR 0.21 (QDK9KV8MHQ6GJP3P) | Outbox `publishedAt` marker and GSI (ADR-0033): negligible |
| 19 | S3 storage + requests | 2.00 | **2.00** | **15.00** | 0.023/GB (W3FCBWN4J47P9GU4) | **Pro 50 GB credit counted** at 1k (ADR-0034) |
| 20 | AWS Backup (Tier A daily 7 d + monthly 90 d + LAG copy) | 4.60 | **4.00** [3.5–7] | **26** [26–61] | DDB warm 0.10 (25KNEXXEEM3AY3BK), incremental 0.14 (XWY2DH8BY658TAPY); LAG 0.115 (UWW3TAD4NJRE38M6) / 0.161 (DGJMK3QEDBVG6BND); S3 0.05 / 0.0575 | Incremental + tiers (ADR-0039). Tier B is PITR only; rebuildable buckets are not backed up |
| 21 | Firehose + Glue catalog + Athena | 3.00 | **3.00** | **16.00** | Firehose 0.02945/GB, conversion 0.018; Glue USD 1/M requests; Athena 5/TB (n/v SKUs) | Likely high at 1k |
| 22 | KMS (5 CMKs + requests) | 6.00 | **6.00** | **9.00** | USD 1/key-version (FJZGZWXK3EGTGQXE), 0.03/10k requests | Year 2: 11 / 14; year 3+: 16 / 19 (§3.5) |
| 23 | CloudWatch Logs | 2.80 | **3.00** | **28.00** | ingest 0.54/GB (2WXCZPMH3FF7XAAZ), storage 0.028 (FC3W9RUMP83VDX52) | |
| 24 | CloudWatch custom metrics (**≈ 60 series**, fixed EMF dimension table) | 15.00 | **15.00** [13–20] | **15.00** | 0.30/metric (D8QWPGZQF8DEFNQD); 10 free, shared across the Organization | Includes `ModuleErrors{module}` (11), `TransactionConflict`, `OutboxPublishFailed`, `ClaimsFallback`, cost and sustainability KPIs. CI-tested cardinality |
| 25 | CloudWatch alarms (**≤ 60 alarm-metrics**), composite, dashboards | 26.00 | **7.00** [6–12] | **7.00** | 0.10/alarm-metric (XWA5C8TQDRYG6RN7), composite 0.50 (8E49Y48PT97GCUEV) | Per-module alarms (ADR-0030). See §4.3 for the risk from new ADR alarms |
| 26 | X-Ray (selective) | 0.10 | **0.10** | **5.20** | 5.00/M traces (T2449EDEFFW4N4JJ) | |
| 27 | Synthetics canary (30 min; **5 min only in exam windows**) | 1.87 | **2.65** [1.9–3.8] | **2.65** | 0.0013/run (GFBX78RFZ8TXPJ3N) | 1,440 base runs + ≈ 600 exam-window runs (≈ 60 h/month) (ADR-0040) |
| 28 | GuardDuty (S3 + Lambda protection) | 5.50 | **5.50** [4–8] | **20** [15–50] | management events 4.20/M (J9WN77BF7ZCK2T2Z), S3 0.80/M (PQK8KHHQ5CRX9SYW), Lambda network 1.05/GB (QJ3DGS8HYVTW3X77) | Read the trial projection at 10k |
| 29 | Security Hub CSPM (FSBP) + Config (periodic), prod | 12.00 | **12.00** | **17.00** | 0.001/check (J9UHU76YXUAQZJRR); Config items and evaluations **n/v** volumes | |
| 30 | Inspector Lambda scanning | 0.00 | **0.00** | **8.00** | n/v | Deferred until about 10k |
| 31 | CloudTrail data events | 1.00 | **1.50** | **3.00** | 1.00/M (DZJQD2RFD5B93PYJ) | + profile, billing, tutor and exams tables and the `exam-artifacts`, `gdpr-exports` and `backups` buckets, filtered `userIdentity.arn NotStartsWith` the module roles (ADR-0037) |
| 32 | SES | 1.00 | **1.00** | **10.00** | 0.10/1k recipients (455CU3DN9W2Z5R7U) | |
| 33 | **Bedrock: tutor** (Haiku 5.5, Sonnet 5.5, Nova Micro router) | 48.80 | **56.10** | **431.5** [431–480] | Haiku 5.5 EU in 0.11 / out 0.55 / cache write 0.1375 / read 0.011 (6ASFTTF8N6RFEBD2, 22QAQF8MGHZVA573, VMKR3AS8BKBN99EW, QBWQUKFPH2ZSHXDJ); Sonnet 5.5 EU in 2.20 / out 11.00 (9U5VHP6VAWXBKXGG, 4B3V3SHF4QS7V283); Nova Micro 0.038 / 0.152 | +5.4 lesson-pack checkpoint off at 10–20 % hits; +1.9 system prompt on the 5-min TTL (§4.1) |
| 34 | **Bedrock: AI grading** | 33.40 | **33.40** | **334** | as row 33 (≈ 0.0063/item) | |
| 35 | **Bedrock Guardrails** (`ApplyGuardrail` input) | 4.60 | **6.50** | **64.90** | content filter 0.15/1k text units (MAVS2V9WKQ6XQ73Q); regex PII free (5UXVU7PFFURZRHDW) | Concatenated recent turns when > 2 turns (ADR-0035): ≈ +60 % tutor text units |
| 36 | New small functions: origin authorizers (300 s cache), `auth-token-handler`, re-page, `outbox-sweeper`, admin job sweeper | — | **0.25** | **1.30** | Lambda (row 12 SKUs) | ADR-0031, ADR-0038, ADR-0040, ADR-0033, ADR-0032 |
| 37 | SMS pages (`alarms-critical`, re-page) | — | **1.00** [0.5–3] | **1.50** | **n/v** (SNS/End User Messaging SMS, Sweden) | Not costed in v1.0 |
| 38 | Zero-cost additions | — | **0.00** | **0.00** | n/v (no charge per service docs) | Lambda code signing (AWS Signer for Lambda), SSM standard parameters for maintenance, Customer Carbon Footprint Tool, cost allocation tags, Cost Category, `aws.health` rule, RAM share, MPA |
| 39 | AI evaluation sampling (weekly ≈ 1 % LLM judge + `ApplyGuardrail` OUTPUT) | — | **0.50** | **2.00** | as rows 33/35 | ADR-0036. Golden-set CI runs are charged to dev (§3.2) |
| | **Prod non-AI** (rows 1–32, 36–38) | **≈ 158** | **≈ 138** [125–171] | **≈ 479** | | |
| | **Prod AI demand** (rows 33–35, 39) | **86.8** | **≈ 96.5** | **≈ 832** | | Billed AI is limited by the cap (§3.5) |

### 3.2 Dev account (lean profile, ADR-0030)

Dev keeps **GuardDuty** (the SCP forbids disabling it) and its **CMKs** (no cfn-guard exception; PO decision). It deploys only DLQ-depth alarms and the composite (≤ 10 alarm-metrics). EventBridge Scheduler disables the dev SQS event-source mappings from 19:00 to 07:00 and at weekends. PITR is on.

| Service | v1.0 1k (recomputed) | **v1.1 1k phase** | **v1.1 10k phase** | Notes (SKUs as prod rows) |
|---|---|---|---|---|
| CloudFront 2 × Free plan | 0.00 | **0.00** | **0.00** | |
| Route 53 `dev.qmath.<tld>` zone | 0.50 | **0.50** | **0.50** | |
| API Gateway, Lambda, EventBridge (test traffic) | 1.50 | **1.50** | **2.50** | No Organization free tier left after prod |
| SQS idle polling (≈ 18 queues), quiet hours | 4.15 | **1.80** | **1.80** | Pollers run ≈ 36 % of the week |
| DynamoDB (PITR on) | 1.00 | **1.20** | **1.60** | |
| S3, Firehose, Athena | 1.00 | **1.00** | **1.50** | |
| KMS (5 CMKs) | 5.00 | **5.20** | **5.20** | Year 2: 10.20; year 3+: 15.20 |
| Secrets Manager (≈ 9) | 3.20 | **3.60** | **3.60** | + admin mTLS test certificate |
| CloudWatch logs (7 d), metrics, ≤ 10 alarm-metrics | 26.00 | **5.50** | **6.00** | Was prod-like alarms (≈ +22) |
| GuardDuty | 2.00 | **2.00** | **2.00** | Kept |
| AppConfig (CI and sandbox cold starts), X-Ray, misc | 6.00 | **2.50** | **2.80** | AppConfig measurement week runs here |
| **Dev non-AI** | **≈ 50** | **≈ 25** [20–32] | **≈ 27.5** | ADR-0030 target ≈ 30 |
| Bedrock (typical; **hard cap USD 15** by Budgets action) | 10.00 | **10.00** | **12.00** | Includes golden-set CI runs (ADR-0036): ≈ USD 2–4 per full run of ≈ 1,000–1,500 prompts. Use stratified subsets on routine changes and full runs at most 2–3 times a month, or the dev cap is reached |

### 3.3 Management, security and recovery accounts

| Account | Items | v1.0 1k | **v1.1 1k** | **v1.1 10k** |
|---|---|---|---|---|
| management | Organizations, Identity Center (0), Budgets (2 free action budgets), Cost Explorer API (0.01/request), Anomaly Detection, domain registration (≈ 1.5/month amortised, n/v), Security Hub CSPM + Config baseline (≈ 2) | 5.00 | **5.00** | **6.00** |
| security | Org CloudTrail bucket, admin audit bucket (Object Lock) incl. `erasure-ledger/` prefix (ADR-0029), KMS `qmath-audit` + `qmath-backup-copy`, GuardDuty/Security Hub delegated admin, LAG vault, security EventBridge routing rule (free) | 4.80 | **4.80** | **8.00** |
| security: **CSPM + Config** in the security account (ADR-0037) | FSBP checks on a small resource set | — | **3.00** [2–5] | **3.00** |
| **recovery** (`qmath-recovery`, ADR-0039) | Empty while idle. LAG vault shared by RAM (free), MPA team (free), SCP/RCP baseline, GuardDuty on an idle account. A yearly RB-15 restore drill adds < USD 1 in its month | — | **≈ 0.50** [0–1] | **≈ 0.50** |
| **Subtotal** | | 9.80 | **≈ 13.3** | **≈ 17.5** |

KMS rotation adds USD 2/month in the security account in year 2 and USD 4 from year 3.

### 3.4 Totals at 1k students: two views

**C-06 envelope: USD 300/month**, covering AWS, Vercel and AI.

| View | Non-AI, all accounts | Prod AI | Dev AI | **AWS total** | **Headroom vs USD 300** |
|---|---|---|---|---|---|
| **v1.0 as designed** (recomputed, AI at expected) | ≈ 218 | 86.8 | 10 | **≈ 315** [257–381] | **−15** |
| **v1.0 as designed, AI at caps** (prod 120, dev 15) | ≈ 218 | 120 | 15 | **≈ 353** [295–419] | **−53** |
| ADR-0030 target, for reference | ≈ 137 | 120 | 15 | ≈ 287 (includes ≈ 15 slack) | +13 |
| **v1.1 design, AI at expected demand** | **≈ 176** [158–220] | 96.5 | 10 | **≈ 283** | +17 (but the demand exceeds the dynamic cap; see below) |
| **v1.1 design, fixed USD 120 cap reached** | ≈ 176 | 120 | 15 | **≈ 311** | **−11** (breaks C-06) |
| **v1.1 design, dynamic cap reached** (ADR-0030, §3.5) | ≈ 176 | **≈ 91** | 15 | **≈ 282** | **+18** |

**Why v1.1 lands at ≈ 176 non-AI and not the ≈ 137 assumed in ADR-0030.** The 137 used the review's "lean dev" of USD 14, which relied on removing GuardDuty and using AWS-owned keys, and ADR-0030 rejected both. The 137 also predates the other new ADRs. The ≈ +39 breaks down as follows:

- **Dev at ≈ 25 instead of 14: ≈ +11.**
- **New prod items: ≈ +17.** Cognito WAF 8.5, two extra Route 53 checks 2, SMS pages 1, exam-window canary 0.8, two extra secrets 0.8, two new queues 0.5, data events 0.5, small functions 0.25.
- **Remaining prod quantities: ≈ +8.** AppConfig is priced at a central USD 10 and alarms at 7, both above the review's implied post-fix figures.
- **CSPM in security: ≈ +3.**
- **Recovery account: ≈ +0.5.**

**Result.** With the dynamic cap, the 1k bill stays inside USD 300 **by construction**: the total at cap is 300 − 0.1 × non-AI, so the headroom of ≈ 18 is the 10 % contingency. The cost is that **the AI cap at launch is ≈ USD 91, not 120**. That is just below the expected AI demand of ≈ 96.5, so in an average month the per-pool ladder (ADR-0035) engages in the last days of the month. §6 lists the open levers that would bring the cap back to 120.

### 3.5 Dynamic AI cap (ADR-0030), worked example at 1k

`cap = min(40 + 0.55 × paid subscribers, 300 − 15 (dev AI) − 1.1 × trailing-30-day non-AI actual)`. USD 120 is an upper bound. `admin-cost-snapshot` recalculates the cap monthly from the daily Cost Explorer snapshot and publishes it to `ai-limits`. The Bedrock budget is re-based to 1.1 × cap. The global cap equals the sum of the pool caps (ADR-0035).

| | Year 1 | Year 2 (KMS +12) | Year 3+ (KMS +24) |
|---|---|---|---|
| Non-AI actual, all accounts | ≈ 176 | ≈ 188 | ≈ 200 |
| Revenue term: 40 + 0.55 × 150 | 122.5 | 122.5 | 122.5 |
| Envelope term: 300 − 15 − 1.1 × non-AI | 300 − 15 − 193.8 = **91.2** | 78.0 | 64.8 |
| **Cap** (min of both, ≤ 120) | **≈ 91** | **≈ 78** | **≈ 65** |
| Pools, split pro rata to the 40/80 design (free / paid) | ≈ 30 / 61 | ≈ 26 / 52 | ≈ 22 / 43 |
| Expected demand (free / paid) | ≈ 28 / 68 | same | same |
| AWS total at cap (non-AI + cap + dev 15) | **≈ 282** | ≈ 281 | ≈ 280 |
| Bedrock prod budget (1.1 × cap) | ≈ 100 | ≈ 86 | ≈ 71 |

KMS rotation alone erodes the cap by ≈ USD 13 a year. If the paid user base grows while non-AI holds still, the revenue term rises, but the envelope term keeps limiting the cap at the 1k scale. Once the PO confirms a growth ceiling (§8), that ceiling replaces 300 in the formula.

### 3.6 Fixed floor at zero users

| | v1.0 as designed | **v1.1 design** |
|---|---|---|
| Prod | ≈ 91 | **≈ 82**: CloudFront Pro 15, admin WAF 11, Cognito WAF 7, CSPM/Config ≈ 10, alarms 7, custom metrics ≈ 6 (prorated), KMS 5.2, secrets 4.8, SQS idle 4.7, Route 53 checks 4, AppConfig ≈ 2, Synthetics 1.9, GuardDuty ≈ 1.5, misc ≈ 2 |
| Dev | ≈ 37 | **≈ 20** (KMS 5.2, CloudWatch 4, secrets 3.6, GuardDuty 2, SQS 1.8, misc 3) |
| Management + security + recovery | ≈ 10 | **≈ 12.5** |
| **Total floor** | **≈ 138** | **≈ 115** |

The review quoted ≈ 80 "with fixes". That figure assumed the rejected lean dev (≈ −11 against this table) and excluded the Cognito WAF (7), the extra Route 53 checks (2) and CSPM in security (3).

## 4. Sensitivity

### 4.1 AI prompt-cache hit rate (ADR-0035)

At 1k the lesson-pack checkpoint breaks even at about 22 % hits (5-min cache). Below 25 % it is switched off automatically, so a low hit rate costs at most the uncached price.

| Lesson-pack hit rate | Tutor (row 33) | Δ vs v1.0 |
|---|---|---|
| 50 % (v1.0 assumption) | 48.8 | — |
| 25 % (toggle threshold) | ≈ 53.5 | +4.7 |
| **10–20 % → checkpoint off (v1.1 baseline)** | **≈ 54.2** | **+5.4** |
| + system prompt on the 5-min TTL at 70 % hits (instead of 1 h at 97 %) | **≈ 56.1** | **+7.3 (+15 %)** |

Sonnet R3 carries ≈ 60 % of the delta. At 10k (v1 assumed 80 % hits) the same mechanics add up to ≈ +45 if hit rates stay low; this is the top of the row 33 range.

### 4.2 Exam month (2× AI demand), 1k

| | Average month | Exam month |
|---|---|---|
| AI demand (prod) | ≈ 96.5 | ≈ 193 |
| Non-AI (usage-driven lines ≈ 1.5×, plus canary up to 150 h at 5 min) | ≈ 176 | ≈ 186 |
| Cap in force (computed from the previous month) | ≈ 91 | ≈ 91 |
| AI billed | ≈ 91 | ≈ 91 |
| AWS total | ≈ 282 | **≈ 292** (headroom ≈ 8) |
| Service effect | Ladder in the last days for the paid pool | ≈ 50 % of AI demand is served on the degraded ladder: R3 → Haiku high at 85 % of a pool, Haiku-R1 only at 100 %. Per-user spend soft caps (paid 1.50, free 0.30) apply. Grading is parked as `pending_ai` only at the global cut-off |
| Next month's cap | — | Falls by ≈ 11 (1.1 × the extra non-AI) |

Without the dynamic cap, the fixed USD 120 cap in an exam month gives ≈ USD 321. The PO should decide whether exam months justify a lower cap in the following month, or whether the formula should use a 90-day trailing average to smooth it (open, §6).

### 4.3 Other ranges

| Driver | Central | Range | Effect on 1k total |
|---|---|---|---|
| AppConfig receipts (cold starts × profiles) | 10 | 3–30 | −7 / +20. **Measure in dev for one week**; if receipts exceed ≈ 15k/month, restrict the extension to functions that evaluate flags |
| Alarm-metrics | ≤ 60 (7) | 6–12 | New ADR alarms push the count: queue-age per queue (ADR-0033), `IteratorAge` per outbox mapping, SLO burn-rate alarms (ADR-0040), sign-in failure ratio (ADR-0038), admin-identity alarms (ADR-0037), ledger and claims alarms. Uncontrolled, the count reaches ≈ 100–120 (+5). Keep the CI-checked alarm budget |
| Custom metrics | 60 series (15) | 13–20 | Cardinality is fixed in the EMF table and tested in CI |
| GuardDuty | 5.5 | 4–8 | 10k: 15–50 |
| Backup (LAG incremental or full) | 4.0 | 3.5–7 | 10k: 26–61 |
| Edge data transfer at 10k | 80 | 80–123 | Reconcile working/01 (0.4 TB) against working/07 (1.5 TB) |
| AI usage | 96.5 | ±25 % | Capped; affects service level, not spend |

## 5. Unit economics against SEK 100–200 per month

| Metric | v1.0 as designed, 1k | **v1.1, 1k (dynamic cap reached)** | **v1.1, 10k (formula cap reached)** |
|---|---|---|---|
| Revenue (15 % paid × SEK 150 ≈ USD 14.3) | ≈ USD 2,140 | ≈ USD 2,140 | ≈ USD 21,400 |
| AWS total | ≈ 315 | **≈ 282** | **≈ 1,405** |
| AWS cost per **registered** student | ≈ USD 0.32 | **≈ USD 0.28** | **≈ USD 0.14** |
| AWS cost per **paying** student | ≈ USD 2.10 | **≈ USD 1.88** (≈ SEK 20) | **≈ USD 0.94** (≈ SEK 10) |
| AWS cost as % of revenue | ≈ 15 % | **≈ 13 %** | **≈ 6.6 %** |
| AI: average active paid student | ≈ USD 0.50 | ≈ USD 0.57 | ≈ USD 0.55 |
| AI: paid student at every quota | ≈ USD 5.5 | **≈ USD 3–4** (deep 50/month; spend soft cap USD 1.50, then Haiku-only) | same |
| AI: free student at every quota | ≈ USD 0.38 | ≤ ≈ USD 0.40 (soft cap USD 0.30, then Haiku-only) | same |

Neither tier loses money per user at its quota ceiling. `CostPerActiveStudent` and `CostPerPaidSubscriber` are computed daily by `admin-cost-snapshot` and shown on the cost dashboard, with the launch value as the baseline (COST-09). Shared costs that tags miss (CloudWatch, KMS, Cognito, the CloudFront plan) are allocated through the Cost Category `platform-shared`.

## 6. Mitigations still open (in order of impact)

The following are now **in the baseline** and are no longer mitigations:
- per-module alarms;
- scoped AppConfig and maintenance in SSM;
- the dynamic cap;
- the lean dev profile with quiet hours;
- static catalogue, outline and plan bundles (ADR-0034);
- Backup tiers with incremental backups, and Tier B PITR-only (ADR-0039);
- the paid deep quota at 50;
- per-pool ladders and per-user spend soft caps;
- cache toggles.

Two v1 options were **rejected** by ADR-0030 and ADR-0039 and are removed: no GuardDuty in dev or AWS-owned keys in dev, and excluding the tutor table from Backup (it holds the spend counters and is Tier A).

**A. Levers that would restore a USD 120 cap at 1k.** The cap reaches 120 when non-AI ≤ ≈ 150, so ≈ −26 is needed. **PO decision; none is decided.**

| Lever | Saving/month | Note |
|---|---|---|
| Load the AppConfig extension only in functions that evaluate a flag (cfn-guard or Aspect) | −5 to −7 | Brings row 16 to ≈ 3–5 |
| Custom metrics ≤ 40 series | −6 | Drop per-route dimensions that logs can answer |
| Consolidate dev CMKs 5 → 2 (still CMKs, so no ADR-0021 exception needed) | −3 (−9 by year 3) | Amend the ADR-0021 key map for dev only |
| Scope CSPM controls and Config resource types (prod + security) | −3 to −5 | Disable FSBP controls for unused services |
| Admin WAF 6 → 4 rules | −2 | The IP allowlist and admin mTLS already gate the plane |
| Merge small secrets (origin secret, unsubscribe HMAC, signed-cookie key) into one JSON secret per module | −1 to −1.5 | Rotation is per secret, so rotate them together |
| Contingency 1.1 → 1.05 after 3 months of actuals | +9 of cap | No spend saving; uses less of the safety margin |

**B. AI levers (AppConfig, no redeploy).**
- Free deep quota → 0.
- Grading escalation threshold 0.75 → 0.65 (Sonnet share ≈ 25 % → ≈ 12 %).
- Lesson pack 3k → 2k tokens.
- Free tier R2 → R1 only.

**C. Platform levers (mostly 10k).**
- Stay on CloudFront pay-as-you-go rather than Business at 10k.
- `tutor-stream` to 256 MB (I/O-bound; ≈ −20 at 10k).
- Evaluate Lambda Web Functions with active-CPU billing (SKUs exist in eu-north-1).
- Infrequent Access log class and 7-day retention for access logs (≈ −5 to −8 at 10k).
- EventBridge → Lambda with a target DLQ for very low-volume prod consumers (≈ −0.26 per queue).
- DynamoDB Standard-IA for the tutor table above about 50 GB.

**D. Credits.** Apply for AWS Activate (optional; never counted in a budget). Check whether credits cover Marketplace-billed Claude usage.

## 7. Budgets configured (management account)

| Budget | Amount (USD) | Alerts | Action |
|---|---|---|---|
| `qmath-org-total` | 300 | 50/80/100 % actual, 100 % forecast | — |
| `qmath-prod` | 250 | same | — |
| `qmath-dev` | 50 | same | — |
| `qmath-recovery` (new, proposed) | 5 | 100 % actual | — (any spend outside a drill is investigated) |
| `qmath-bedrock-prod` (Bedrock **+ AWS Marketplace**) | **1.1 × dynamic cap** (≈ 100 at launch), re-based monthly | 50/80/100 % | 110 %: attach `qmath-deny-bedrock` to the AI roles (manual approval) |
| `qmath-bedrock-dev` | 15 | 80/100 % | 100 %: SCP `DenyBedrockInvoke` on the dev OU (automatic) |
| Module tag budgets (`qmath:module`) | tutor ≈ cap + 10, exams 25, analytics 15 | 80/100 % | — |

Cost Anomaly Detection runs per service, per linked account and per `qmath:module` (it covers Bedrock Marketplace models). It alerts immediately at ≥ USD 10 and ≥ 20 %, and sends a daily summary at ≥ USD 5. Pre-launch steps:
- activate the `qmath:*` cost allocation tags (forward-only);
- turn on the Organization free-tier usage alerts;
- publish the first `CostPerActiveStudent` baseline.

## 8. Growth, 10k students and the PO ceiling

| | v1.0 doc (v1) | v1.0 recomputed | **v1.1** |
|---|---|---|---|
| Prod non-AI | 441.6 | ≈ 528 | **≈ 479** |
| Dev (non-AI + AI) | 37.7 | ≈ 65 | **≈ 39.5** |
| Management + security + recovery | 14 | 14 | **≈ 17.5** |
| Prod AI, expected | 789 | 812 | **≈ 832** |
| **AWS total, expected** | 1,282 | ≈ 1,419 | **≈ 1,369** [≈ 1,330–1,560] |
| **AWS total, AI at the formula cap** (40 + 0.55 × 1,500 = 865) | ≈ 1,394 | ≈ 1,470 | **≈ 1,405** |

- **10k is still outside USD 300, and that will not change.** Non-AI prod alone (≈ 479) is above it. At 10k the envelope term of the cap formula would be negative, so the cap rule needs the **product-owner ceiling** in place of 300. The SRS mentions "USD 3,000/month", and the PO must confirm it as the growth ceiling (ADR-0024). With 3,000, the envelope term is 3,000 − 15 − 1.1 × ≈ 525 ≈ 2,400, so the revenue term (865) sets the cap, and 10k runs at ≈ 47 % of the ceiling.
- **The budget is re-based at these triggers:**
  - (proposed) paid subscribers above ≈ 400, or the dynamic cap at or below USD 70 for two consecutive months;
  - the CloudFront plan switch (ADR-0004, about 10k);
  - pool sharding (ADR-0035, about 3k students or conflicts above 0.5 %);
  - Inspector enablement.
- **At about 10k, origin mTLS replaces the student authorizer** (ADR-0031). It needs no extra spend, because the distribution is already pay-as-you-go.
