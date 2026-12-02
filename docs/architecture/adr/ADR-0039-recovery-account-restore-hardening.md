# ADR-0039: Recovery account with MPA, platform rebuild runbook, and restore hardening for RB-01 and RB-11

- **Status:** Accepted (2026-12-02; PO decision). Amends ADR-0001 (a fifth account), ADR-0020 (restore target, backup tiers, DynamoDB advanced features) and ADR-0026 (RB-11 source).
- **Sources:** Well-Architected review v2 W2-17, W2-18, W2-19, W2-39, W2-43: REL-03, REL-05, REL-06, COST-04, SUS-01, v1 F-17

## Context
- **Compromised account.** RB-01 restored from the logically air-gapped (LAG) vault by sharing it to prod. If prod is compromised, that means restoring into the compromised account. There was no recovery account, no MPA (AWS's emergency path when the owning account is unavailable) and no runbook for rebuilding the whole platform. DynamoDB cross-account copy requires AWS Backup advanced features, which were not enabled.
- **RB-01.** It did not re-apply alarms, deletion protection or the stream ARN to the restored table, and did not bring the table back under CDK.
- **RB-11.** Its source, the Cognito export in the prod `backups` bucket, was not backed up. Its 24 h identity RPO was not stated, and it could re-import erased users.
- **Backups.** Data that can be rebuilt was backed up 2–3 times.

## Decision
- **Recovery account.** A fifth account, `qmath-recovery`, sits in a Recovery OU. It is empty and costs about USD 0 while idle.
  - The LAG vault in `security` is RAM-shared to it now.
  - An **MPA team** (the 2 on-call operators plus the PO) is set up for the vault.
  - The account has the same SCP/RCP baseline as prod and its own break-glass.
- **RB-15, "Platform rebuild in a clean account":**
  1. CDK bootstrap and deploy order.
  2. LAG restores of Tier A stores.
  3. Re-issue of secrets: Stripe, IdP, signing key, origin secret, mTLS certificate.
  4. DNS cutover.

  It is drilled yearly with one LAG restore into `qmath-recovery`.
- **DynamoDB advanced features** are enabled in the `-Backup` stack. Backups are incremental. Whether the LAG copy semantics stay incremental is verified in the first drill.
- **Backup tiers** (ADR-0020 classification):

  | Tier | Stores | Protection |
  |---|---|---|
  | A | profile, billing, exams, content, adaptive, planner, gamification, admin, **tutor** (holds the spend counters), `content-assets`, `exam-artifacts`, `backups` | PITR + daily/monthly Backup + LAG |
  | B | notifications, analytics consent cache | PITR only |
  | Rebuildable | `content-published`, SPA buckets | Versioning with noncurrent expiry, no Backup |

- **RB-01 restore hardening.** The automation:
  - applies the `QmathModuleData` settings to the restored table (deletion protection, max-throughput guard raised for the restore, stream, TTL, PITR, tags);
  - repoints `/table-name` **and** `/stream-arn`;
  - redeploys the Svc **and** Observability stacks;
  - runs the ADR-0029 ledger replay before cut-over;
  - runs `cdk import` into the Data stack in the next window.

  Reconciliation beyond the 30-day archive relies on Stripe reconcile and nightly rebuilds only.
- **RB-11 source and rules:**
  - The import CSV is built from the **profile table** (Tier A: `qmathUserId`, verified email, linked IdPs), with the Cognito export as a cross-check.
  - It is filtered by the erasure ledger.
  - The pre-sign-up trigger matches a verified email to an existing `qmid` for native sign-ups as well as federated ones.
  - **Identity RPO is 24 h**, stated in README §12.1, together with the expected user-side recovery (password users must reset).
  - RB-11 is listed in the runbook catalogue.
- **Data inventory (v1 F-17):** the `backups`, `web-releases`, `edge-logs`, `athena-results` and `canary` buckets and the us-east-1 WAF log group are added to the inventory, the KMS key map and the retention schedule.

## Consequences
- Five accounts. MPA approval adds people to the recovery path, which is intended for the compromise case only. Routine restores use RB-01 in prod.
- At 10k students, the tiering and incremental backups keep Backup at about USD 26 instead of 61.
