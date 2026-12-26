# ADR-0057: Fewer Vercel builds

- **Status:** Accepted (2026-12-26). Decided by the maintainer. Partly supersedes [ADR-0043](ADR-0043-managed-platform-vercel-supabase.md): only "previews per PR".
- **Sources:** CLAUDE.md §3; README §14.1; [ADR-0056](ADR-0056-development-loop-merges.md).

## Context
- Builds were USD 19.49 of the USD 20.11 of on-demand Vercel usage in the week to 2026-12-26.
- Of the last 100 deployments, 58 were built for branches other than `main`. The e2e tests build the apps on GitHub and do not use the previews.
- The grader is not in the pnpm workspace and was rebuilt on almost every push.

## Decision
1. Vercel does not deploy the branches `agent/*` and `loop/*` (`git.deploymentEnabled` in each `vercel.json`). Other branches keep their preview.
2. The dev project `qmath-grader` builds only when `services/grader` changed since its last deployment. This is a project setting, not `vercel.json`, so production releases never skip the grader.

## Alternatives
- **No previews at all.** Saves a little more, but the maintainer loses the link for their own branches.
- **Skip web and admin on `main` for unrelated commits.** `deploy.yml` waits for those deployments and may read a skipped one as a failure. Left for later.

## Consequences
- A build problem that appears only on Vercel shows on `main`, in dev, instead of on the PR. The production release is still manual (ADR-0052).
- To get a preview of a loop branch, push the same commit to a branch with another name.
