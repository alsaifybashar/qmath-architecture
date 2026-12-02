# Cost Optimization — WA review v2

## Summary

**Risk level: High.** I checked every line of `cost-estimate.md` against the AWS Price List API for eu-north-1, and global or us-east-1 where relevant (CLI `aws pricing get-products`; the pricing MCP server failed to connect). The unit prices the designers quoted are mostly correct, including the Claude Haiku 5.5 and Sonnet 5.5 EU-profile Marketplace rates and the CloudFront Pro plan at USD 15. What is missing is quantities for fixed-cost items the design creates:

- **AppConfig "configurations received".** Every Lambda cold start pays to fetch its config profiles. The estimate allows USD 0.50; my range is USD 5–60.
- **CloudWatch alarm-metrics.** The per-function alarm defaults create about 270 alarm-metrics. The estimate allows USD 4.50; my figure is USD 17–36 per environment.
- **Custom-metric cardinality** is higher than the "≈ 40 series" assumed.
- **The same alarms are deployed in dev.**

With these corrected, the 1k-student AWS bill is **≈ USD 315/month (range 257–381) before AI reaches its cap, and ≈ USD 353 at the cap**. The estimate says ≈ 234 and ≈ 269. The fixed floor with zero users is ≈ USD 138. The USD 120 AI cap fits under USD 300 only if four cheap fixes land (COST-01, COST-02, COST-06, COST-03). Governance is above average: real-time AI cap, Budgets actions, anomaly detection that covers Bedrock Marketplace models, and tagged application inference profiles. It still lacks a dynamic link between the cap and the non-AI actuals, and a tracked unit-cost KPI.

## Findings

