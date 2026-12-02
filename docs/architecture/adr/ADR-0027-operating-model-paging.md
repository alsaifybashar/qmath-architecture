# ADR-0027: Operating model, paging and single-operator break-glass

- **Status:** Accepted (2026-12-01). The team roster is to be confirmed by the PO before launch. Amended by [ADR-0030](ADR-0030-cost-rebase-observability-config.md), [ADR-0040](ADR-0040-operations-readiness.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Well-Architected review F-02 (High) and F-04 (Medium); ADR-0020, ADR-0022, ADR-0023

## Context
The release and ops processes need several distinct people: a prod approval with no self-review, a `prod-ops` environment with 2 reviewers, and an MFA approver for destructive runbooks. Alerts went only by email. No team size or on-call model was defined, so a weekend restore could stall and put the one-working-day RTO and the 99.5 % target (≈ 3.6 h/month) at risk. Restore drills were planned in dev, where PITR and Backup were disabled.

## Decision
- **Roles (minimum launch team of 2 named people):** *Platform owner* (primary on-call) and *Backup operator* (secondary). Both hold the `QmathOpsApprover` permission set. The PO is the escalation contact for maintenance-mode communication.
- **On-call:** best-effort business hours (Mon–Fri 08–18 Europe/Stockholm), plus out-of-hours paging only for `prod-platform-degraded` and for AI spend at 100 %.
- **Paging channel:** SNS `alarms-critical` → AWS Chatbot (Slack) and **SMS to both on-call phones** (AWS End User Messaging SMS, roughly USD 1/month at the expected volume). Email remains for warnings.
- **Single-operator break-glass:** RB-01 (restore), RB-02 (maintenance mode) and RB-06 (AI cap) may run with **one** MFA-authenticated approver when the second reviewer has not responded within 60 minutes. The `ops-run.yml` input `breakglass: true` requires a written reason, raises a critical alarm and an audit record, and mandates a post-hoc review within 2 working days. This path is tested in the quarterly drill.
- **GitHub plan:** confirm before build that environment required reviewers are available (GitHub Team or public repo). Otherwise, enforce reviews with branch protection and a manual `workflow_dispatch` gate.
- **Restore drills (F-04):** PITR is enabled on dev tables (cost below USD 1 at synthetic volumes) and a dev Backup plan covers one table. The quarterly drill restores a **side table in prod** (`-r{timestamp}`, never swapped), which measures the real RTO without impact. Results are recorded in `docs/runbooks/drills.md`. The Vault Lock compliance date is fixed independently, at launch + 30 days.

## Consequences
- Adds a small cost (SMS, Chatbot is free) and a documented on-call duty.
- Break-glass trades the two-person rule for availability, with full audit and alarm on every use.
