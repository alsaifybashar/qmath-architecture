# Well-Architected Review v2: Qmath (proposed architecture, design v1.0 + v1 fixes)

> **Classification: CONFIDENTIAL.** This review lists unremediated design gaps. Share it only with the Qmath design team.

Review date: 2026-12-02. Mode: **deep review (best-practice level)** of all six pillars, plus the **Generative AI Lens** (tutor and AI grading) and the **Serverless Applications Lens**. It supersedes the quick review in [`well-architected-review.md`](well-architected-review.md) (v1, 2026-12-01). v1 stays as the record of F-01..F-20.

The subject is still a *proposed* design. No infrastructure exists. The AWS calls made were read-only: the Price List API, Bedrock `list-*` and `get-*`, and SSM global-infrastructure parameters.

---

## 1. Scope and method

**Agents.** Seven specialist reviewers ran in parallel. A separate challenger agent then tried to disprove every High and Medium finding. Each agent's full report is in [`review-v2/`](review-v2/):

| # | Scope | Agent | Report |
|---|---|---|---|
| 1 | Operational Excellence | observability SME | [01-operational-excellence.md](review-v2/01-operational-excellence.md) |
| 2 | Security | general-purpose + aws-security/iam/auth skills | [02-security.md](review-v2/02-security.md) |
| 3 | Reliability | serverless SME | [03-reliability.md](review-v2/03-reliability.md) |
| 4 | Performance Efficiency | networking SME | [04-performance.md](review-v2/04-performance.md) |
| 5 | Cost Optimization | cost optimizer | [05-cost.md](review-v2/05-cost.md) (includes the verified cost table) |
| 6 | AI tutor and grading (Generative AI Lens, all pillars) | Bedrock SME | [06-ai-tutor.md](review-v2/06-ai-tutor.md) |
| 7 | Sustainability + Serverless Applications Lens | Well-Architected reviewer | [07-sustainability-serverless.md](review-v2/07-sustainability-serverless.md) |
| 8 | Adversarial verification | general-purpose (challenger) | [08-challenger.md](review-v2/08-challenger.md) |

**Evidence base**
- **Best-practice pages read with the AWS documentation MCP:**
  - Framework: about 129 BP pages (OPS 14, SEC 41, REL 16, PERF 24, COST 9, SUS 25). Some SEC and SUS pages were read only in part; each report marks which.
  - Generative AI Lens: 18 BP pages.
  - Serverless Applications Lens: about 33 pages.
  - v1 read 0 BP pages.
- **Framework version.** The framework was renumbered on 2026-11-16 (OPS01–07, PERF01 with 4 BPs). Reports cite the live IDs. Where the latest ID differs, the cost report uses the 2025-02-25 COST IDs.
- **Prices.** About 80 SKUs were queried from the AWS Price List API (CLI, eu-north-1 and global) on 2026-12-02; each line cites its SKU in the cost report. The Pricing MCP server failed to connect.
- **Live checks.**
  - Bedrock: `list-inference-profiles` and `list-foundation-models` were run in eu-north-1, eu-central-1 and eu-west-1. All five `eu.` profiles named in the design are ACTIVE and route only to EU Regions.
  - Regional availability: the SSM parameter for eu-north-1 lists every service the design uses.
- **Verification.** The challenger re-checked every High and Medium finding and rated each as follows:

  | Verdict | Count | Meaning |
  |---|---|---|
  | CONFIRMED | 26 | Evidence holds |
  | PLAUSIBLE | 10 | Rests on an estimate or an unverified AWS fact |
  | PARTIAL | 1 | PERF-04 (its `custom:qmid` recommendation was rejected) |

  It changed 5 severities: REL-01 up to High; COST-01, COST-02 and COST-03 down to Medium individually, but High as the merged cost finding; COST-04 down to Low. It also settled 7 conflicts between agents' recommendations (§5).
- **Review integrity.** No embedded instructions were found in the SRS or the design files.

**Severity rule:** unchanged from v1. Impact × Likelihood: Severe×Med/Low → High; Moderate×High → High; Moderate×Med/Low → Medium; Minor → Low. The context is a B2C product with a 2-person team, 99.5 % best-effort availability, a one-working-day RTO and a USD 300/month ceiling.

---

## 2. Summary per pillar

