# ADR-0001: Four AWS accounts, backup vault in the security account, no Control Tower

- **Status:** Accepted (2026-12-01). Amended by [ADR-0039](ADR-0039-recovery-account-restore-hardening.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 1; working/02 §4.3, working/04 §2, working/06 §1

## Context
The SRS requires separate dev and prod (NFR-11), immutable admin audit logs (NFR-07) and daily backups with recovery in one working day (NFR-12), on a budget of USD 200–300/month (C-06). Agents 02 and 06 proposed a `security` account. Agent 04 proposed a fifth `backup` account for a cross-account backup copy.

## Decision
Use **four** accounts in AWS Organizations:
- `management`: Organizations, SCPs/RCPs, Identity Center, Budgets, break-glass.
- `security`: org CloudTrail bucket, the admin-audit Object Lock bucket, GuardDuty/Security Hub/Access Analyzer delegated admin, and the **AWS Backup logically air-gapped copy vault in eu-north-1**.
- `dev`.
- `prod`.

There is no separate backup account; that proposal is folded into `security`. **No Control Tower.**

## Alternatives considered
- 3 accounts (management/dev/prod): audit and backups would sit inside the blast radius of prod admins.
- 5 accounts (+ backup): more baseline to operate, with no extra isolation over a LAG vault in `security`.
- Control Tower landing zone: adds Config recorders and extra accounts (≈ USD 10–30/month) with little value at this size.

## Consequences
- Prod operators cannot delete audit evidence or backup copies.
- Accounts are free; the extra cost is a little S3 and KMS (≈ USD 5/month).
- Guardrails are hand-built (SCPs, RCP, delegated admins), so they need policy tests in CI.
