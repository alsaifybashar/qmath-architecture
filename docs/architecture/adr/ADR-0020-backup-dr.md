# ADR-0020: PITR plus daily AWS Backup with a logically air-gapped copy in the security account; no cross-region copy

- **Status:** Accepted (2026-12-01). Amended by [ADR-0030](ADR-0030-cost-rebase-observability-config.md), [ADR-0039](ADR-0039-recovery-account-restore-hardening.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 1; working/04 §5.6, ADR 9, working/07 ADR-COST-04

## Context
C-07 and NFR-12 require daily backups and recovery within one working day, single region. The SRS reads "stored in eu-north-1". Full-table backups grow linearly with data.

## Decision
- PITR 35 d on every prod table.
- AWS Backup daily, kept 7 d, plus monthly, kept 90 d, for tables and the content buckets, into a local vault (Vault Lock) **and copied to a logically air-gapped vault in the security account in eu-north-1**.
- A monthly portable export of the content table.
- A daily Cognito attribute export.
- **No cross-region copy** unless the PO and DPO accept an EU-region copy.
- Restore runbook RB-01 (new table → ledger replay → SSM repoint → Svc redeploy). Target RTO 2–4 h, drilled quarterly in dev.

## Alternatives considered
- Daily backups kept 35 d (≈ 5× the storage cost).
- A separate backup account.
- A cross-region EU copy.

## Consequences
- Protects against ransomware and a compromised prod account.
- A regional disaster is not covered, which is accepted under the 99.5 % target.
- The analytics lake is not backed up (it is transient or rebuildable).