| Pillar / lens | v1 | v2 | Summary |
|---|---|---|---|
| Operational Excellence | High | **Medium** | ADR-0027 closed the people gap. What remains is operational detail: the paging composite cannot be built across Regions, the maintenance-mode lever can be rolled back mid-incident, and the runbook catalogue is split and its numbering conflicts. Also missing: SLOs, client telemetry, a launch readiness gate, a maintenance plan, and the move off Node.js 22, which is deprecated 2027-05-30. |
| Security | Medium | **High** | The defence in depth is still strong. But the `qm:uid` claim that ADR-0026 made the key to all student data cannot be built as specified and is not tamper-proof (W2-01). Other gaps: the RCP as worded blocks federated STS, the anti-credential-stuffing claims are overstated, refresh tokens can be read by XSS, and security findings page no one. F-03, F-05 and F-06 are still open. |
| Reliability | High | **High** | Isolation, idempotency and backups are mature. But the v1 erasure-ledger fix (F-07) does not work, so a restore can bring back erased users' data (W2-02). Also: account-compromise recovery restores into the compromised account, the outbox has no recovery path once events are past 24 h, RB-01 leaves restored tables outside IaC and monitoring, and RB-11's source is not backed up. |
| Performance Efficiency | Medium | **Medium** | Static content and the edge design are good. No SLOs or load test exist. The API edge-caching contract cannot be built on the CloudFront Pro plan, which has no custom cache policies, no `Accept-Language` key and only 10 behaviours. AI spend items are hot. The pre-token trigger is undersized for a fail-closed role. |
| Cost Optimization | Medium | **High** | Unit prices check out against the Price List, AI included. Quantities do not. AppConfig "configurations received" (about USD 25 vs 0.50) and alarm-metrics (about 270 vs about 45) push 1k students to **about USD 315 before the AI cap and about USD 353 at the cap** (design: 234 / 269). The free tier is shared across the Organization. After the fixes and the v2 additions, the total at the cap is **about USD 282**, but the dynamic cap allows only about USD 91 for AI, not 120 (cost-estimate.md v2). |
| Sustainability | Low | **Low** | Serverless, arm64, scale to zero, static content, the right region. Smaller gaps: data that can be rebuilt is backed up 2–3×, lifecycle rules exist only in working notes, the SPA polls every 60 s, and there is no memory-sizing process or proxy KPI. |
| Generative AI Lens (new) | — | **Medium** | Residency and prices were verified live. The economics are thin: the paid pool runs at about 76 % in an *average* month, and the cache hit rates look optimistic. There is no quality evaluation or prompt versioning, the human-review queue for AI grading has no owner, and the Bedrock quotas are not sized. |
| Serverless Applications Lens | Medium | **Medium** | v1 listed the lens areas from memory; v2 verified them against the live lens. The design has mismatched timeout budgets (Stripe, CMS publish, admin), incomplete error handling on the outbox stream, no queue-age alarms, and origin rate regulation is still in-function (F-03). |

---

## 3. Findings (High and Medium, merged and verified)

Findings that duplicated each other across reports were merged into one `W2-xx` item; the **Sources** column lists the original IDs. The **Verdict** column gives the challenger's rating for the merged item.