| ID | WA BP (ID + URL read) | Severity | Finding | Evidence (file §/line) | Recommendation | Proposed doc change |
|---|---|---|---|---|---|---|
| COST-01 | COST05-BP03 https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_select_service_thorough_analysis.html | **High** (Moderate × High) | **AppConfig is priced on polls, but the real driver is "configurations received".** The price list has `EUN1-AppConfig-Deployments` at USD 0.0008 per configuration received (SKU 7YRBEXP7J4SNTX3E) and requests at USD 0.20/M. The AWS pricing example bills each delivered configuration. Every new Lambda execution environment opens a new session, and its first fetch returns the full profile. With about 45 functions reading 2–3 profiles each, cold starts drive the cost: about 10k–75k cold starts/month at 1k students gives about 20k–150k receipts, i.e. USD 15–120. I use a central USD 25 at 1k and USD 60 at 10k. The estimate has USD 0.50 / 2.00. The 30-min canary and the scheduled jobs also add a floor of about USD 5–10. | cost-estimate.md row 16 (line 56); README §4.5 line 208 ("Lambdas read the profiles through the AppConfig extension"); pricing page https://aws.amazon.com/systems-manager/pricing/ (search chunk) | Only functions that need runtime flags should call AppConfig. Merge `feature-flags` and `maintenance` into one profile. Serve per-module maintenance from the already-published `client.json` / one SSM standard parameter for non-tutor APIs, and keep `ai-limits` in the tutor only. Measure usage type `EUN1-AppConfig-Deployments` in dev for one week before build sign-off. | README §4.5; cost-estimate row 16; ADR-0022 (AppConfig scope) |
| COST-02 | COST05-BP03 (URL above); COST05-BP06 https://docs.aws.amazon.com/wellarchitected/2024-06-27/framework/cost_select_service_analyze_over_time.html | **High** (Moderate × High) | **Alarm and metric counts are about 6× and 1.5× what the estimate assumes.** Each `QmathMonitoredFunction` gets error-rate (metric math, 2 metrics), throttle and p95 alarms. That is about 4 alarm-metrics × 45 functions = 180. On top come about 17 DLQs, 12 tables × 2 metrics, 12 APIs × 3, about 15 AI/SES/Firehose alarms, CodeDeploy alias alarms and a composite. Total ≈ 270–360 alarm-metrics at USD 0.10 (SKU XWA5C8TQDRYG6RN7), so **USD 17–36/month**. The estimate has USD 4.50. AWS bills metric-math alarms per referenced metric, so "SUM of DLQs in one alarm" does not save money. Custom metrics: the working/07 catalogue (Model × Tier dimensions and others) already gives about 60 series, USD 13–20 against USD 10.80. The same stacks deploy to dev ("prod-like"), which adds about USD 22 there. | cost-estimate rows 24–25 (lines 64–65), §3.2 line 92; README §13 line 841; working/07 line 22 (default alarms per function), lines 88–106; CloudWatch billing doc https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch_billing.html (search chunk: "cost for each alarm-metric that's referenced") | Alarm per **module**, not per function. Use one EMF `ModuleErrors{module}` metric (11 series) plus account-level Lambda `Errors`/`Throttles`, which have no dimension and cost 1 metric each. Point the CodeDeploy alarms at the module alarm. Keep DLQ and table alarms as single-metric alarms. Fix the EMF dimension sets in a table and test them in CI. In dev, deploy only DLQ alarms and the composite. Target: ≤ 60 alarm-metrics in prod, ≤ 10 in dev. | ADR-0022; README §13; cost-estimate rows 24–25 and §3.2 |
| COST-03 | COST01-BP01 https://docs.aws.amazon.com/wellarchitected/latest/framework/cost01-bp01.html; COST02-BP05 https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_govern_usage_controls.html | **High** (Moderate × High) | **The USD 120 AI cap and the USD 300 org budget are fixed numbers, not derived from verified non-AI cost.** As designed, my central 1k non-AI is about USD 218 across all accounts. Add the USD 15 dev Bedrock cap and the remainder for prod AI is about USD 67, or about USD 45 after a 10 % contingency. That is below the expected AI usage of USD 87. The growth formula (40 + 0.55 × paid) ignores non-AI cost. The guardrail cost (~USD 0.00015/call) is not clearly in the settled price table. The BP asks for driver-based forecasts and budgets "calculated, realistic, and based on your forecasts". | ADR-0015 lines 13–16; ADR-0024; cost-estimate §3.4 line 109, §6 lines 151–156 | Adopt a monthly rule (recorded in ADR-0015): **cap = min(40 + 0.55 × paid, 300 − 15 (dev AI) − 1.1 × trailing-30-day non-AI actual)**. `admin-cost-snapshot` computes it from the daily Cost Explorer snapshot and publishes it to `ai-limits`. Re-base `qmath-bedrock-prod` to 1.1 × the current cap. Add Guardrail text units to the price table. Keep USD 120 as an upper bound only after COST-01/02/06 are implemented. | ADR-0015, ADR-0024; cost-estimate §3.4, §6 |
| COST-04 | COST05-BP06 (URL above) | Medium (Moderate × Medium) | **The Backup line does not say full or incremental DynamoDB backups, and the logically air-gapped (LAG) vault has its own rates.** Verified prices: warm DynamoDB USD 0.10/GB-mo (25KNEXXEEM3AY3BK), incremental "optimized" 0.14 (XWY2DH8BY658TAPY), LAG warm 0.115 (UWW3TAD4NJRE38M6), LAG optimized 0.161 (DGJMK3QEDBVG6BND), S3 0.05 local and 0.0575 LAG. Ten retained recovery points (7 daily + 3 monthly) copied to LAG cost about USD 61 at 10k with full backups and about USD 26 with incremental (estimate: 35). The AWS docs say incremental is the default for *new* AWS Backup customers. Whether LAG copies stay incremental is unverified. | cost-estimate row 20 (line 60), note 7 (line 29); README §12.2 line 794; AWS Backup doc https://docs.aws.amazon.com/aws-backup/latest/devguide/working-with-supported-services.html (search chunk) | State "DynamoDB advanced features plus incremental backups on" in ADR-0020. Verify the LAG copy semantics in a dev drill. Price 10k at USD 26–61 and keep mitigation 3 (exclude tutor/analytics, rely on PITR) as the trigger above USD 40. | ADR-0020; cost-estimate row 20 |
| COST-05 | COST05-BP06 (URL above) | Low | **KMS cost rises every year because of rotation.** CMKs cost USD 1 per key *version* (FJZGZWXK3EGTGQXE). The first and second rotations each add USD 1/month (KMS pricing page). Yearly rotation is specified (working/06 line 38). Five prod, five dev and two security keys go from USD 12 to USD 24 in year 2 and USD 36 from year 3, unless dev moves to AWS-owned keys. | cost-estimate rows 22, §3.2 line 90, §3.3; ADR-0021; README §11.1 lines 700–710; https://aws.amazon.com/kms/pricing/ (search chunk) | Use AWS-owned/managed keys in dev (cost-estimate §5 item 9). Show the year-2 and year-3 KMS line in the estimate. | ADR-0021; cost-estimate rows 22, §3.2 |
| COST-06 | COST04-BP04 https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/cost_decomissioning_resources_decomm_automated.html; COST02-BP05 (URL above) | Medium (Moderate × Medium) | **The dev account costs about USD 60, not 32.70, and would hit its USD 50 budget.** Causes: the prod-like alarm set (+~22), AppConfig receipts from CI and sandbox cold starts (+~5), and the SQS free tier now being shared across the Organization (+0.65). The lean options (AWS-owned keys, no dev GuardDuty) are listed only as mitigations. All 16 consumer queues long-poll 24×7. | cost-estimate §3.2 (lines 84–96), §5 item 9 (line 144); README §15 line 927 vs §14.5 line 916 (dev PITR stated both "no" and "on") | Decide now (v1 F-19). Dev uses AWS-owned keys, no GuardDuty, alarms limited to DLQ + composite, and an EventBridge Scheduler job that disables the ESMs 19:00–07:00 and at weekends. That saves about 65 % of the idle SQS cost. Target is USD 25 non-AI dev. Fix the PITR contradiction. | README §15; cost-estimate §3.2; ADR-0027 |
| COST-07 | COST01-BP01 (URL above) | Low | **The free-tier and credit assumptions are wrong for a four-account Organization.** AWS applies the free tier "to the total usage across all accounts in an AWS organization", not to each account. working/07 assumes the opposite. Accounts in an Organization "aren't eligible for AWS Free Tier plan benefits" (re:Post), so the USD 200 credits in note 11 / mitigation 10 probably do not apply. The effect is small (about USD 1–5/month at 1k: SQS, Lambda, CloudWatch 10/10) but it removes the claimed cushion for months 1–6. | cost-estimate note 11 (line 33), §5 item 10 (line 145); working/07 line 195; https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/useconsolidatedbilling-effective.html (search chunk); https://repost.aws/knowledge-center/aws-free-tier-account-start-expire (search chunk) | Delete the per-account free-tier and credit claims. Apply for AWS Activate instead. Turn on the organisation free-tier usage alerts in the management account. | cost-estimate notes 10–11, §5 item 10 |
| COST-08 | COST05-BP06 (URL above) | Low | **Several 10k-student lines are likely low, but 10k is outside the USD 300 envelope anyway.** (a) GuardDuty Lambda Protection bills USD 1.05/GB of Lambda network logs (QJ3DGS8HYVTW3X77) and USD 4.20/M management events (J9WN77BF7ZCK2T2Z). With about 30M+ invocations, USD 15–50 is plausible against 10 (volume unverified). (b) Pay-as-you-go edge data transfer: working/01 assumes 400 GB/month and working/07 implies about 1.5 TB. Above the 1 TB free tier at USD 0.085/GB (VU3485RNDU6HBQF6), that is +0 to +43. | cost-estimate rows 1, 28; working/01 line 187; working/07 line 135 | Use the 30-day GuardDuty trial in prod to read the projected cost before trusting row 28. Reconcile one edge data-transfer assumption. | cost-estimate rows 1, 28 and Sensitivity |
| COST-09 | COST02-BP02 https://docs.aws.amazon.com/wellarchitected/latest/framework/cost02-bp02.html; COST03-BP06 https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_monitor_usage_allocate_outcome.html; COST03-BP02 https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_monitor_usage_org_information.html | Low | **There is no tracked unit-cost KPI, and tag-based attribution has gaps.** Unit economics (§4) are computed once. The admin cost view has no cost-per-active-student or cost-per-paid KPI, although `ActiveStudentsDaily` and the subscription data exist. Cost allocation tag activation (management account, forward-only) is in working/07 but not in README/ADRs. Shared costs that tags miss (CloudWatch metrics and alarms, KMS keys, Cognito, CloudFront plan) are not allocated, so the module tag budgets (tutor 130, exams 25, analytics 15) understate. | cost-estimate §4, §6 line 156; README §13 lines 843–846; working/07 line 273 | Add `CostPerActiveStudent` and `CostPerPaidSubscriber` to `admin-cost-snapshot` and the cost dashboard, with a baseline at launch. Add a pre-launch step to activate the `qmath:*` cost allocation tags. Add a Cost Category "platform-shared" with a fixed split rule. | README §13; ADR-0022 |
| COST-10 | COST05-BP03 (URL above) | Low | **The USD 15 Pro-plan decision depends on Pro-only features (protects against an accidental USD 200 Business upgrade).** The verified Pro plan (SKU ZV6NSURPZJGXK373: 10M requests, 50 TB, 50 GB S3 credit) excludes regex-based WAF rules, custom cache policies and custom origin-request/response-header policies. The rule `rl-exams-ai` on `/api/exams/*/submit*` must therefore be built from STARTS_WITH/CONTAINS byte-match statements, not regex. Pro's 50 GB S3 credit offsets the S3 Standard line (row 19), which the estimate does not count. | README §3.4 line 108; ADR-0004; CloudFront flat-rate doc https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html (read) | Add a cfn-guard rule: no `RegexMatchStatement` or `RegexPatternSetReferenceStatement` in the student ACL. Count the S3 credit in row 19. | ADR-0004; README §3.4 |

