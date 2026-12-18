# ADR-0048: Single-maintainer approvals

- **Status:** Accepted (2026-12-17). Decided by the project owner *(PO)*. Partly supersedes [ADR-0027](ADR-0027-operating-model-paging.md) (team size, `prod-ops` reviewers, break-glass trigger) and the README §5.11 two-person rule for admin-initiated GDPR erasure, for the single-maintainer period.
- **Sources:** README §4.3, §5.11, §11.4, §14.1–§14.3; api.md §4.11; runbooks README (ops-run); CLAUDE.md §2.4, §3; ADR-0027; ADR-0043.

## Context
- The rules required a prod approval with "no self-review" and a second CODEOWNER on every destructive migration.
- ADR-0027 requires a launch team of 2 named people, a `prod-ops` environment with 2 reviewers, and break-glass only when the second reviewer has not answered within 60 minutes.
- README §5.11 and api.md §4.11 require a second admin to approve an admin-initiated GDPR erasure.
- Qmath has one maintainer. GitHub cannot satisfy either rule with one person, so every prod release and every destructive migration would be blocked.

## Decision
While Qmath has one maintainer:
- **Prod releases:** the GitHub environment `prod` has that maintainer as its required reviewer, with **prevent self-review off**. The approval click stays as a deliberate release gate. Deployment branches stay `main` only, and the deploy freeze still applies.
- **Destructive migrations** (`DROP`, `TRUNCATE`, a column type change, deleting a Storage bucket) still need the `destructive-migration` label and the maintainer's explicit approval of that PR. No second CODEOWNER is needed. GitHub does not let an author approve their own PR, so when the maintainer opened the PR, the maintainer adding the label is that approval.
- **Operating model (partly supersedes ADR-0027):** the team is one named person, the maintainer. ADR-0027's `prod-ops` approval is today the `prod` environment that `ops-run.yml` uses; the maintainer is its sole reviewer.
- **Break-glass:** the maintainer runs RB-01, RB-02, RB-03 and RB-06 directly. The written reason, critical alarm, audit record and post-hoc review within 2 working days stay; the review is a self-review. The 60-minute wait for a second reviewer does not apply: `prod-breakglass` has no wait timer, and the maintainer is its only deployer.
- **Branch protection on `main`:** `ci-gate` stays required; no approving review is required, because GitHub blocks approving your own PR.
- **GDPR erasure (partly supersedes the README §5.11 two-person rule):** while `admin.admins` has one active admin, the admin who created an admin-initiated erasure request may approve it themselves, but only 24 hours after the request was created. Both the request and the approval are written to `admin.audit_log` with the reason. Role and step-up checks are unchanged. This part ends by itself, with no new ADR, as soon as a second active admin exists.
- **Revert trigger:** as soon as a second maintainer joins, these rules return to a second reviewer (`prod` with prevent self-review on; a second CODEOWNER for destructive migrations; ADR-0027's two-person team, `prod-ops` reviewers and break-glass trigger, with the 60-min wait on `prod-breakglass`; one approving review on `main`), through a new ADR that supersedes this one.

## Alternatives
- **Keep the second-reviewer rule.** No release or destructive migration could ship. Rejected.
- **Drop the `prod` approval entirely.** Every merge to `main` would reach production with no pause to check freeze, timing or the dev result. Rejected.

## Consequences
- **Accepted risk:** no four-eyes check on prod releases, destructive migrations or admin-initiated erasure. The 24-hour cooling-off and the 7-day erasure grace leave time to cancel a mistaken erasure. One person's mistake can reach production.
- **Mitigations:** the CI gates (`ci.yml`, including the database job and the destructive-migration label check in `deploy.yml`), a conformance review by agents before each PR, the label as an explicit marker, expand → backfill → contract migrations, and RB-03 rollback (about 1 min).
- The code change for self-approval of erasure (24-hour check in the admin GDPR handlers and a new migration relaxing the check constraint on `admin.gdpr_erasure_requests`) is a separate PR.
- The rest of ADR-0027 (on-call hours, paging, restore drills) is unchanged.