| ID | Severity | Pillar(s) | Finding | Sources | Verdict | Recommended resolution |
|---|---|---|---|---|---|---|
| W2-01 | **High** | SEC, PERF | **The `qm:uid` claim source cannot be built and is not tamper-proof.** Cognito sets immutable custom attributes only at user creation, so post-confirmation cannot write `custom:qmid`. IdP-mapped attributes must be mutable. App clients can write all custom attributes unless WriteAttributes is restricted. The fallback for a failed pre-token lookup is undefined. `sub` still keys the pseudonym table, analytics and the ledger. | SEC-01, SEC-02, PERF-04, REL-01(c), F-01 | CONFIRMED | Amend ADR-0026. The pre-token trigger runs `GetItem IDMAP#sub`. If the item is missing, the trigger creates the mapping with an idempotent conditional write; on a read or write error it throws (no token). `custom:qmid` becomes mutable, excluded from every client's WriteAttributes, and written only with `AdminUpdateUserAttributes`. It is a copy, never an authorization source. Trigger at 512 MB with a 1 s budget and 1 retry, and no tight reserved cap. Re-key the pseudonym table and the ledger on `qmathUserId`. Add a CI check that `sub` appears only in `IDMAP#`. **Verify in dev:** whether post-confirmation fires on a federated first sign-in. |
| W2-02 | **High** | REL, SEC | **The erasure-ledger fix (v1 F-07) does not work.** Only the BFF may write to the audit bucket, but self-erasure never passes through the BFF. `user.erasure.finalized` carries no `userId`, has no consumer and is not in the outbox. The ledger is keyed on `sub`. S3 restores and RB-11 are not covered. Tombstones are lost before the archive replay runs. | REL-01, SEC-02 | CONFIRMED (raised to High) | `profile-gdpr-orchestrator` writes `erasure-ledger/{qmathUserId}` to the audit bucket **before** `AdminDeleteUser`, fail-closed. A dedicated bucket-policy statement allows only that, with about 100 d retention per object (the DPO signs off). New ADR amending ADR-0018. `privacy-ledger-replay` deletes from tables, S3 prefixes and Cognito and rewrites tombstones before any archive replay. Extend the step-order CI test to RB-11 and S3 restores. |
| W2-03 | **High** | COST | **The 1k-student budget is exceeded as designed, and the AI cap is not derived from actual non-AI cost.** AppConfig receipts cost about USD 25 (estimate 0.50). Alarm-metrics run about 270, about USD 26 in prod plus 22 in dev (estimate 4.50). Custom metrics are about 60 series. The free tier and credits are shared by the Organization. Result: about USD 315 before the cap and 353 at it. A fixed USD 120 cap fits only after fixes. | COST-01, COST-02, COST-03, COST-07, F-10 | PLAUSIBLE (mechanisms verified; quantities estimated) | Alarm per **module**, not per function. Target ≤ 60 alarm-metrics in prod and ≤ 10 in dev. AppConfig only where flags are needed (see W2-11). Lean dev (W2-28). New rule: **cap = min(40 + 0.55 × paid, 300 − 15 − 1.1 × trailing-30-day non-AI actual)**, published monthly to `ai-limits`. Measure `EUN1-AppConfig-Deployments` in dev for a week. Replace `cost-estimate.md` with the verified table. Delete the free-tier and credit claims. |
| W2-04 | Medium | SEC, REL, Serverless | **Requests can bypass the WAF at the origin (v1 F-03, still open).** Origin mTLS is **not available on the Pro plan**; it needs Business, Premium or pay-as-you-go. | SEC/PERF/SLS F-03, SLS-04 | CONFIRMED | Now: route-level throttles on every `public` route, plus a cached Lambda REQUEST authorizer on `x-qmath-origin`. A missing header gets a 401 without invoking the authorizer; this is verified. Origin mTLS on the **admin** distribution (pay-as-you-go) now. On the student distribution, when it moves off Pro. Point the Route 53 health check at a target that cannot be flooded. Fix the `public` row in contracts/api.md. Amend ADR-0003. |
| W2-05 | Medium | REL, PERF | **Exam submit grades symbolic answers through a synchronous Lambda-to-Lambda call (v1 F-09, still open).** The timeouts are equal, cold starts are accepted, and throttles turn into `UNDETERMINED`, which sends items to manual review. | REL-02, F-09 ×3 | CONFIRMED | Exam submit and auto-submit: symbolic items go to `exams-symbolic-q` (batch 1–2, MaxConcurrency 20, DLQ), and the response is `PARTIAL`. Single exercises: grader 4 s < client 5 s (1 attempt) < router 10 s < integration 12 s. A timeout returns `GRADING_DEFERRED`. Enable SnapStart only if the measured INIT exceeds 1.5 s. New ADR superseding ADR-0017's grading part. |
| W2-06 | Medium | REL, Serverless, OPS | **Timeout budgets do not fit together.** Stripe calls (5 s × 3) run inside a 10 s function. The CMS publisher (120 s) is called synchronously from a 20 s port. The admin BFF runs 25 s behind a 12 s integration timeout (v1 F-20). `tutor-stream` (150 s) outlives its 120 s integration. | SLS-01, REL-09, F-20 | CONFIRMED | Add a CDK Aspect rule: integration > function ≥ Σ(downstream × attempts) + margin. Admin API 30 s, BFF 28 s, ports ≤ 18 s; long operations return 202 with an outcome record and a sweeper. Stripe 3 s × 2. Publisher asynchronous through `content-publish-q`, returning 202 with a job ID. `tutor-stream` 125 s. |
| W2-07 | Medium | REL, Serverless | **The outbox relay can lose critical events.** Retries and record age are unbounded. An SQS on-failure destination gets metadata only. `PutEvents` partial failures are not checked. There is no `publishedAt` field and no sweeper. | REL-04, SLS-02 | CONFIRMED | `MaximumRetryAttempts` 5–10, bisect on error, on-failure destination **S3**. Throw on `FailedEntryCount > 0`. Set `publishedAt` on each item. Run an hourly sweeper for unpublished items older than 15 min. Alarm when `IteratorAge` exceeds 15 min. Put this in `QmathEventProducer`. Amend ADR-0010. |
| W2-08 | Medium | OPS, SEC | **Paging and detection gaps.** The composite alarm mixes Regions, which CloudWatch does not allow. There is no acknowledgement, re-page or severity scheme. Security findings (GuardDuty High, root or break-glass sign-in, CloudTrail tampering) page no one. CSPM is absent from the security account. AI at 100 % pages at night. Profile and billing have no health probe (v1 F-13). | OPS-01, OPS-04, SEC-06, F-13 | CONFIRMED | One paging alarm per Region (eu-north-1 composite; us-east-1 health-check topic). SEV1–3 definitions, a weekly rotation and a re-page Lambda after 15 min. EventBridge rule in the security account sends GuardDuty ≥ 7, attack sequences, Security Hub CRITICAL, root/break-glass sign-in and StopLogging to `alarms-critical`. CSPM in the security account. AI at 100 % goes to Slack only. Extra Route 53 checks for profile and billing. Choose an AWS Support tier. Exit the SMS sandbox. |
| W2-09 | Medium | OPS | **Runbooks and launch readiness are not under control.** The runbook catalogue exists only in working notes. ADR-0027 calls RB-06 the AI-cap runbook; it is actually the alias rollback (the AI cap is RB-08). RB-11 is not listed. There are no playbooks, no ORR or launch gate, and no post-incident process. | OPS-03, OPS-08, OPS-09, REL F-04 note | CONFIRMED | Add a README runbook and playbook catalogue (trigger, destructive, break-glass, owner, last tested). Correct ADR-0027 to RB-08. Write PB-01..06 for the critical alarms. A CDK Aspect requires an `RB-`/`PB-` link in each critical alarm's description. `docs/runbooks/orr.md` becomes the launch gate. Add a blameless post-incident template. |
| W2-10 | Medium | OPS, PERF, REL | **No SLOs, SLI or load test (v1 F-15, raised).** Alarm and rollback thresholds are arbitrary, cold starts are invisible, and no test covers the exam-deadline peak. | OPS-05, PERF-01, REL-08 | CONFIRMED | Add an SLO table to README §13. Targets: API p95 ≤ 800 ms warm and ≤ 2 s cold; exercise check ≤ 1.5 s; exam submit ≤ 2 s; tutor TTFT p95 ≤ 6 s; availability 99.5 %. Burn-rate alarms. Monthly availability SLI. Chart cold starts from `InitDuration` with Logs Insights (no new metric). A k6 spike test at 10× peak is an ORR gate. Business-KPI alarm: zero exam submissions for 2 h during the day. |
| W2-11 | Medium | OPS, COST | **The maintenance-mode lever can be rolled back by the incident, and AppConfig's scope drives cost.** | OPS-02, COST-01 (scope), challenger g1 | PLAUSIBLE | The server-side maintenance flag moves to an SSM standard parameter (no rollback, no receipt cost). `client.json` stays for the UI. `feature-flags` stays in AppConfig with a deploy-specific monitor. `ai-limits` is loaded only by the tutor, from an unmonitored environment. Drill "maintenance on while the alarm is in ALARM". |
| W2-12 | Medium | OPS, PERF | **No client telemetry, and SPA releases go to 100 % of users at once.** | OPS-06, PERF-07 | CONFIRMED | A client beacon for errors and Web Vitals through the analytics ingest (no PII). Keep `release` in logs, not as a metric dimension. Watch errors for 15 min after each deploy and automatically re-sync the previous release on breach. |
| W2-13 | Medium | OPS, PERF, SUS | **No maintenance plan, and the chosen runtime forces an upgrade soon after launch (v1 F-14, raised).** Node.js 22 is deprecated 2027-05-30 and updates are blocked from 2027-08-31. No memory sizing process exists. | OPS-07, PERF-06, SUS-05, F-14 | CONFIRMED | Standardise on `nodejs24.x` now, enforced by cfn-guard. Add README §14.7 "Maintenance plan": Renovate window, runtime upgrade ≥ 6 months before deprecation, quarterly model and Power-Tuning review, secret rotation, drills, yearly ORR, and an `aws.health` rule to `alarms-warning`. Trace it from NFR-10. |
| W2-14 | Medium | SEC | **The RCP as worded in ADR-0002 blocks federated STS** (GitHub OIDC and Identity Center SAML). | SEC-03 | CONFIRMED | Add an STS statement for `AssumeRoleWithWebIdentity`/`AssumeRoleWithSAML` scoped by `aws:FederatedProvider`. Cover both paths in the policy-simulator CI. Amend ADR-0002. |
| W2-15 | Medium | SEC | **Student-pool defences against credential stuffing are overstated.** The compromised-credentials check is a Plus feature, and the student pool is on Essentials. | SEC-04 | CONFIRMED | **Decision needed (§7).** Either the Cognito WAF association (about USD 8.50) with login rate and IP-reputation rules, or Plus for students (about USD 0.02/MAU). Remove the claim from README §5.1 and alarm on the sign-in failure ratio. |
| W2-16 | Medium | SEC | **The browser refresh token (30 d) can be read by XSS.** It sits in a JS-set cookie, which cannot be HttpOnly. | SEC-05 | CONFIRMED | **Decision needed (§7).** Either a same-origin token handler that keeps the refresh token in a `__Host-` HttpOnly cookie, or a risk acceptance with a refresh lifetime of 7 days or less. |
| W2-17 | Medium | REL | **Account-compromise recovery restores into the compromised account.** There is no recovery account, no MPA and no platform rebuild runbook. DynamoDB advanced backup features are not enabled. | REL-03 | CONFIRMED | **Decision needed (§7).** Either an empty `qmath-recovery` account with the LAG vault shared to it and an MPA team, or an explicit risk acceptance. Either way: enable DynamoDB advanced features, add RB-12 "platform rebuild in a clean account", and run one LAG restore drill a year. |
| W2-18 | Medium | REL | **RB-01 leaves the restored table outside IaC and monitoring.** Alarms, the stream ARN, deletion protection and `cdk import` are not handled. | REL-05 | PLAUSIBLE | RB-01 applies the `QmathModuleData` settings, repoints `/table-name` and `/stream-arn`, redeploys Svc and Observability, then runs `cdk import`. State that reconciliation beyond the 30 d archive relies on Stripe reconcile and nightly rebuilds. |
| W2-19 | Medium | REL, SEC | **RB-11 (Cognito loss) has an unbacked source, an unstated 24 h identity RPO, and re-imports erased users.** The data inventory is incomplete (v1 F-17). | REL-06, SEC F-17, G17 | CONFIRMED | Build the import from the profile table (which is backed up), filtered by the erasure ledger. Match verified email to `qmid` for native sign-ups as well. State identity RPO = 24 h in §12.1. Add the `backups`, `web-releases`, `edge-logs`, `athena-results` and `canary` buckets to the inventory, the key map and the retention schedule. |
| W2-20 | Medium | PERF | **The edge-caching contract cannot be built on CloudFront Pro.** Pro allows only managed policies, none of which keys on `Accept-Language`, and 10 behaviours. | PERF-02, COST-10 | CONFIRMED | Publish the catalogue, course outlines and plans as static `{locale}` JSON (extending ADR-0012). The two API routes become `CachingDisabled`. Add the `/content/v1/premium/*` behaviour (8/10 used). Gzip API responses over 1 KB in `shared-lambda`. No regex WAF rules on Pro (cfn-guard). |
| W2-21 | Medium | PERF, AI, COST | **Hot AI spend items, and a `TransactionConflict` is reported as 429 (v1 F-16, raised).** The diagram says 8 shards; the README and ADR say 1 item. | PERF-03, AI-08, F-16 ×3 | CONFIRMED | Remove the redundant `G#…#TOTAL` item from the transaction; global equals the sum of the pools, enforced in the AppConfig schema. Parse `CancellationReasons`: on a conflict, retry with jitter up to 3 times, then return 503 `TUTOR_BUSY`. Emit a conflict metric. Shard pools ×4 only when conflicts exceed 0.5 % or at about 3k students. Align the diagram. |
| W2-22 | Medium | AI, COST | **The paid AI pool runs at about 76 % in an average month.** Behaviour when a pool is exhausted is undefined, and 15 heavy users can use up the pool. | AI-01 | PLAUSIBLE | A degradation ladder per pool (85 % → Haiku; 100 % → Haiku-R1, not 429). A per-user monthly spend soft cap (USD 1.50 for paid users). Launch the paid deep quota at 50 a month, not 150. Add an exam-month (2×) scenario to the cost estimate. |
| W2-23 | Medium | AI, COST | **Prompt-cache hit rates are optimistic.** The cache lives per server, and traffic spreads across 6 EU Regions. Caching loses money below a 22 % hit rate (5-min cache) or 53 % (1-h cache). | AI-02 | PLAUSIBLE | An AppConfig toggle per cache point, switched off automatically when the 7-day hit rate is below 25 %. Use the 5-min TTL until the measured 1-h hit rate exceeds 60 %. Cost the 1k scenario at a 10–20 % hit rate. |
| W2-24 | Medium | AI, REL | **Bedrock and other quotas have no numbers.** The burndown rate is unknown. The Nova fallback costs about 5× per answer. There is no AI-grading latency target. Scheduler and other quotas are partly wrong. | AI-03, REL-10 | CONFIRMED | Add a quota register to README §8 with an alarm at 70 %. Size TPM and RPM from peak per route, including burndown; confirm the 5.5 burndown rates. Price the fallback in the reservation. AI-grading P95 under 2 h at deadlines. ESM concurrency as an AppConfig knob. Correct Scheduler to 10M schedules and 250 TPS. |
| W2-25 | Medium | AI, SEC | **No AI quality evaluation, no prompt versioning, and output is not screened (v1 F-11).** A model migration is likely within a year (EOL no sooner than 2027-09/10). | AI-04, F-11 ×2 | CONFIRMED | New ADR "AI evaluation and prompt versioning". A golden set of 300–500 prompts per course (en/sv) as a CI gate. A weekly 1 % sample scored by an LLM judge and checked with `ApplyGuardrail` OUTPUT. `promptVersion` on records and events. `GuardrailBypass` limited to 24 h. A prompt-injection test set for the grader. |
| W2-26 | Medium | AI, SEC | **The human-review side of AI grading has no owner, capacity or SLA.** The calibration gate is undecided, and en/sv fairness is not covered. | AI-05 | CONFIRMED | New ADR "AI grading calibration and human review". Grades are provisional until each course and locale reaches ≥ 200 labelled items with 90 % within ±10 %. A named reviewer role with a 5-working-day SLA and a queue-age alarm. A guardrail intervention sends the item to `NEEDS_REVIEW`, never 0 points. Define or drop "self-review". |
| W2-27 | Medium | SEC | **No DPIA, no breach response and no forensic logging (v1 F-05 and F-06, still open).** | SEC F-05, F-06, AI F-06, SEC-09 | CONFIRMED | New ADR "Security incident and personal-data breach response". Roles. RB-12/13/14 (breach with IMY notification within 72 h, secret exposure, GuardDuty triage). CloudTrail data events on PII tables and buckets using `userIdentity.arn NotStartsWith` the module role ARNs. A yearly tabletop exercise. DPIA plus DPO sign-off on §17 Q8–Q15 as a launch gate, covering minors, profiling, AI grading and cross-region inference. A STRIDE pass and one external penetration test before launch. |
| W2-28 | Medium | COST, SUS | **Dev costs about USD 60, not 32.70.** The proposed savings (no GuardDuty, AWS-owned keys) conflict with the SCP and with cfn-guard. The README contradicts itself on PITR in dev (v1 F-04 and F-19). | COST-06, SUS-04, COST-05, F-19, F-04 | PLAUSIBLE | Keep GuardDuty. Keep the CMKs unless ADR-0021 adds an explicit dev exception (**decision, §7**). Dev quiet hours: ESMs off from 19:00 to 07:00 and at weekends, with queue retention ≥ 4 d. Dev alarms limited to DLQs and the composite. Fix README §15, §12.3 and ADR-0020 to match ADR-0027 (PITR in dev; quarterly drill on a prod side table). |

