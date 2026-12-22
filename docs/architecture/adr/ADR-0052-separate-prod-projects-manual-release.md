# ADR-0052: Separate production Vercel projects and a manual release

- **Status:** Accepted (2026-12-22). Decided by the maintainer. Partly supersedes [ADR-0048](ADR-0048-single-maintainer-approvals.md): the bullet "Prod releases", and in "Operating model" and "Break-glass" the `prod` reviewer and the separate `prod-breakglass` environment. Also supersedes the two delivery bullets of [ADR-0043](ADR-0043-managed-platform-vercel-supabase.md) that let the Git integration deploy prod from `main` and put an approval on promotion. The rest of both ADRs is unchanged.
- **Sources:** ADR-0043, ADR-0048; README §2, §14.1; CLAUDE.md §3; [RB-03](../../operations/runbooks/rb-03-deploy-rollback.md); [GitHub deployment protection rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments); [Vercel staged production deployments](https://vercel.com/docs/deployments/promoting-a-deployment).

## Context
- ADR-0048 makes the maintainer the required reviewer of the GitHub environment `prod`. GitHub offers required reviewers on a private repository only with Enterprise; on Free, Pro and Team they exist for public repositories only. This repository is private, so the approval cannot be set up, and every push to `main` would have reached production once prod was switched on.
- The Vercel projects `qmath-web`, `qmath-admin` and `qmath-grader` run dev: their Production environment holds `qmath-dev` values, and every push to `main` builds them.

## Decision
1. **Production has its own Vercel projects:** `qmath-web-prod`, `qmath-admin-prod` and `qmath-grader-prod`. The three existing projects stay dev, unchanged.
2. **The production projects have no Git connection.** A push cannot build them. (`git.deploymentEnabled` in `vercel.json` is not usable for this: dev and prod share the file.) The `deploy` workflow builds them with the Vercel CLI and promotes the builds.
3. **A release is a manual run** of the `deploy` workflow on `main` with `release to prod` typed into `confirm_prod`. A push, a run with the field empty, and a re-run of an earlier run never touch production. This confirmation replaces the approval.
4. **Order of a release:** the dev job of the same run passes for the commit; the freeze flag and the head of `main` are checked again; destructive-migration check; migrations on `qmath-prod`; builds; promotion; read-only smoke checks; automatic rollback if anything fails after promotion starts. `DEPLOY_FREEZE` and `PROD_DEPLOY_ENABLED` still block a release.
5. **The GitHub environment `prod` stays**, limited to the branch `main`. It holds the prod secrets and variables.
6. **`ops-run`** is already manual, so starting it is the approval. Break-glass uses the environment `prod` too; the written reason, the audit issue and the review stay.

## Alternatives
- **Pay for GitHub Enterprise, or make the repository public.** Either brings required reviewers back. Not chosen for one maintainer.
- **One set of Vercel projects with a custom `dev` environment.** Needs every dev variable moved and old dev builds deleted, and one wrong setting mixes the two databases. Rejected.
- **Connect the production projects to Git with the Ignored Build Step set to skip.** Leaves a setting that, once changed, builds production on every push. Rejected.

## Consequences
- **Accepted risk:** anyone, or any agent, with write access to the repository or with the maintainer's token can start a release or an `ops-run` action. No second click stops them. Mitigations: `main` only, the typed confirmation, the dev job of the same run, the destructive-migration label, the freeze flag and RB-03. Agents start a release only when the maintainer asks for that release.
- **Accepted risk:** the Vercel and Supabase tokens in the GitHub environment `dev` belong to the same team and account as production, so they can reach the production projects. `dev` must therefore be limited to the branch `main` as well.
- Production has its own firewall rules, domains, cron jobs and variables, and each setting is made twice.
- The AWS trust of the prod roles names the new projects (`ops/aws/vercel-oidc-trust-prod-*.json`), so the dev projects cannot assume them.
- **Revert trigger:** when required reviewers become available, or a second maintainer joins, a new ADR brings the approval back (ADR-0048, "Revert trigger").
