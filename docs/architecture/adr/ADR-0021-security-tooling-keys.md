# ADR-0021: Cost-aware detective baseline and KMS keys per data class

- **Status:** Accepted (2026-12-01). Amended by [ADR-0037](ADR-0037-incident-response-dpia.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/06 ADR-SEC-04/05/09

## Context
NFR-06 and NFR-09 require security by design. Full tooling (Macie, Detective, Security Lake, Inspector code scanning) would cost a large share of the budget.

## Decision
- **Launch baseline:**
  - org CloudTrail (data events only on the audit, exports and pseudonym resources);
  - GuardDuty with S3 and Lambda protection in all accounts;
  - Security Hub CSPM with FSBP plus Config periodic recording, in prod and management only;
  - Access Analyzer external access.
- **Deferred:** Inspector Lambda (enable at about 10k), Macie, Detective, Security Lake, Bot Control, the unused-access analyzer.
- **KMS:** customer-managed keys per data class (`pii`, `pseudo`, `analytics`, `secrets`, `backup` per workload account; `audit` and `backup-copy` in security). AWS-owned keys for public content.
- Secrets Manager for real secrets, SSM for configuration.

## Alternatives considered
- No CSPM.
- Everything everywhere.
- A CMK per module.
- Per-user keys.

## Consequences
- About USD 16/month for posture tooling plus about USD 6 for keys in prod.
- cdk-nag and cfn-guard catch issues before deploy.