## 4. Findings (Low)

| ID | Pillar | Finding (source) | Resolution |
|---|---|---|---|
| W2-29 | REL, Serverless | Backups, cron jobs and queue backlogs fail silently: no alarm on queue age or IteratorAge, the concurrency Aspect rule is unclear, and cron Lambdas have no failure destinations (REL-07, SLS-03) | Add Backup/Copy job FAILED alarms, cron on-failure destinations, freshness metrics, queue-age alarms per queue, and a restated Aspect rule |
| W2-30 | REL | The idempotency window (7 d) is shorter than the replay window (30 d) (REL-11) | Skip side effects when `replay-name` is set |
| W2-31 | SEC | Admin identity lifecycle and access review are undefined (SEC-07) | Admin-pool changes only by `QmathAdministrator`, with alarms; quarterly access review |
| W2-32 | SEC | The iCal bearer token lands in edge and WAF logs (SEC-08) | Drop the URI from logs for that behaviour, or shorten retention and add it to the data inventory |
| W2-33 | SEC | Admin IP allowlist decision (v1 F-12) | If there is no fixed IP: passkey-only, Plus adaptive auth, geo rule, plus admin origin mTLS (W2-04) |
| W2-34 | AI | The router runs before the guardrail and the reservation, and multi-turn jailbreaks are not screened (AI-06) | Reorder to guardrail → reserve → route; screen the concatenated turns |
| W2-35 | AI | The personnummer and phone regexes corrupt maths answers (AI-07) | Luhn-checked validator; skip `$…$` spans; DETECT-only mode for grading |
| W2-36 | AI, SEC | The Bedrock SCP is a deny-list, and `finishReason: guardrail` is unused (AI-09) | Change the SCP to an allow-list of `eu.*`; fix the contract |
| W2-37 | PERF | The tutor's time to first token is spent on serial steps (PERF-05) | Run steps in parallel, cache lesson packs in memory, add trace sub-segments |
| W2-38 | OPS | The canary gate is weak and rollback is unrehearsed (OPS-10) | Add an `AfterAllowTraffic` smoke test, a quarterly rollback rehearsal and an exam-week freeze |
| W2-39 | COST | Backup full vs incremental is not stated; LAG rates differ (COST-04) | State "advanced features + incremental" in ADR-0020 |
| W2-40 | COST | KMS cost grows with rotation (+USD 12 a year, twice) (COST-05) | Show the year-2 and year-3 lines |
| W2-41 | COST | The 10k lines for GuardDuty Lambda and edge data transfer are low (COST-08) | Read the GuardDuty trial projection; reconcile the data-transfer figure |
| W2-42 | COST | No unit-cost KPI, and shared costs are not allocated (COST-09) | `CostPerActiveStudent` and `CostPerPaidSubscriber`; activate tags; a "platform-shared" cost category |
| W2-43 | SUS, COST | Data that can be rebuilt or is short-lived is backed up 2–3× (SUS-01) | Backup tiers A/B/rebuildable in ADR-0020; the **tutor table stays Tier A** because it holds the spend counters |
| W2-44 | SUS | Bucket lifecycle rules exist only in working notes (SUS-02) | A lifecycle table in README §4.4; cfn-guard rule "every bucket has a lifecycle rule" |
| W2-45 | SUS | The SPA polls unread-count every 60 s (SUS-03) | Fetch on navigation and visibility change plus every 5 min; back off on result polling |
| W2-46 | SUS | No sustainability proxy KPIs (SUS-06) | 3 proxy metrics on the cost dashboard; Customer Carbon Footprint Tool |
| W2-47 | Serverless | No Lambda code signing (SLS-05) | Signer profile plus `CodeSigningConfig` (Enforce in prod) |

