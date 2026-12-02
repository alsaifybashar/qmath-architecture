# Challenger verdicts: WA review v2

Each finding was checked against the cited lines in README.md, the ADRs, contracts/*.md and cost-estimate.md, and the AWS facts were checked in AWS docs. Two MCP servers, awspricing and awsiac, did not connect, so no prices were re-queried.

## Verdicts (High/Medium)

| Finding | Verdict | Severity (orig → proposed) | Evidence / reasoning |
|---|---|---|---|
| OPS-01 | CONFIRMED | Medium → Medium | README §13 l.840–841 puts the health-check alarm in us-east-1 and names it as a child of the composite. AWS docs: "All the underlying alarms in your composite alarm must be in the same account and the same Region" (alarm-combining.html). The label says "Moderate × High", which the rubric maps to High. Medium is still right because the error surfaces at deploy. Relabel it Moderate × Medium. |
| OPS-02 | PLAUSIBLE | Medium → Medium | README §4.5 l.205: `maintenance` is "AllAtOnce, with the alarm rollback monitor". AppConfig monitors are set per environment, and an alarm during deploy or bake rolls the deploy back (AppConfig blog). Not verified: whether an alarm that is already in ALARM when the deploy starts also triggers rollback. The AllAtOnce strategy's 10-min bake makes rollback likely either way. |
| OPS-03 | CONFIRMED | Medium → Medium | ADR-0027 l.13 calls RB-06 "(AI cap)". README §14.4 l.907 defines RB-06 as the alias rollback. README l.862 lists RB-01..RB-10, but RB-11 exists. RB-08 is defined only in working/08, so the README citation for it is slightly wrong. |
| OPS-04 | CONFIRMED | Medium → Medium | ADR-0027 l.11–12 sends SMS to both phones and defines no acknowledgement or escalation. Not verified: the Incident Manager closure. |
| OPS-05 | CONFIRMED | Medium → Medium | README §13 has metrics but no targets. Merge with PERF-01. |
| OPS-06 | CONFIRMED | Medium → Medium | README §14.3 item 3 does a plain `s3 sync` with no client error signal. |
| OPS-07 | CONFIRMED | Medium → Medium | lambda-runtimes.html: nodejs22.x is deprecated May 30 2027, create is blocked Jul 29 2027 and update is blocked Aug 31 2027. nodejs24.x is supported to Apr 30 2028. The rubric gives Moderate × High = High, but Medium holds because the fix is one line before build. |
| OPS-08 | CONFIRMED | Medium → Medium | There is no launch gate in the README or ADRs. |
| SEC-01 | CONFIRMED | High → High | ADR-0026 l.10 writes the *immutable* `custom:qmid` from post-confirmation. Cognito docs: "you can only set a value for immutable custom attributes when you first create a user"; updating one gives "Attribute cannot be updated"; IdP-mapped attributes must be mutable. Default app client: "When you don't specify WriteAttributes … write access to all standard and custom attributes … remove the attribute from the WriteAttributes of every app client". Post-confirmation also fires on ConfirmForgotPassword. The real IDOR path is SignUp with a chosen `custom:qmid` combined with a trigger that trusts it, which is exactly what PERF-04 recommends. |
| SEC-02 | CONFIRMED | Medium → Medium | README l.190 has `U#{sub}`; ADR-0013 l.10 maps `sub`; events.md l.185 has `ERASED#{sub}`. Together these contradict ADR-0026 l.11. |
| SEC-03 | CONFIRMED | Medium → Medium | ADR-0002 l.12. STS endpoint-policy doc: AssumeRoleWithSAML and AssumeRoleWithWebIdentity callers "don't have an aws:PrincipalOrgID in the request context". The risk is reduced by the dev-OU testing in ADR-0002 l.13, but still real. |
| SEC-04 | CONFIRMED | Medium → Medium | README §5.1 l.221 claims a compromised-credentials check, but the pool is Essentials. Cognito docs: compromised-credentials detection is a Plus feature, and it is also not applied to SRP flows. |
| SEC-05 | CONFIRMED | Medium → Medium | README l.245 says the refresh token is in a "Secure SameSite=Strict cookie". A cookie set by JS cannot be HttpOnly. |
| SEC-06 | CONFIRMED | Medium → Medium | ADR-0021 l.13 runs CSPM and Config in prod and management only. The README §13 paging list has no security findings. |
| REL-01 | CONFIRMED | Medium → **High** | (a) ADR-0018 l.11 and README §11.2 let only the BFF role PutObject to the audit bucket, but events.md l.187 has the orchestrator writing the "admin audit record". (b) The admin Lambda list in README §5.11 has no events consumer, and events.md l.100 gives `user.erasure.finalized` no userId. (c) The ledger is keyed on `sub`. Also, `user.erasure.finalized` is not in the outbox list (ADR-0010 l.10), so even the event route is lossy. This is a v1 "Fixed" item that does not work, and the failure is erased minors' data coming back. That is Severe × Low = High. |
| REL-02 | CONFIRMED | Medium → Medium | ADR-0017 l.12 uses a sync invoke. README §4.2 l.160 sets a 12 s integration timeout, and §8 reserves 50 for the grader against 100 for exams-api. |
| REL-03 | CONFIRMED | Medium → Medium | README §12.3 l.808 says "share through RAM to prod", and ADR-0020 l.23 claims protection against account compromise. DynamoDB docs: cross-account copy needs AWS Backup advanced features. |
| REL-04 | CONFIRMED (slightly overstated) | Medium → Medium | events.md l.55 sends failures to SQS, and ADR-0010 sets no MaximumRetryAttempts. Lambda docs: the `payload` field is "Only available in S3". However, `OUTBOX#` items persist for 7 d (TTL, ADR-0010 l.11), so manual recovery is possible for 7 d. Events are not lost "for good". |
| REL-05 | PLAUSIBLE | Medium → Medium | The new stream ARN after a restore is a certain consequence, and RB-01 step 6 repoints only `/table-name`. Not verified: whether deletion protection and the max-throughput guard carry over. |
| REL-06 | CONFIRMED | Medium → Medium | The README §12.2 table omits the `backups` bucket, and §12.1 states no identity RPO. |
| PERF-01 | CONFIRMED | Medium → Medium | Duplicates OPS-05. |
| PERF-02 | CONFIRMED | Medium → Medium | The flat-rate plan table, read in full: "Custom caching rules" and "Custom origin request rules" are Business and Premium only, and Pro allows 10 behaviours. api.md §3 caches routes whose locale comes from Accept-Language (api.md l.38). README §3.1 has 7 behaviours, and the 3 missing ones bring it to 10. |
| PERF-03 | CONFIRMED | Medium → Medium | README §5.4 step 5 maps any cancellation to 429. DynamoDB docs: a concurrent TransactWriteItems on the same item is cancelled with TransactionConflict. At 1k students the likelihood is Low, so Moderate × Low gives Medium. |
| PERF-04 | PARTIAL | Medium → Medium | The sizing claim is CONFIRMED in the design: 128 MB with a 200 ms timeout (README l.239) against Cognito's 5 s limit. That cold starts exceed 200 ms is plausible but not measured. The recommendation to take `qm:uid` from `custom:qmid` is **REJECTED** (see conflict b). |
| COST-01 | PLAUSIBLE | High → **Medium** (until measured) | The pricing mechanism is confirmed: USD 0.0008 per configuration received (SSM pricing example), and every new extension session receives the full config. The amount rests on an estimated 10k–75k cold starts. The range of USD 5–60 runs from Low to High, so measure it in dev before rating it High. |
| COST-02 | PLAUSIBLE | High → **Medium** | Metric-math alarms are billed per referenced metric. But the count of about 270 comes from the per-function default alarms in working/07 l.22. The README §13 lists alarms by module, and working/07 l.110 itself says "about 35 alarm metrics". The design is inconsistent with itself; it does not definitely commit to 270. |
| COST-03 | PLAUSIBLE | High → Medium (High as the merged F-10 group) | It is true that the cap is a fixed number and not derived from non-AI actuals (ADR-0015 l.12). The overrun to about USD 353 depends on COST-01 and COST-02. The design's own figure is 269 at cap. |
| COST-04 | PLAUSIBLE | Medium → **Low** | The effect is material only at 10k students, which is already outside the USD 300 envelope. At 1k the difference is ≤ USD 3.5. |
| COST-06 | PLAUSIBLE; recommendation partly REJECTED | Medium → Medium | The PITR contradiction is real: README §15 l.927 vs §14.5 l.916. But turning off GuardDuty in dev and using AWS-owned keys conflict with the ADR-0021 l.12/16 and README §11.1 guardrails (see conflict e). |
| AI-01 | PLAUSIBLE | Medium → Medium | The arithmetic comes from working/05 usage figures. ADR-0015 l.13 defines the ladder on global spend only. |
| AI-02 | PLAUSIBLE | Medium → Medium | An AWS ML blog says cross-region inference "may lead to increased cache writes". The 22 % and 53 % break-even points follow from the verified multipliers. The hit rates are estimates. |
| AI-03 | CONFIRMED | Medium → Medium | README §8 l.636 requests increases with no numbers attached. |
| AI-04 | CONFIRMED | Medium → Medium | There is no evaluation or prompt-version mechanism in ADR-0014, ADR-0016 or README §5.4. |
| AI-05 | CONFIRMED | Medium → Medium | README l.341 says "needs self-review" without defining it, and §17 Q3 is still open. |
| SLS-01 | CONFIRMED (Stripe) / PLAUSIBLE (publisher) | Medium → Medium | README l.566 sets 5 s × 3 attempts against a 10 s function. The README does not say whether the publisher is invoked sync or async; that the call is sync rests on working/03 and the diagram generator. |
| SLS-02 | CONFIRMED | Medium → Medium | Duplicates REL-04. The ESM default of retrying until records expire is from memory. |
| SLS-04 | CONFIRMED | Medium → Medium | Duplicates F-03. api.md l.24 still says "WAF rate limits apply" on `public` routes. |

## Duplicate groups

| Group | Findings | Merged statement |
|---|---|---|
| G1 F-03 origin bypass | SEC F-03, PERF F-03, SLS-04, 07 F-03 | Public routes can be reached at `origin-api` without passing WAF. Add route throttles and a REQUEST authorizer on `x-qmath-origin` now. Turn on origin mTLS for admin now (PAYG) and for student when it leaves Pro. Fix the `public` row in api.md. |
| G2 F-09 sync symbolic grading | REL-02, REL/PERF/07 F-09, part of SLS-01 | Make exam submit and auto-submit grading async through `exams-symbolic-q`. Single exercises stay sync with grader < client < router < integration timeouts, and a timeout or throttle returns `GRADING_DEFERRED`, never `UNDETERMINED`. |
| G3 F-16 spend hot items | PERF-03, AI-08, COST F-16, AI F-16, PERF F-16 | One reservation transaction writes shared items, and `TransactionConflict` is reported as 429. Parse `CancellationReasons`, retry on conflict, remove the redundant global item, and shard pools only when conflicts appear (conflict c). |
| G4 timeout budgets / F-20 | OPS F-20, REL-09, REL F-20, SLS-01 | Add one timeout-budget rule enforced by a CDK Aspect: integration > function ≥ Σ(downstream × attempts). Admin API 30 s, BFF 28 s, ports ≤ 18 s. Long admin operations return 202. Stripe 3 s × 2 attempts. tutor-stream 125 s. |
| G5 sub vs qmathUserId | SEC-01, SEC-02, REL-01(c), PERF-04, SEC/REL F-01 | Take `qm:uid` from `IDMAP` and fail closed. `custom:qmid` becomes mutable, admin-written and non-authoritative. Re-key the pseudonym table and the ledger on qmathUserId. Add a CI check that `sub` appears only in profile `IDMAP#` items. |
| G6 erasure ledger / F-07 | REL-01, SEC-02 | See conflict f. |
| G7 SLOs / load test / F-15 | OPS-05, PERF-01, REL-08, OPS-08 (gate) | Add an SLO table for 4 journeys with burn-rate alarms, an availability SLI, and an exam-deadline load test as a launch gate. |
| G8 client telemetry | OPS-06 (Medium), PERF-07 (Low) | Send one client beacon for errors and Web Vitals through the analytics ingest, with automated SPA rollback on error spikes. Overall severity Medium. |
| G9 outbox relay | REL-04, SLS-02 | Bound retries, send failures to an **S3** on-failure destination, check `FailedEntryCount`, add `publishedAt` plus a sweeper, and alarm on IteratorAge. |
| G10 sizing / maintenance | PERF-06, SUS-05, OPS-07 | Run Power Tuning before launch and quarterly. Move to nodejs24.x. Own a maintenance calendar. |
| G11 dev account / F-19 / F-04 drift | COST-06, SUS-04, COST-05 (dev keys), OPS/REL F-04 | Fix the dev PITR contradiction. Add dev quiet hours for ESMs and a lean alarm set. Keep GuardDuty. AWS-owned keys only with an explicit guard exception. |
| G12 silent backlog and jobs | SLS-03, REL-07 | Alarm on queue age and IteratorAge. Give cron Lambdas on-failure destinations. Alarm on Backup job failures and on Cognito-export freshness. |
| G13 runbook catalogue | OPS-03, REL F-04 note, F-01 RB-11 note | Add one runbook and playbook catalogue. Fix ADR-0027's RB-06 to RB-08. Add RB-11. |
| G14 paging and detection | OPS-01, OPS-04, SEC-06, F-13 | Use two paging paths, one per Region, with acknowledgement and re-page. Page on security High/Critical findings, not on AI at 100 %. Probe profile and billing health. |
| G15 AI quality / F-11 | AI-04, SEC F-11, AI F-11 | Golden-set CI gate, 1 % sampled output guardrail plus an LLM judge, `promptVersion` on records, and a 24 h cap on `GuardrailBypass`. |
| G16 quotas | REL-10, AI-03 | A quota register with 70 % alarms. Bedrock TPM/RPM sized with burndown. |
| G17 backup scope | SUS-01, COST-04, REL-06, F-17 | Classify stores into tiers. Add the `backups` bucket to Backup and LAG, or rebuild it from the profile table. Note that the tutor table holds spend counters. |

## Conflict adjudications

### a. Origin mTLS on Pro
**07 and 04 are right; 02's "docs conflict" exists but is resolved by the authoritative feature table.** The flat-rate feature table (read in full) lists "Mutual TLS (origin)" under Business and Premium only. The new-distribution steps say "Business or Premium or Pay As You Go". Only the existing-distribution step says "Pro or Premium or PAYG", which reads as a typo. 04 is incomplete: PAYG also supports origin mTLS, not just Business.

**Resolution:**
- Admin distribution (PAYG): turn on origin mTLS now, as 02 proposes.
- Student distribution: no mTLS on Pro. Enable it when ADR-0004's switch to PAYG triggers. Record a risk acceptance in ADR-0003.

### b. Where `qm:uid` comes from
**SEC-01 is right.** Cognito docs say immutable custom attributes can only be set "when you first create a user". Writing one later gives "Attribute cannot be updated". Mapped attributes must be mutable. Post-confirmation runs after the user is created, so it cannot write the attribute. PERF-04's "immutable `custom:qmid` in the event" therefore cannot be built. The only party able to set it is the user, through SignUp, so a trigger that trusts it hands out an IDOR.

Neither report addressed one thing. The post-confirmation doc lists ConfirmSignUp, AdminConfirmSignUp and ConfirmForgotPassword as invocation sources, and does not mention federated first sign-in. If post-confirmation does not fire for Google, Apple or Microsoft users, SEC-01's "throw if IDMAP is missing" would lock every federated user out.

**Resolution:**
- In the pre-token trigger, `GetItem IDMAP#sub`. If the item is missing, do an idempotent conditional create of the IDMAP item and the ID. Throw only on read or write errors.
- `custom:qmid` becomes mutable, excluded from every client's WriteAttributes, and written only with `AdminUpdateUserAttributes`.
- Keep PERF-04's sizing fix: 512 MB and a 1 s budget with 1 retry. With fail-closed it now decides whether sign-in works at all.
- Do **not** reserve only 10 concurrency for the triggers (SLS-03), because that would throttle sign-ins.

### c. F-16 fix
**05's approach is correct and simpler. Combine it with 06's trigger.** ADR-0015 l.12 sets the global USD 120 as exactly free 40 plus paid 80, so the `G#` item is redundant as a cap check. The ladder can read Σ pools from the pre-flight `BatchGetItem`.

Conditions:
- The AppConfig schema must enforce global cap = Σ pool caps, including when the growth rule re-splits the pools.
- Any spend that is reserved against global only must be assigned to a pool. AI-06 notes that router and guardrail spend is not reserved today.

**Resolution:**
- Now: remove `G#` from the transaction, handle `TransactionConflict` with retry and a 503 (never 429), and emit a conflict metric.
- Later: shard pool items ×4 only when conflicts exceed 0.5 % or above about 3k students.

### d. REQUEST authorizer vs mTLS; 401 without invoking
**Confirmed.** http-api-lambda-authorizer.html: "If the client's request doesn't include the identity sources, API Gateway doesn't invoke your Lambda authorizer, and the client receives a 401." The ApiGatewayV2 identitySource reference says the same: the values must be present, non-null and non-empty.

Caveat: an attacker who sends a random header value still invokes the authorizer, and with a 300 s cache keyed on that value, random values defeat the cache. **The route-level throttles (07) are the control that actually bounds a flood.** The authorizer only filters requests that lack the header. Separately, the request is still billed by API Gateway.

**Resolution:** use 07's sequence. Route throttles plus the authorizer now. mTLS on admin now. mTLS on student when it moves to PAYG, then retire the authorizer. Point the Route 53 health check at a target that cannot be flooded from outside (04).

### e. Dev keys and GuardDuty
**07 is right.**
- README §11.1 l.696: `scp-baseline-guardrails` forbids "disabling of … GuardDuty".
- ADR-0021 l.12: GuardDuty runs "in all accounts".
- README §14.3 l.886: cfn-guard checks "CMK".
- README §11.1: the KMS table puts all five data-class CMKs in dev.

05's COST-06 and F-19 lean profile, and cost-estimate §5 item 9, contradict these.

**Resolution:**
- Keep GuardDuty in dev (about USD 2).
- If dev keys are wanted (about USD 4 to 5 saved), amend ADR-0021 and add an explicit dev exception to cfn-guard. Otherwise drop the idea.
- Adopt the parts that do not break any guardrail: dev ESM quiet hours, and alarms limited to DLQ depth plus the composite.

### f. Erasure ledger store
**They are consistent on the key (qmathUserId) and complementary on the store.** REL-01 adds where the ledger lives; SEC-02 only re-keys it.

Between REL-01's two options, choose the **direct write by `profile-gdpr-orchestrator`** before `AdminDeleteUser`, under a dedicated `erasure-ledger/` prefix with its own bucket-policy statement (PutObject only, that prefix only), and make it fail-closed. The other option, the event plus an admin Lambda, is unsafe: `user.erasure.finalized` is not outboxed (ADR-0010 l.10) and could be lost.

This amends ADR-0018's "only the BFF writes" rule. Set per-object retention to about 100 d rather than the bucket default of 2 years, and get DPO sign-off on keeping an erased user's opaque ID. Keep `ERASED#{qmathUserId}` in the profile table as a secondary copy.

### g. Other conflicts
1. **COST-01 vs OPS-02.** COST-01 merges `feature-flags` and `maintenance` into one profile; OPS-02 wants maintenance in an environment with no rollback monitor. Merging would give maintenance the rollback problem. **Resolution:**
   - Move the server-side maintenance flag to an SSM standard parameter, read through the Parameters and Secrets extension that is already in place. This has no rollback and no receipt cost.
   - Keep `client.json` for the UI.
   - Keep `feature-flags` in AppConfig with a deploy-specific monitor.
   - Load `ai-limits` only in the tutor, from an unmonitored environment.
2. **SEC-06 adds SMS pages vs OPS-04 limits paging.** These are compatible: page on GuardDuty ≥ 7 and on root or break-glass sign-in, and move AI at 100 % from SMS to Slack in business hours.
3. **REL-08's 5-min canary vs the cost cap.** The 5-min canary costs about USD 11 against 1.9 today, plus extra cold-start AppConfig receipts, and ADR-0022 already rejected it. **Resolution:**
   - Use 5-min runs only in scheduled exam windows.
   - Cover profile and billing with additional Route 53 health checks (about USD 1 each) instead of more canary steps.
4. **Observability cardinality.** PERF-01 turns the ColdStart metric back on, and OPS-06 adds a `ClientErrors{release}` dimension, both against COST-02's fixed-cardinality target. **Resolution:**
   - For cold starts, chart `InitDuration` with Logs Insights instead of a custom metric.
   - Keep `release` out of metric dimensions. Put it in logs, or limit it to the current and previous release.
5. **F-09 parameters.** REL proposes batch 1 and MaxConcurrency 40; PERF and 07 propose batch 5 and 20. With a 2 s per-expression budget, a batch of 5 can hit a 10 s grader timeout. **Resolution:** batch 1–2, MaxConcurrency 20, keeping headroom inside the grader's reserved 50 for synchronous exercise checks.
6. **F-20 admin timeout.** OPS proposes 29 s (unverified); REL proposes the verified 30 s maximum. **Resolution:** use REL's values, 30 s for the API and 28 s for the BFF.
7. **SUS-01 vs REL and AI accounting.** SUS-01 puts the tutor table in Tier B (PITR only), but that table holds the spend counters and reservations. **Resolution:** keep the tutor table in Tier A, or move the counters to profile or a small Tier A table.

## Low spot-checks
- **SEC-08 (iCal token in logs): accurate.** api.md l.31 puts the `ical-token` in the path, api.md §3 sets the cache key to the URI, and README §4.4 gives `edge-logs` 90 d.
- **REL-10 (Scheduler quota): accurate.** README §8 says "default quota of 1M schedules". The Scheduler quotas doc gives 10,000,000, and CreateSchedule is limited to 250 TPS in non-primary Regions such as eu-north-1.
- **COST-05 (KMS rotation): accurate.** KMS pricing: "the first and second rotation of the key adds $1/month … capped at the second rotation". Twelve CMKs go from USD 12 to 24 to 36.

## AWS facts checked (URLs)
- https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html (read in full: origin mTLS is Business/Premium only; custom cache policies and origin request policies are Business+; Pro has 10 behaviours; regex WAF rules are Business+)
- https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-enable-mtls-distributions.html (the step text that contradicts itself)
- https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html (WriteAttributes default, authorization attributes)
- https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-admin-create-user-policy.html (immutable attributes are set only at creation)
- https://docs.aws.amazon.com/cognito/latest/developerguide/troubleshooting.html ("Attribute cannot be updated")
- https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-cognito-userpool-schemaattribute.html (mapped attributes must be mutable)
- https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-post-confirmation.html (invocation sources)
- https://docs.aws.amazon.com/cognito/latest/developerguide/feature-plans-features-plus.html and …/cognito-user-pool-settings-threat-protection.html (compromised credentials is Plus only)
- https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-lambda-authorizer.html (401 without invoking the authorizer)
- https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-combining.html (composite alarms: same account and Region)
- https://aws.amazon.com/blogs/mt/proactive-monitoring-of-application-configuration-deployment-using-aws-appconfig-and-amazon-cloudwatch/ (AppConfig rollback)
- https://aws.amazon.com/systems-manager/pricing/ (USD 0.0008 per configuration received)
- https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-errors.html (payload only in S3 destinations)
- https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html (Node.js 22 and 24 dates)
- https://repost.aws/knowledge-center/dynamodb-transactwriteitems and the TransactionCanceledException API reference (transaction conflicts)
- https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sts_vpc_endpoint_policies.html (federated callers have no PrincipalOrgID)
- https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/CrossRegionAccountCopyAWS.html (cross-account copy needs advanced features)
- https://aws.amazon.com/blogs/machine-learning/effectively-use-prompt-caching-on-amazon-bedrock/ (cross-region inference increases cache writes)
- https://docs.aws.amazon.com/scheduler/latest/UserGuide/scheduler-quotas.html (10M schedules; 250 TPS in other Regions)
- https://aws.amazon.com/kms/pricing/ (rotation pricing)

**Not verified:** whether post-confirmation fires on federated first sign-in, which matters for conflict b. Check it in dev before the ADR-0026 amendment.