## v1 findings re-check

| v1 ID | v1 disposition | Verified status now | Notes / proposed decision |
|---|---|---|---|
| F-10 | Open, before build | **Still open, and worse than v1 assessed** | **Decision:** (1) Replace the estimate with the verified table below and keep the price-list SKUs in it. (2) Implement COST-01, COST-02 and COST-06 before the budget is committed. (3) Adopt the dynamic cap rule in COST-03. With the fixes, 1k non-AI is about USD 137 across all accounts. Adding dev AI at 15 gives a prod-AI remainder of about USD 148, or 134 after 10 % contingency, so the USD 120 cap fits with about USD 14 slack (about 7 in year 2 after KMS rotation). Without the fixes the cap would have to be about USD 45. The v1 alarm concern is confirmed: about 270–360 alarm-metrics, not about 45. |
| F-16 | Accepted as Low backlog | **Still open** (README §4.4 line 188 and §5.4 step 5 unchanged) | **Decision:** drop the `G#…#TOTAL` item from the reservation `TransactWriteItems`. The global cap is exactly the sum of the free and paid pools (40 + 80), so it is redundant. Shard each pool item N = 4 (`POOL#paid#k`, random k) and sum them in the hourly `ai-spend-snapshot` and the pre-flight `BatchGetItem`. Transaction items drop from 5 to 4 (about 20 % fewer WRUs on the AI accounting path) and the hot key disappears. Add a `TransactionConflict` EMF metric. |
| F-19 | Accepted as Low backlog | **Still open, and dev is understated** (about USD 60 vs 32.70; see COST-06) | **Decision:** adopt the COST-06 lean dev profile (AWS-owned keys, no dev GuardDuty, minimal alarms, ESMs off outside working hours, AppConfig limited) with a target of USD 25 non-AI + USD 15 AI cap. Fix the README §15 vs §14.5 PITR contradiction (PITR in dev costs well under USD 1). |