## 5. Conflicts between agents (as settled by the challenger)

| Topic | Positions | Resolution |
|---|---|---|
| Origin mTLS on Pro | Sustainability/Serverless: no. Security: the docs conflict. Performance: needs Business. | The feature table lists it for Business/Premium only, and the step text also names pay-as-you-go. **Not on Pro.** Admin (pay-as-you-go) now; student when it leaves Pro. |
| Where `qm:uid` comes from | PERF-04: immutable `custom:qmid`. SEC-01: `IDMAP` lookup, fail-closed. | **SEC-01.** Immutable attributes can be set only at creation, and `custom:qmid` is user-settable through SignUp. Create `IDMAP` lazily in the pre-token trigger so federated users are not locked out. |
| Hot spend item | Shard (PERF, AI) vs drop the global item (COST) | **Drop the global item** (global = sum of the pools) and handle conflicts now; shard later when the trigger fires. |
| Origin protection mechanism | Authorizer vs mTLS | Both, in sequence. **Route throttles are the actual flood bound**, since random header values still invoke the authorizer. |
| Lean dev | COST: no GuardDuty, AWS-owned keys. SUS: the SCP and cfn-guard forbid this. | **SUS.** Keep GuardDuty; AWS-owned keys only with an explicit ADR-0021 exception. |
| Erasure ledger store | REL-01 (store and writer) and SEC-02 (keying) | Consistent. The orchestrator writes directly to the audit bucket (the event route is not in the outbox). |
| Other | Merge AppConfig profiles vs keep maintenance unmonitored; 5-min canary vs cost; cold-start metric vs cardinality; F-09 batch size; F-20 timeout | Maintenance flag in SSM; 5-min canary only during exam windows, plus Route 53 checks; `InitDuration` through Logs Insights; batch 1–2 with MaxConcurrency 20; admin 30 s / BFF 28 s. |

