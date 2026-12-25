# ADR-0054: The only active admin may approve their own content

- **Status:** Accepted (2026-12-25). Decided by the maintainer. Partly supersedes the README §5.2 rule "reviewer ≠ author". It extends the single-maintainer approvals of [ADR-0048](ADR-0048-single-maintainer-approvals.md), which did not cover content.
- **Sources:** README §5.2; api.md §4.11; ADR-0048; [authoring-guide.md](../../operations/authoring-guide.md) §4.

## Context
- The CMS refuses an approval when the reviewer is the author of the version.
- The maintainer is the only active admin, so nothing they write can be approved or published.

## Decision
1. While `admin.admins` has exactly one active admin (`disabled_at` is null), that admin may approve a version they saved themselves. They still need the role `cms-reviewer` (or `admin-super`) and, in the console, a fresh code.
2. There is **no waiting period**. ADR-0048 waits 24 hours before an erasure because an erasure cannot be undone. Content can be unpublished or replaced.
3. The exception ends by itself, with no new ADR, as soon as a second admin is active, whatever that admin's roles. Self-approval then returns `403` again. Versions already approved stay approved.
4. The admin module answers whether the caller is the only active admin, through its exported interface. Content never reads the `admin` schema. If the check fails, the approval is refused.
5. The approval is marked: `content.item_versions.self_approved` is true exactly when the reviewer is the author, which the database enforces, and the outcome row in `admin.audit_log` gives the self-approval as its reason.

## Alternatives
- **Keep the rule and add a second admin.** Nobody else is available today. Rejected.
- **A 24-hour wait, as for erasure.** It delays each correction and adds no second pair of eyes. Rejected.
- **Drop the rule for everyone.** It would also remove the check once there are two people. Rejected.

## Consequences
- **Accepted risk:** nobody else checks the maths. A wrong answer key or solution can reach students. The author works through the reviewer's checklist (authoring-guide §5) before approving.
- `self_approved` shows which versions had no second reader, so they can be reviewed later.
- A second active admin without `cms-reviewer` ends the exception, and then nobody can approve the maintainer's versions. Give the second admin that role together with `cms-editor`.
- Two known limits, both accepted:
  - The check runs just before the approval, without a lock on `admin.admins`. An admin added in the same moment does not stop an approval already under way. It is still marked.
  - `self_approved` looks at who saved the item version. If one admin attaches a question that another wrote, the writer can approve that item and it is not marked. This needs two admins and existed before this ADR.