## Strengths

- Real-time, fail-closed AI accounting (reserve, then settle) sits in front of Budgets. The Bedrock budget covers AWS Marketplace, and Cost Anomaly Detection does monitor Bedrock third-party models ([CAD doc](https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html)).
- The AI unit prices are correct. Haiku 5.5 EU at 0.11/0.55, Sonnet 5.5 EU at 2.20/11.00, Nova Micro and the Guardrails content filter at USD 0.15 per 1k text units all match the price list. The working/05 per-call model reproduces to within 1–5 %.
- CloudFront Pro as a denial-of-wallet guard (no overage, WAF-blocked requests not counted, 3× first-spike grace), with an explicit switch trigger to pay-as-you-go.
- No VPC or NAT, arm64 throughout, Scheduler inside its 14M free invocations, DynamoDB storage inside its 25 GB free tier at 1k, so there is no idle compute.
- Two Budgets actions fit in the free 62 action-budget-days. Budgets reports and CAD cost nothing extra. Cost Explorer API use is small (USD 0.01 per request).
- Tagged application inference profiles per route and tier give a correct basis for AI attribution.
- The 10k overrun and the dependency on the PO's growth ceiling are stated openly.

## BPs read

Read with `aws___read_documentation`:
- COST01-BP01 Establish cloud budgets and forecasts: https://docs.aws.amazon.com/wellarchitected/latest/framework/cost01-bp01.html
- COST02-BP02 Allocate costs based on workload metrics and business outcomes: https://docs.aws.amazon.com/wellarchitected/latest/framework/cost02-bp02.html
- COST02-BP05 Implement cost controls: https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_govern_usage_controls.html
- COST03-BP02 Add organization information to cost and usage: https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_monitor_usage_org_information.html
- COST03-BP06 Allocate costs based on workload metrics: https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_monitor_usage_allocate_outcome.html
- COST04-BP04 Decommission resources automatically: https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/cost_decomissioning_resources_decomm_automated.html
- COST05-BP03 Perform a thorough analysis of each component: https://docs.aws.amazon.com/wellarchitected/2025-02-25/framework/cost_select_service_thorough_analysis.html
- COST05-BP06 Perform cost analysis for different usage over time: https://docs.aws.amazon.com/wellarchitected/2024-06-27/framework/cost_select_service_analyze_over_time.html
- COST09-BP02 Implement a buffer or throttle to manage demand: https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/cost_manage_demand_resources_buffer_throttle.html
- Service doc (read): CloudFront flat-rate pricing plans: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html

