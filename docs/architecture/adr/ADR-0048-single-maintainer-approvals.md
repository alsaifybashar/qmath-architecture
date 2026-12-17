# ADR-0048: Single-maintainer approvals

- **Status:** Accepted (2026-12-17). Decided by the project owner *(PO)*.
- **Sources:** README §4.3, §14.1, §14.2; CLAUDE.md §2.4, §3; ADR-0027; ADR-0043.

## Context
- The rules required a prod approval with "no self-review" and a second CODEOWNER on every destructive migration.
- Qmath has one maintainer. GitHub cannot satisfy either rule with one person, so every prod release and every destructive migration would be blocked.

## Decision
While Qmath has one maintainer:
- **Prod releases:** the GitHub environment `prod` has that maintainer as its required reviewer, with **prevent self-review off**. The approval click stays as a deliberate release gate. Deployment branches stay `main` only, and the deploy freeze still applies.
- **Destructive migrations** (`DROP`, `TRUNCATE`, a column type change, deleting a Storage bucket) still need the `destructive-migration` label and the maintainer's explicit approval of that PR. No second CODEOWNER is needed. GitHub does not let an author approve their own PR, so when the maintainer opened the PR, the maintainer adding the label is that approval.
- **Revert trigger:** as soon as a second maintainer joins, both rules return to a second reviewer (`prod` with prevent self-review on; a second CODEOWNER for destructive migrations), through a new ADR that supersedes this one.

## Alternatives
- **Keep the second-reviewer rule.** No release or destructive migration could ship. Rejected.
- **Drop the `prod` approval entirely.** Every merge to `main` would reach production with no pause to check freeze, timing or the dev result. Rejected.

## Consequences
- **Accepted risk:** no four-eyes check on prod releases or destructive migrations. One person's mistake can reach production.
- **Mitigations:** the CI gates (`ci.yml`, including the database job and the destructive-migration label check in `deploy.yml`), a conformance review by agents before each PR, the label as an explicit marker, expand → backfill → contract migrations, and RB-03 rollback (about 1 min).
- Break-glass (ADR-0027) is unchanged.