## 6. v1 findings re-check

| v1 | v1 disposition | v2 status | Now tracked as |
|---|---|---|---|
| F-01 | Fixed | **Fix incomplete:** the claim source and the `sub` keying in the privacy stores | W2-01 |
| F-02 | Fixed | Confirmed fixed, with residuals | W2-08, W2-09 |
| F-03 | Open | Still open; mTLS not on Pro | W2-04 |
| F-04 | Fixed | **Fix incomplete:** README §12.3, §15 and ADR-0020 still contradict ADR-0027; the LAG path is never drilled | W2-28, W2-17 |
| F-05 | Open | Still open | W2-27 |
| F-06 | Open | Still open | W2-27, W2-26 |
| F-07 | Fixed | **Fix does not work** | W2-02 |
| F-08 | Fixed | Confirmed fixed | — |
| F-09 | Open | Still open | W2-05 |
| F-10 | Open | Still open and worse; prices verified, quantities wrong | W2-03 |
| F-11 | Low | Still open | W2-25 |
| F-12 | Low | Still open | W2-33 |
| F-13 | Partly fixed | Still open | W2-08 |
| F-14 | Low | Still open; raised to Medium | W2-13 |
| F-15 | Low | Still open; raised to Medium | W2-10 |
| F-16 | Low | Still open, worse than stated; raised to Medium | W2-21 |
| F-17 | Low | Still open | W2-19 |
| F-18 | Fixed | Confirmed fixed (minor label drift) | W2-21 (diagram shard label) |
| F-19 | Low | Still open; dev understated | W2-28 |
| F-20 | Low | Still open | W2-06 |