Search chunks only (not full pages): COST01-BP03 (2025-02-25), KMS pricing, Cognito pricing, Systems Manager/AppConfig pricing, CloudWatch billing, AWS Backup DynamoDB advanced features, consolidated-billing free tier, CAD, Bedrock application inference profiles, Lambda free tier (re:Post).

Note: the latest framework renumbers cost BPs (account-level practices moved to Cloud Foundations). Where the latest ID differs, I cite the 2025-02-25 COST01–COST11 IDs.

## Unverified claims

- **AppConfig and cold starts:** that a new Lambda execution environment's first fetch counts as a billed "configuration received". This is inferred from the pricing example and the session API model. Cold-start counts (10k–75k/month at 1k) are my estimates.
- **SQS idle polling:** that the Lambda SQS ESM keeps about 5 long-polling pollers per queue (about 648k requests per queue per month).
- **CloudWatch free tier:** 10 alarm-metrics and 10 custom metrics free, 3 dashboards free.
- **GuardDuty Lambda volume:** network-log volume per Lambda invocation, and whether the GuardDuty trial shows a projected cost.
- **AWS Backup:** whether incremental DynamoDB backups stay incremental when copied to the LAG vault; whether same-region cross-account copy adds transfer charges; which account is billed for LAG storage.
- **Bedrock pricing:**
  - EU-profile (`eu.`) price equals the eu-north-1 source-region SKU for Nova.
  - A Guardrail text unit is 1,000 characters.
  - Cross-region inference within the EU adds no data-transfer charge.
  - Application-inference-profile tags reach Marketplace-billed Claude line items.
- **Haiku 5.5 price:** USD 0.11/0.55 per 1M (SKUs 6ASFTTF8N6RFEBD2, 22QAQF8MGHZVA573) is confirmed in the price list but is 10× below Haiku 4.5. I could not confirm it on a documentation page; check it before launch.
- **Smaller items:**
  - Security Hub CSPM and Config volumes (USD 12/17 kept as estimated).
  - Pay-as-you-go delivery price of CloudFront standard logs v2 to S3.
  - The Route 53 health check on a CloudFront endpoint counts as an "AWS endpoint" (USD 1 + 1 options).
  - Domain registration cost.
  - DynamoDB Streams reads by Lambda are free.
  - Same-account EventBridge→SQS delivery is free.
  - Lambda Web Functions billing semantics. The SKUs exist in eu-north-1, so the cost-estimate §5 item 4 assumption that they are not yet available in eu-north-1 looks outdated.
  - Cognito threat protection for students would require Plus (USD 0.02/MAU, no free tier); not budgeted.

