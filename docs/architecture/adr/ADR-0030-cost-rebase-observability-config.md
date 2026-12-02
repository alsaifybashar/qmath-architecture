# ADR-0030: Cost re-base: module-level alarms, scoped AppConfig, a dynamic AI cap and a lean dev account

- **Status:** Accepted (2026-12-02). Amends ADR-0015 (cap rule), ADR-0022 (alarm granularity, AppConfig use), ADR-0024 (budget basis) and ADR-0027 (dev drills).
- **Sources:** Well-Architected review v2 W2-03 (High), W2-11, W2-28: COST-01/02/03/05/06/07, OPS-02, SUS-04, v1 F-04, F-10 and F-19; verified cost table in `review-v2/05-cost.md`

## Context
The unit prices in the cost estimate match the AWS Price List (2026-12-02), but several quantities do not:
- **AppConfig.** AppConfig bills USD 0.0008 for every *configuration received*, and every new Lambda execution environment receives its profiles. That costs about USD 25/month at 1k students, against 0.50 in the estimate.
- **Alarms.** The per-function alarm defaults create about 270 alarm-metrics, about USD 26 in prod and USD 22 in dev, against 4.50 in the estimate.
- **Free tier.** The free tier is shared across the AWS Organization, not given to each account.

As designed, 1k students cost about USD 315 before the AI cap and about 353 at the cap, which breaks C-06. Two other problems:
- The fixed USD 120 AI cap ignores what non-AI services actually cost.
- The `maintenance` profile is deployed with an alarm rollback monitor. It could therefore be rolled back during the very incident it is meant to contain.

## Decision
- **Alarms per module, not per function.**
  - Each module has one EMF `ModuleErrors{module}` alarm and one p95 alarm.
  - Account-level Lambda `Errors` and `Throttles` alarms have no dimensions.
  - DLQ-depth and table-throttle alarms stay single-metric.
  - CodeDeploy rollback watches the module alarms.
  - Targets: **≤ 60 alarm-metrics in prod and ≤ 10 in dev.**
  - EMF dimension sets are fixed in one table and tested in CI.
  - Cold starts are charted from `InitDuration` with Logs Insights; there is no `ColdStart` metric.
- **AppConfig only where it is needed.**
  - `feature-flags` stays in AppConfig, deployed with a deploy-specific error monitor and never the paging composite.
  - `ai-limits` is loaded **only** by tutor and grading functions, from an **unmonitored** environment `prod-emergency`, so emergency overrides cannot be rolled back.
  - **Server-side maintenance mode** moves to an SSM standard parameter `/qmath/{env}/maintenance/{module}`, read through the Parameters and Secrets extension with a 30 s cache. This has no rollback and no per-receipt charge. `client.json` stays the UI source.
  - The usage type `EUN1-AppConfig-Deployments` is measured in dev for one week before the budget is committed.
- **Dynamic AI cap, recalculated monthly** by `admin-cost-snapshot`, published to `ai-limits`, and with the Bedrock budget re-based to 1.1 × cap:
  `cap = min(40 + 0.55 × paid subscribers, 300 − 15 (dev AI) − 1.1 × trailing-30-day non-AI actual)`
  - USD 120 remains an upper bound.
  - Guardrail text units go into the settled price table.
- **Lean dev account, without breaking any guardrail.**
  - GuardDuty stays on (the SCP forbids disabling it).
  - CMKs stay, with no cfn-guard exception (PO decision, 2026-12-02).
  - Alarms: DLQ depth plus the composite only.
  - **Quiet hours:** an EventBridge Scheduler pair disables the dev SQS event-source mappings from 19:00 to 07:00 and at weekends. Dev queue retention is at least 4 days.
  - PITR is on in dev (as ADR-0027 says), and the README §15 and §12.3 and ADR-0020 wording is aligned with that.
  - Target: about USD 30/month of non-AI cost in dev.
- **Cost estimate.** It is replaced by the verified table, with SKUs and the pricing date:
  - per-account free-tier and credit claims are deleted;
  - an AWS Activate application is a separate, optional credit;
  - the KMS year-2 and year-3 rotation lines are shown.

## Alternatives considered
- **Keep per-function alarms.** Rejected: the cost does not fit C-06, and module granularity is enough for a 2-person team.
- **Merge `feature-flags` and `maintenance` into one profile.** Rejected: it would give maintenance mode the rollback problem.
- **AWS-owned keys and no GuardDuty in dev.** Rejected: both conflict with ADR-0021 and the baseline SCP.

## Consequences
- At 1k students, with these fixes and every addition from ADR-0031..0040 priced (cost-estimate.md v2), non-AI costs about USD 176/month across all accounts. The rule then sets the AI cap to about **USD 91** (not 120), and the total at the cap is about **USD 282/month**, within C-06 with about USD 18 of headroom. Expected AI demand is about USD 96, so the per-pool ladder (ADR-0035) degrades paid users near month-end in an average month. KMS rotation lowers the cap to about 78 in year 2 and about 65 in year 3.
- Restoring a USD 120 cap needs about USD 26/month less non-AI spend. The candidate savings are costed in cost-estimate.md §6A and are for the PO to choose.
- *Correction (2026-12-02):* an earlier draft of this ADR said about USD 287 at a USD 120 cap. That figure assumed a USD 14 dev account that relied on the rejected AWS-owned keys and no GuardDuty, and it left out the ADR-0031..0040 additions.
- An alarm identifies the failing module, not the failing function. Function-level detail comes from logs and dashboards.
- The AI cap can fall below USD 120 if non-AI costs rise. The PO sees this in the monthly cost review.