## 7. Eisenhower prioritisation

| Quadrant | Items | Goal |
|---|---|---|
| **Do first** (before any module is coded) | W2-01, W2-02, W2-03, W2-04, W2-05, W2-06, W2-07, W2-14, W2-20, W2-21 | ADR amendments and the new ADRs merged, contracts updated, and the cost estimate re-based on verified prices before the first build sprint |
| **Plan** (before launch; most are ORR gate items) | W2-08, W2-09, W2-10, W2-11, W2-12, W2-13, W2-15, W2-16, W2-17, W2-18, W2-19, W2-22 to W2-28 | Each closed or decided, with an ORR line item |
| **Delegate** (low effort) | W2-29 to W2-32, W2-36, W2-38 to W2-40, W2-44, W2-45, W2-47 | Assign to module owners for design v1.2 |
| **Defer** (revisit at a trigger) | W2-33 (admin IP decision), W2-34, W2-35, W2-37, W2-41 (10k), W2-42, W2-43, W2-46 | Revisit at beta or about 3k students, or when cost pressure appears |

**Decisions for the PO and lead** (they block resolutions above):
1. W2-15: Cognito WAF association or the Plus plan for the student pool.
2. W2-16: same-origin token handler or a risk acceptance with a 7-day refresh token.
3. W2-17: `qmath-recovery` account with MPA, or a risk acceptance.
4. W2-28: AWS-owned keys in dev (ADR-0021 exception) or keep the CMKs.