## Verified cost table

All prices are USD list prices from the Price List API on 2026-12-02 (eu-north-1 unless noted). "Recomp." is my central figure as designed; ranges are in brackets. ✓ means within ±10 %.

**Prod account**

| # | Line | Doc 1k / 10k | Verified unit price (SKU or doc) | Recomp. 1k | Δ 1k | Recomp. 10k | Δ 10k |
|---|---|---|---|---|---|---|---|
| 1 | CloudFront student | 15 / 80 | Pro USD 15 (ZV6NSURPZJGXK373, 10M req); PAYG HTTPS USD 0.012/10k (YA5QZD7XG45UGHCH), DTO 0.085/GB (VU3485RNDU6HBQF6); WAF ACL 5, rule 1, req 0.60/M (AP5SU88QZKVCKKQE, ASQBUPHMATQGHXE9, 2QHEHRNQZP2MD68S) | 15.00 | 0 ✓ | 80 [80–123] | 0 to +43 |
| 2 | Admin CF + WAF (6 rules) | 11 / 11.5 | as above | 11.12 | +0.1 ✓ | 11.5 | 0 ✓ |
| 3 | Apex Free plan | 0 | Free USD 0 (62NKXBU85SAM2UCH) | 0 | 0 | 0 | 0 |
| 4 | Route 53 health check | 2 / 3.5 | AWS endpoint free ≤ 50, options USD 1 each (T9BUZ8SXFA6XMDPT); zone 0.50 (KVPGEJE88UW8S779) | 2.00 | 0 ✓ | 3.5 | 0 ✓ |
| 5 | Edge/WAF logs | 0.5 / 3 | Pro covers CloudWatch Logs ingestion only (CF doc); S3 delivery unverified | 0.5 | n/v | 3 | n/v |
| 6 | Regional WAF on Cognito | 0 / 9.5 | as row 1 | 0 | 0 | 8.6–9.2 | ✓ |
| 7 | Cognito student | 1 / 15 | Essentials 0.015 (Y63YB6CSPG7WZHBK), 10k MAU free; OIDC 0.015 (RX5H9JUWTXXVX875), 50 free | 0.60 | −0.4 | 12.75 | −2.3 |
| 8 | Cognito admin (Plus) | 0.2 / 0.4 | 0.02/MAU (C4TP2PGR5X8WQU3S), no free tier | 0.40 | +0.2 | 0.40 | 0 |
| 9 | Cognito triggers | 0.5 / 2 | Lambda (row 12) | 0.5 | ✓ | 2 | ✓ |
| 10 | HTTP APIs ×11 | 3 / 30 | 1.06/M (863ZPQVR2S7G7A5N) | 2.65 | −0.35 | 26.5 [21–32] | −3.5 |
| 11 | REST API (tutor) | 0.2 / 1.5 | 3.50/M (CFBCYEWAZYGD8CPS) | 0.18 | ✓ | 1.75 | ✓ |
| 12 | Lambda arm64 | 5 / 51 | GB-s 0.0000133334 (VRFJ836X75T58FNT), req 0.20/M (R3N9VPKCMSVAJDEH); free 400k GB-s + 1M req, shared across the Organization | 5.5 | +0.5 | 58 | +7 |
| 13 | EventBridge + Scheduler | 0.4 / 3.5 | 1.00/M events (9F677KT9UFE9EZQX); Scheduler first 14M free (J23QGNYZKAWP2FMK); archive 0.11/GB | 0.25 | ✓ | 3.0 | ✓ |
| 14 | SQS (16 queues, idle polling) | 3.5 / 6 | 0.40/M standard (Y8W4TKQWYZFDM9BG), 0.50/M FIFO | 3.75 | ✓ | 6 | ✓ |
| 15 | Step Functions | 0.1 / 0.5 | 0.025/1k transitions (3JFHXG48ND6GQ33B) | 0.1 | ✓ | 0.5 | ✓ |
| 16 | **AppConfig** | **0.5 / 2** | requests 0.20/M (3Z7ZT77UWJS9D73D); **0.0008 per configuration received (7YRBEXP7J4SNTX3E)** | **25 [5–60]** | **+24.5** | **60 [15–150]** | **+58** |
| 17 | Secrets Manager (8) | 3.5 / 4 | 0.40/secret (CMSG8A9ZU2DMCFPE), 0.05/10k API | 4.0 | +0.5 | 4.5 | +0.5 |
| 18 | DynamoDB on-demand | 5.5 / 46 | WRU 0.67/M (7VPREYYAVVNTF6HA), RRU 0.1345/M (U3XUEPVEBM989J89), storage 0.269 > 25 GB free (7CWH57BC2PWWUQUW), PITR 0.21 (QDK9KV8MHQ6GJP3P) | 5.5 | ✓ | 40–46 | ✓ |
| 19 | S3 | 3 / 15 | 0.023/GB (W3FCBWN4J47P9GU4), GET 0.0004/1k; Pro gives 50 GB credit at 1k | 2.0 | −1.0 | 15 | ✓ |
| 20 | AWS Backup + LAG | 5 / 35 | DDB warm 0.10, incremental 0.14, LAG 0.115 / 0.161; S3 0.05 / 0.0575 (SKUs in COST-04) | 4.6 [4.6–8.1] | ✓ / +3 | 26 [26–61] | −9 / +26 |
| 21 | Firehose + Glue + Athena | 3 / 16 | Firehose 0.02945/GB, conversion 0.018; Glue catalog USD 1/M req; Athena 5/TB | 3 | ✓ (likely high) | 16 | ✓ |
| 22 | KMS (5 CMKs) | 6 / 9 | USD 1/key-version (FJZGZWXK3EGTGQXE), +1 per rotation for the first two; 0.03/10k requests | 6 → 11 (yr 2) → 16 (yr 3+) | 0 / +5 / +10 | 9 → 14 → 19 | same |
| 23 | CloudWatch Logs | 2.8 / 28 | ingest 0.54/GB (2WXCZPMH3FF7XAAZ), storage 0.028 (FC3W9RUMP83VDX52); IA class 0.27 | 2.8 | ✓ | 28 | ✓ |
| 24 | **Custom metrics** | **10.8 / 10.8** | 0.30/metric (D8QWPGZQF8DEFNQD) | **15 [13–20]** | **+4.2** | **15** | **+4.2** |
| 25 | **Alarms/dashboards** | **4.5 / 4.5** | 0.10/alarm-metric (XWA5C8TQDRYG6RN7), composite 0.50 (8E49Y48PT97GCUEV); metric math billed per referenced metric | **26 [17–36]** | **+21.5** | **26** | **+21.5** |
| 26 | X-Ray | 0.1 / 5 | 5.00/M traces (T2449EDEFFW4N4JJ) | 0.1 | ✓ | 5.2 | ✓ |
| 27 | Synthetics (30 min) | 1.9 / 1.9 | 0.0013/run (GFBX78RFZ8TXPJ3N) × 1,440 | 1.87 | ✓ | 1.87 | ✓ |
| 28 | GuardDuty | 3.7 / 10 | management events 4.20/M (J9WN77BF7ZCK2T2Z), S3 0.80/M (PQK8KHHQ5CRX9SYW), Lambda network 1.05/GB (QJ3DGS8HYVTW3X77) | 5.5 [4–8] | +1.8 | 20 [15–50] | +10 |
| 29 | Security Hub CSPM + Config | 12 / 17 | 0.001/check (J9UHU76YXUAQZJRR); Config item 0.003 / 0.012 daily; rule evaluation 0.001 | 12 | n/v | 17 | n/v |
| 30 | Inspector Lambda | 0 / 8 | deferred | 0 | — | 8 | n/v |
| 31 | CloudTrail data events | 1 / 2 | 1.00/M (DZJQD2RFD5B93PYJ) | 1 | ✓ | 2 | ✓ |
| 32 | SES | 1 / 10 | 0.10/1k recipients (455CU3DN9W2Z5R7U) | 1 | ✓ | 10 | ✓ |
| 33 | Bedrock tutor | 48 / 426 | Haiku 5.5 EU: input 0.11, output 0.55, cache write 0.1375 / 1 h 0.22, cache read 0.011 (6ASFTTF8N6RFEBD2, 22QAQF8MGHZVA573, VMKR3AS8BKBN99EW, VA629P7KZGCFF6DN, QBWQUKFPH2ZSHXDJ). Sonnet 5.5 EU: input 2.20, output 11.00, cache write 2.75 / 4.40, cache read 0.11 (9U5VHP6VAWXBKXGG, 4B3V3SHF4QS7V283). Nova Micro 0.038 / 0.152 | 48.8 | +0.8 ✓ | 431.5 | +5.5 ✓ |
| 34 | Bedrock grading | 32 / 316 | as above (0.0063/item) | 33.4 | +1.4 ✓ | 334 | +18 |
| 35 | Guardrails (input) | 4.7 / 47 | content filter 0.15/1k TU (MAVS2V9WKQ6XQ73Q); regex PII free (5UXVU7PFFURZRHDW) | 4.6 | ✓ | 46.4 | ✓ |
| | **Prod non-AI** | 106.7 / 441.6 | | **≈ 158 [126–214]** | **+51** | **≈ 528** | **+86** |
| | **Prod AI** | 84.7 / 789 | | **86.8** | +2 | **812** | +23 |
| | **Prod total** | 191.4 / 1,230.6 | | **≈ 245** | **+54** | **≈ 1,340** | **+109** |

