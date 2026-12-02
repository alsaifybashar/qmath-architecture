# ADR-0019: GDPR export/erasure by event choreography with a tracker, a 7-day erasure grace and an erasure ledger; retention schedule

- **Status:** Accepted (2026-12-01). Amended by [ADR-0029](ADR-0029-erasure-ledger.md), [ADR-0037](ADR-0037-incident-response-dpia.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/03 ADR-C13, working/04 ADR 8, working/06 ADR-SEC-07/08 and §5

## Context
PRV-05, FR-AUTH-04 and FR-ADM-04 require export and erasure across 11 modules. Backups cannot be rewritten. PRV-04 requires retention periods.

## Decision
- `profile` owns the `DSR#` tracker (the participant registry is in SSM, enforced by the `PrivacyParticipant` CDK Aspect).
- **Export:** `user.export.requested` → each module's `gdpr.export.part.ready` → zip → `user.export.ready`.
- **Erasure:** the account is disabled and signed out immediately; `user.deletion.requested` follows (billing cancels, planner pauses). After a **7-day grace**, `user.deleted` fans out, each module emits `gdpr.erasure.completed`, then the profile is deleted, the `ERASED#` ledger entry is written (TTL 100 d) and `AdminDeleteUser` runs last.
- Alarms fire at 72 h and on day 20.
- The ledger is replayed on every restore.
- Retention: tutor Q&A 180 d, raw analytics 30 d, curated 24 months, notifications 90 d, logs 14–90 d, audit 2 y, invoices 7 y (minimised), exports 7 d (README §11.5). DPO approval pending.

## Alternatives considered
- A Step Functions central orchestrator (couples it to every module).
- Synchronous calls to each module.
- Immediate erasure (no protection against hijacked accounts).
- Per-user crypto-shredding keys (≈ USD 10k/month at 10k users).

## Consequences
- New modules join by adding the construct.
- Erasure is complete within 7 d + about 1 d, inside the GDPR month.
- Backups expire within ≤ 90 d, which the privacy notice states.
