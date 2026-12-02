# ADR-0040: Operations readiness: paging per Region, incident severity, runbook catalogue, SLOs, ORR, client telemetry and maintenance plan

- **Status:** Accepted (2026-12-02). Amends ADR-0022 (paging and SLOs), ADR-0023 (runtime, SPA rollback) and ADR-0027 (break-glass runbook IDs, escalation).
- **Sources:** Well-Architected review v2 W2-08, W2-09, W2-10, W2-12, W2-13, W2-38, W2-45, W2-46, W2-47: OPS-01, OPS-03..10, PERF-01, PERF-06, PERF-07, REL-08, SUS-03, SUS-05, SUS-06, SLS-05; v1 F-13, F-14, F-15

## Context
The paging composite `prod-platform-degraded` cannot be built as designed: it would combine a us-east-1 Route 53 health-check alarm with eu-north-1 alarms, and composite alarms must be in one Region. Other gaps found by the review:

- **Paging:** pages have no acknowledgement, re-page or severity scheme.
- **Runbooks:** the runbook catalogue exists only in working notes. ADR-0027 names "RB-06 (AI cap)", but RB-06 is the alias rollback; the AI cap is RB-08.
- **Measures and gates:** there are no SLOs, no load test, no launch readiness review and no post-incident process.
- **Frontend:** the SPA has no client telemetry and is deployed to all users at once.
- **Runtime:** Node.js 22 is deprecated on 2027-05-30, and updates are blocked from 2027-08-31.
- **Maintenance:** no maintenance plan exists (SRS NFR-10).

## Decision
- **Paging, one path per Region:**
  - `prod-platform-degraded` (eu-north-1) is the canary leg OR the 5xx leg.
  - The us-east-1 Route 53 health-check alarms go to an `alarms-critical-use1` SNS topic with the same SMS and Slack subscribers.
  - A CDK unit test checks that every child alarm is in the same Region as its composite.
  - Profile and billing get extra Route 53 health checks.
  - The canary runs every 5 minutes, but only inside scheduled exam windows.
- **Incident handling** (ADR-0027 extended):
  - SEV1–3 definitions, a weekly primary/secondary rotation, and acknowledgement targets: 15 min in business hours, best effort outside them, stated to the PO.
  - A re-page Lambda re-sends to the secondary when an alarm stays in ALARM for 15 min.
  - The PO owns status-page updates.
  - An AWS Support tier is chosen explicitly, and vendor escalation contacts are recorded.
  - The SMS sandbox is exited before launch.
  - The break-glass runbooks are **RB-01, RB-02, RB-06 (alias rollback) and RB-08 (AI cap override)**.
- **Runbook and playbook catalogue** (README §14.6): ID, purpose, triggering alarm, destructive, break-glass-eligible, owner, last tested.
  - Runbooks RB-01..RB-15.
  - Playbooks PB-01..PB-06: module errors, DLQ depth, SES reputation, Stripe webhook, AI spend, security finding.
  - A CDK Aspect fails synth when a critical alarm's description has no `RB-`/`PB-` link.
  - A blameless post-incident template is used for every SEV1/SEV2, every break-glass use and every page. Actions are tracked as GitHub issues labelled `coe`.
- **SLOs** (README §13), each with burn-rate alarms:

  | Journey | Target |
  |---|---|
  | Non-tutor API p95 | ≤ 800 ms warm, ≤ 2 s including cold starts |
  | Exercise check p95 | ≤ 1.5 s |
  | Exam submit p95 | ≤ 2 s |
  | Tutor `meta` frame | ≤ 1 s |
  | Tutor TTFT p95 | ≤ 6 s |
  | AI grading P95 at deadlines | < 2 h |
  | Availability | 99.5 %/month |

  - A monthly availability SLI (canary success × per-module 2xx ratio) is shown in the admin health view.
  - A business-KPI alarm fires when there are zero exam submissions or lesson completions for 2 h between 08:00 and 22:00.
- **ORR launch gate** (`docs/runbooks/orr.md`, at most 30 items, PO as sponsor), covering:
  - roster named, both paging paths fired end to end, SMS sandbox exited;
  - RB-01/02/06/08, break-glass and a canary rollback rehearsed;
  - Lambda and Bedrock quotas granted;
  - the exam-deadline k6 spike test passed (10× peak), with Power Tuning run on the 6 hot functions;
  - DPIA signed and penetration test done (ADR-0037).

  The ORR is re-run yearly and after every SEV1.
- **Delivery safety:**
  - CodeDeploy `AfterAllowTraffic` runs the read-only smoke suite against `live`.
  - A rollback is rehearsed in dev every quarter.
  - Prod module deploys are frozen while exam deadlines cluster and during a declared incident.
  - The emergency fast lane is RB-06, then a fix-forward PR.
  - Lambda code signing: an AWS Signer profile and a `CodeSigningConfig` (Enforce in prod, Warn in dev).
- **Client telemetry and SPA rollback:**
  - A client beacon reports errors and Web Vitals (LCP, INP, CLS) as essential technical events through `anonymous-events`, with no PII.
  - `release` is recorded in logs, not as a metric dimension.
  - After every SPA deploy, client errors are watched for 15 min. On a breach, the previous `web-releases` tarball is re-synced automatically, which makes RB-07 automated.
  - The SPA fetches the unread-count on navigation and visibility change, plus every 5 min (not every 60 s), and backs off when polling for results.
- **Maintenance plan** (README §14.7, traced to NFR-10). Standardise on **`nodejs24.x`** now; cfn-guard pins the allowed runtimes. Each item has a named owner:

  | Activity | Cadence |
  |---|---|
  | Renovate merge window | Weekly |
  | Patch release | Monthly |
  | Runtime upgrade | ≥ 6 months before deprecation |
  | Model lifecycle and Power Tuning review | Quarterly |
  | Secret rotation | Every 90 days |
  | Admin mTLS certificate rotation | Yearly |
  | Restore drill | Quarterly |
  | RB-11, RB-15 and ORR | Yearly |

  - An `aws.health` rule sends to `alarms-warning`.
  - Three sustainability proxy KPIs go on the cost dashboard: Lambda GB-s per weekly active student, AI tokens per answered question, and GB stored per registered student.
  - The Customer Carbon Footprint Tool is enabled.

## Consequences
- A few more Route 53 checks and one small Lambda for re-paging.
- Launch now depends on an explicit, signed-off readiness checklist.
