# ADR-0028: `qm:uid` comes only from the profile `IDMAP`; `sub` is removed from privacy stores

- **Status:** Accepted (2026-12-02). Amends ADR-0026 (claim source, attribute mutability, failure mode) and ADR-0008 (pre-token trigger).
- **Sources:** Well-Architected review v2 W2-01 (High): SEC-01, SEC-02, PERF-04, REL-01(c); challenger conflict b

## Context
ADR-0026 made `qmathUserId` the key for all student data. It also specified that ID as an **immutable** custom attribute `custom:qmid`, written by the post-confirmation trigger. That design has three problems:
- **It cannot be built.** Cognito sets an immutable custom attribute only when the user is created, so post-confirmation cannot write it. Attributes mapped from Google, Microsoft or Apple sign-in must be mutable.
- **It is not tamper-proof.** An app client created without `WriteAttributes` can write every custom attribute. The only remaining way to set `custom:qmid` is the user's own `SignUp` call, so a trigger that trusted it would let a user pick another user's ID.
- **Gaps elsewhere:**
  - The failure mode of the pre-token lookup was undefined.
  - The trigger was sized at 128 MB with a 200 ms budget.
  - The pseudonym table, the analytics mapping and the erasure ledger were still keyed on `sub`.

## Decision
- **Only source:** the profile table item `IDMAP#sub#{sub} → qmathUserId`.
  - The pre-token-generation trigger reads it with `GetItem`.
  - If the item is **missing**, the trigger creates it: it writes `IDMAP#` and `PROFILE` with an idempotent conditional `TransactWriteItems` (ULID). This covers federated first sign-in, so the design does not depend on post-confirmation.
  - On any read or write **error**, the trigger **throws**. Sign-in fails, and no token without `qm:uid` is ever issued.
  - Only `qm:tier` and `qm:roles` keep the "free/student" fallback.
- **Post-confirmation** stays as an optimisation and uses the same idempotent create. It also fires on `ConfirmForgotPassword`, so it must never mint a second ID.
- **`custom:qmid`** becomes a **mutable**, non-authoritative copy, used only for the RB-11 export.
  - It is excluded from `WriteAttributes` on **every** app client.
  - It is written only with `AdminUpdateUserAttributes` (if absent).
  - A cfn-guard rule requires an explicit `WriteAttributes` list on every client that excludes `custom:*`.
- **`@qmath/authz`** rejects any token that lacks `qm:uid`. It never derives a user ID from `sub`.
- **Trigger sizing:** 512 MB arm64; DynamoDB client created at init with keep-alive; a 1,000 ms budget with 1 retry (the Cognito limit is 5 s). There is no tight reserved-concurrency cap, because that would throttle sign-ins. Alarm when `ClaimsFallback` exceeds 1 % of sign-ins.
- **Privacy stores are re-keyed on `qmathUserId`:**
  - pseudonym table: `U#{qmathUserId} → pseudoId`
  - analytics mapping
  - erasure ledger: see ADR-0029
- A CI contract test fails if any module except the profile `IDMAP#` code handles `sub`.

## Alternatives considered
- **Trust immutable `custom:qmid` in the token event.** Rejected: it cannot be set after creation, and the user can set it through SignUp.
- **Keep a fail-open fallback for `qm:uid`.** Rejected: every API call would then fail or, worse, act on the wrong key.

## Consequences
- One `GetItem` per token issue or refresh, which is negligible.
- Sign-in now depends on the profile table being available. This is accepted, because no student feature works without it anyway.
- **To verify in dev before build:** the trigger source on a federated first sign-in, and that a pre-token-generation V2 write path with ULID creation completes within the budget.
