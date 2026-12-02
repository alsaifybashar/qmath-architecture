# ADR-0029: Erasure ledger written by the GDPR orchestrator to the audit Object Lock bucket

- **Status:** Accepted (2026-12-02). Amends ADR-0018 (adds a second writer, on a restricted prefix) and ADR-0019 (ledger key and replay scope). DPO sign-off on ledger retention is pending.
- **Sources:** Well-Architected review v2 W2-02 (High): REL-01, SEC-02; challenger conflict f

## Context
The v1 fix for F-07 said RB-01 replays the erasure ledger from the admin-audit Object Lock bucket. That fix does not work:
- Only the `admin-bff` role may write to that bucket, but self-erasure is finalised by `profile-gdpr-orchestrator` and never passes through the BFF.
- `user.erasure.finalized` carries no `userId`, has no consumer and is not outboxed (ADR-0010).
- The ledger is keyed on `sub` (`ERASED#{sub}`), while module data is keyed on `qmathUserId` (ADR-0028).
- S3 restores and the RB-11 re-import are not covered.
- `TOMBSTONE#` items restored with a table are lost before the archive replay runs.

As a result, a restore could bring back erased users' data, which may include minors' data.

## Decision
- **Writer.** `profile-gdpr-orchestrator` writes `erasure-ledger/{qmathUserId}.json` to the audit bucket **before** `AdminDeleteUser`. The record holds `erasureRequestId`, `erasedAt` and the list of stores. The write is fail-closed: erasure does not finalise without the ledger record.
  - A dedicated bucket-policy statement grants that role `s3:PutObject` on the `erasure-ledger/` prefix only.
  - Objects carry per-object retention of about 100 days (above PITR 35 d, Backup 90 d and archive 30 d), not the bucket default of 2 years. The DPO confirms keeping the opaque ID.
- **Secondary copy.** `ERASED#{qmathUserId}` stays in the profile table.
- **Replay.** `privacy-ledger-replay` (RB-01 step 4, before cut-over) reads the bucket prefix for entries newer than the restore point. For each user it:
  1. deletes the user's data in the restored tables;
  2. deletes the user's S3 prefixes (`exam-artifacts/{userId}/*`, exports);
  3. deletes any Cognito user re-created by RB-11;
  4. rewrites `TOMBSTONE#` items **before** any archive replay.
- **Event.** `user.erasure.finalized` gains `userId` for observability only. Nothing depends on it for correctness.
- **CI.** The CI step-order test covers RB-01, RB-11 and S3 restores.

## Alternatives considered
- **Event plus an admin consumer writes the ledger.** Rejected: the event is not outboxed and could be lost.
- **Ledger only in the profile table.** Rejected: a profile-table restore loses it.

## Consequences
- The audit bucket gains a second, narrowly scoped writer. ADR-0018's rule that "only the BFF writes" now applies to the admin audit prefix only.
- The ledger outlives the user's data by about 100 days as an opaque ID. This is recorded in the retention schedule (README §11.5).