**Other accounts and totals (USD/month)**

| Item | Doc 1k / 10k | Recomputed 1k | Recomputed 10k |
|---|---|---|---|
| Dev (F-19), as designed | 32.7 / 37.7 | **≈ 60** [35–70]. Additions: alarms +22, AppConfig +5, SQS free tier shared across the Organization +0.65. Includes Bedrock 10 | ≈ 65 |
| Dev, lean (COST-06) | — | ≈ 14 non-AI + Bedrock 10 = **≈ 24** | ≈ 28 |
| Management + security | 9.8 / 14 | 9.8 (+2 in year 2 from KMS rotation) | 14 |
| **AWS total, as designed** | 234 / 1,282 | **≈ 315** [257–381] | **≈ 1,419** [1,330–1,617] |
| AWS total, AI at caps (prod 120, dev 15) | 269 | **≈ 353** [295–419] | cap formula 865 → ≈ 1,470 |
| AWS total with COST-01/02/06 fixes, AI at caps | — | **≈ 287** (non-AI ≈ 137 + 135 AI + about 15 slack) | — |
| All-in (+ GitHub Team, Apple ≈ 20) | 254 / 289 at cap | ≈ 335 / 373 at cap (≈ 307 at cap with fixes) | ≈ 1,447 |
| **Fixed floor, 0 users** | "120–150" | **≈ 138** = prod 91 + dev 37 + mgmt/sec 10. Main items: CloudFront Pro 15, admin WAF 11, alarms 26 + 22, KMS 10, SQS idle 8, Security Hub/Config 10, AppConfig about 8 from canary and scheduler cold starts. With fixes ≈ 80 | — |
| **AI cap that fits USD 300 (C-06)** | 120 fixed | As designed: 300 − 218 non-AI − 15 dev AI = 67, ≈ 45 after 10 % contingency. With fixes: 300 − 137 − 15 = 148, ≈ 134 after contingency, so **120 fits** (≈ 127 in year 2) | n/a (PO ceiling) |
| AWS cost per paying student (150 / 1,500) | 1.56 / 0.85 | ≈ 2.10 (≈ 1.91 with fixes) | ≈ 0.95 |
| AWS cost as % of revenue | 11 % / 6 % | ≈ 15 % | ≈ 6.6 % |

Price-list dumps I used are in the scratchpad, with one file per service and region named `<ServiceCode>_<region>.txt` under `/tmp/claude-1000/-home-kali-github-qmath-architecture/d174f532-3768-402d-81ec-0acb5996fced/scratchpad/p/`, for example `/tmp/claude-1000/-home-kali-github-qmath-architecture/d174f532-3768-402d-81ec-0acb5996fced/scratchpad/p/AWSLambda_eu-north-1.txt`. The CloudFront plan and Claude 5.5 prices were queried straight from the CLI and are not saved in a file.
