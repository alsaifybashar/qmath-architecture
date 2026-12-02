# ADR-0037: Security incident and personal-data breach response, forensic logging, and the DPIA launch gate

- **Status:** Accepted (2026-12-02). Amends ADR-0021 (data events, CSPM scope) and ADR-0019 (the DPIA becomes a launch gate).
- **Sources:** Well-Architected review v2 W2-27 and W2-08 (security part): SEC-06, SEC-09, v1 F-05 and F-06

## Context
**Breach response.** A breach runbook with notification to IMY (the Swedish data protection authority) within 72 h existed only in the working notes. Its method for scoping a breach (the KMS decrypt trail) does not work for DynamoDB, which caches table keys.

**Detection and routing.**
- Security Hub CSPM and Config are not enabled in the `security` account, which holds the audit bucket, the CloudTrail archive and the logically air-gapped (LAG) backup vault.
- GuardDuty High findings, root or break-glass sign-ins and attempts to tamper with CloudTrail page nobody.

**Assurance.** There is no threat model and no penetration test.

**DPIA.** The DPIA is only "recommended", although the design profiles students, may serve minors, grades exams with AI and routes inference across EU Regions.

## Decision
- **Roles** (per SEC10):
  - Platform owner: incident manager.
  - PO: communications lead, using bilingual status-page templates.
  - DPO: decides on notification.
  - SMS is the out-of-band channel if Slack is affected.
- **Runbooks:**
  - **RB-12** "Personal-data breach": contain, scope, decide within 72 h whether to notify IMY (Art. 33), notify users if the risk is high (Art. 34), and keep a breach register.
  - **RB-13** "Secret or credential exposure": OIDC role, Stripe, origin secret, IdP secrets, mTLS client certificate.
  - **RB-14** "GuardDuty finding triage".
- **Forensic signals:**
  - CloudTrail data events on the profile, billing, tutor and exams tables, and on the `exam-artifacts`, `gdpr-exports` and `backups` buckets.
  - These use advanced event selectors with `userIdentity.arn` **NotStartsWith** each module's own Lambda role ARNs, so only unexpected principals are logged, at near-zero cost.
  - Admin reads of PII are already audited (ADR-0018).
- **Detection routing:**
  - CSPM (the AWS Foundational Security Best Practices standard) is enabled in `security`.
  - An EventBridge rule in `security` sends the following to `alarms-critical` (SMS): GuardDuty severity ≥ 7, `AttackSequence:*`, Security Hub CRITICAL, root or break-glass `ConsoleLogin`, and `StopLogging`, `DeleteDetector` or `DisableKey`.
  - AI spend at 100 % moves from SMS to business-hours Slack (ADR-0040).
- **Admin identity lifecycle:**
  - Admin-pool user and group changes are allowed only to `QmathAdministrator`.
  - An alarm fires on `AdminCreateUser`, `AdminAddUserToGroup` and `AdminSetUserMFAPreference` in the admin pool.
  - Access is reviewed quarterly, and the review is recorded in the audit bucket.
- **Assurance:**
  - A STRIDE pass per module before build.
  - One external penetration test before launch and after major changes, covering the identity flows and the admin plane.
  - A yearly tabletop exercise with an after-action report.
- **DPIA launch gate:**
  - The DPIA and the DPO's sign-off on README §17 Q8–Q15 are a **launch gate**, tracked in `traceability.md` against PRV-01..07.
  - The DPIA covers: profiling, device signals, the AI tutor and grading, minors (13–17), EU cross-region inference across six Regions, Anthropic's role, and WAF logs in us-east-1.
  - The position on Art. 22 (practice grades have no legal or similarly significant effect) is for the DPO to confirm. Either way, transparency notices and the ADR-0036 human-review route are kept.

## Consequences
- A few dollars a month for CSPM in `security` and for the data events.
- Three new runbooks. The launch checklist (ADR-0040 ORR) includes the DPIA and the penetration test.
