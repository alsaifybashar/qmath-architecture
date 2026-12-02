# ADR-0026: Internal immutable `qmathUserId`, decoupled from the Cognito `sub`

- **Status:** Accepted (2026-12-01). Amended by [ADR-0028](ADR-0028-identity-claim-source.md), [ADR-0039](ADR-0039-recovery-account-restore-hardening.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Well-Architected review F-01 (High); ADR-0008, ADR-0011, ADR-0020

## Context
Every module table, entitlement copy, pseudonym mapping, iCal token and the Stripe `metadata.qmathUserId` were keyed on the Cognito `sub`. Cognito cannot export password hashes, and a lost or replaced user pool can only be re-created, which issues new `sub`s to every user. That would orphan all student data, and no remap path existed. The 2–4 h RTO (ADR-0020) did not cover this case.

## Decision
- Every user gets an internal, immutable **`qmathUserId`** (ULID). The post-confirmation trigger creates it in the profile table as `IDMAP#sub#{sub} → qmathUserId` and `PROFILE` (keyed on `qmathUserId`). It is also stored as the immutable Cognito custom attribute `custom:qmid`.
- The pre-token-generation V2 trigger adds the claim **`qm:uid`**. All modules, events (`userId` field), partition keys (`T#{tenant}#U#{qmathUserId}`), Stripe metadata and pseudonym mappings use `qmathUserId`. The `sub` appears **only** in the profile module's `IDMAP#` items.
- The daily Cognito export (backups bucket, CMK `qmath-pii`, 35 d) includes `email, sub, custom:qmid, identities`.
- **Runbook RB-11, "Cognito pool loss":** re-create the pool from CDK, then bulk-import users from the export (CSV import job with `custom:qmid` set). Federated users re-link on first sign-in through a pre-sign-up trigger that matches verified email to an existing `qmid`. Password users get a forced reset. `IDMAP#` items are rewritten from the new `sub`s, and no module data changes. RB-11 is drilled in dev once before launch, then yearly.

## Alternatives considered
- Keep `sub` as the key and write a remap runbook that rewrites every table. Rejected: it touches 12 tables, S3 keys and Stripe, and is slow and error-prone under incident pressure.
- A user migration Lambda trigger only. Rejected on its own: it cannot recover users who never sign in again. It is used as a complement.

## Consequences
- One extra item per user and one lookup in the trigger. The cost is negligible.
- `contracts/api.md` and `contracts/events.md` read: "`userId` is the `qm:uid` claim (internal `qmathUserId`), never the Cognito `sub`."
- Future institutional SSO (C-01) can link several identities to one `qmathUserId`.