## 8. Strengths (confirmed by several reviewers)

- **Failure isolation and graceful degradation.** Lessons are static content-hashed bundles that render with every API down. Each module has its own API, concurrency, queue and DLQ. AI work is parked in `PENDING_AI`. The `client.json` kill switches degrade the UI.
- **EU residency, verified live.** All `eu.` profiles are ACTIVE with EU-only destinations, and the region SCP, Bedrock-profile deny and IAM boundaries form layers.
- **AI cost control before the call.** Reserve-then-settle accounting, `maxTokens` on every route, and a Budgets backstop that covers Marketplace models. Token prices match the Price List exactly.
- **Event integrity.** Outbox, idempotent consumers, version guards and tombstones. The gaps in W2-07 are at the edges, not the core.
- **Admin plane.** A separate Plus pool, phishing-resistant MFA, step-up auth, the two-person rule, and a fail-closed Object Lock audit in another account.
- **Delivery.** CDK with cdk-nag and cfn-guard, OIDC with no long-lived keys, Data/Svc split, canary with rollback, and runbooks as SSM Automation.
- **Sustainability by design.** Serverless with scale to zero, arm64, rendering once at publish time, Parquet/Iceberg with partition projection, and retention enforced by code.
- **Honest disclosure.** The 10k overrun, open questions and unverified items are stated openly. That made this review faster.

## 9. Disposition (v2)

Accepted on 2026-12-02. Scope: **all High and Medium findings**. The PO and lead decided the four open questions in §7:
- W2-15/16: Cognito WAF plus a same-origin token handler.
- W2-17: a recovery account with MPA.
- W2-28: keep CMKs in dev.

| ID | Disposition | Where |
|---|---|---|
| W2-01 | **Fixed (design).** `qm:uid` comes only from `IDMAP`, fail-closed; `custom:qmid` is mutable and non-authoritative; privacy stores are keyed on `qmathUserId`. Verify the federated first-sign-in trigger source in dev | ADR-0028 |
| W2-02 | **Fixed (design).** The orchestrator writes the ledger to the audit bucket before deletion; the replay covers tables, S3 and Cognito. DPO to confirm ledger retention | ADR-0029 |
| W2-03 | **Fixed (design).** Module-level alarms, scoped AppConfig, dynamic AI cap, cost estimate re-based. Measure AppConfig receipts in dev | ADR-0030; cost-estimate.md v2 |
| W2-04 | **Decided.** Route throttles plus origin authorizer now; admin origin mTLS now; student mTLS when the distribution leaves Pro (risk accepted until then) | ADR-0031 |
| W2-05, W2-06 | **Fixed (design).** Async symbolic grading on exam submit; timeout-budget Aspect; async admin long operations and CMS publish | ADR-0032 |
| W2-07 | **Fixed (design).** | ADR-0033 |
| W2-08, W2-09, W2-10, W2-12, W2-13 | **Fixed (design); ORR items.** | ADR-0040 |
| W2-11 | **Fixed (design).** | ADR-0030 |
| W2-14 | **Fixed (design).** RCP federation exemptions plus simulator tests | ADR-0038 |
| W2-15, W2-16 | **Fixed (design, PO decision).** Cognito WAF plus token handler | ADR-0038 |
| W2-17, W2-18, W2-19 | **Fixed (design, PO decision).** `qmath-recovery` account with MPA; RB-15; RB-01 and RB-11 hardening; backup tiers; complete data inventory | ADR-0039 |
| W2-20 | **Fixed (design).** | ADR-0034 |
| W2-21 to W2-24 | **Fixed (design).** Confirm the Bedrock 5.5 burndown rates before filing quota increases | ADR-0035 |
| W2-25, W2-26 | **Fixed (design).** PO to staff the reviewer role before launch | ADR-0036 |
| W2-27 | **Decided; launch gate.** DPIA, DPO sign-off and penetration test before launch | ADR-0037 |
| W2-28 | **Fixed (design, PO decision).** Keep CMKs and GuardDuty in dev; quiet hours; minimal alarms | ADR-0030 |
| W2-29 to W2-47 (Low) | Folded into ADR-0033, 0035, 0037, 0039 and 0040 where they share a fix. **W2-33** (admin IP allowlist) stays open pending README §17 Q4. **W2-41** (10k lines) and **W2-42** (unit-cost KPIs) are backlog | — |
