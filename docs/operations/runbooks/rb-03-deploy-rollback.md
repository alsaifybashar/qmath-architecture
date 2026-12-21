# RB-03 Deploy and Vercel instant rollback

Break-glass runbook (README §14.3). Its catalogue entry is in [README.md](README.md). Workflow: [`.github/workflows/deploy.yml`](../../../.github/workflows/deploy.yml) (README §14.1, §14.2, ADR-0043, ADR-0040).

## How a deploy works

Every push to `main` runs `deploy.yml`:

1. **dev:** link `qmath-dev`, check pending migrations for the `destructive-migration` label, `supabase db push`, wait until the Vercel deployment of the commit is `READY` (web and admin), then run the read-only smoke checks.
2. **gate:** skips prod, without an approval request, when `DEPLOY_FREEZE` is `true` or `PROD_DEPLOY_ENABLED` is not `true`.
3. **prod:** waits for approval in the GitHub environment `prod` (the maintainer as reviewer, prevent self-review off, `main` only; ADR-0048). After approval it re-checks the freeze flag and that the commit is still the head of `main`, then in this order:
   1. `supabase db push` to `qmath-prod`;
   2. `vercel promote` of the production deployment of the commit, for `qmath-web` and `qmath-admin`;
   3. read-only smoke checks on `PROD_WEB_URL` (the admin app is checked by hand: launch checklist row 1.8).
4. If a step fails after the promotion started, the workflow runs `vercel rollback` to the production deployment that was live before (step 1 of the actions below). The migration stays.

Migrations run before the app that needs them and follow expand → backfill → contract, so the previous app version works on the new schema. That is why a rollback never touches the database.

**Destructive migrations.** A pending migration that contains `DROP`, `TRUNCATE` or a column type change fails both the dev and the prod job unless the pull request that added it carries the label `destructive-migration` (the maintainer explicitly approves it, README §14.2, ADR-0048). Comments and `GRANT`/`REVOKE` lines are ignored. Contract steps (dropping the old column) come in a later release than the code that stopped using it.

**Superseded runs.** An approval request for an old commit fails with "superseded" once a newer commit reaches `main`. Approve the newer run.

## Deploy freeze

Prod deploys are frozen during exam-deadline clusters (PB-01) and declared incidents (PB-02).

- Freeze: set the repository variable `DEPLOY_FREEZE` to `true` (Settings → Secrets and variables → Actions → Variables). Dev keeps deploying. A prod run that is already waiting for approval fails when approved.
- Release: set it to `false` or delete it, then run the `deploy` workflow on `main` (**Run workflow**) to promote the current head.
- A hotfix during a freeze needs the owner to lift the flag. The change of the variable is the audit record; add it to the incident log.

## RB-03 Vercel instant rollback

- **Trigger:** error-rate spike in Sentry after a deploy; the deploy workflow's smoke test failed or its automatic rollback failed; a broken user journey reported.
- **Diagnosis:** compare the current production deployment with the previous one (Vercel → project → Deployments, Sentry release tag). Look at the `deploy` run for the commit: did a migration ship with it? Did it roll back already?
- **Actions:**
  1. **Roll back each affected project** (`qmath-web`, `qmath-admin`; about 1 min). Either Vercel dashboard → project → Deployments → the previous production deployment → **Instant Rollback**, or `npx vercel rollback <deployment-url-or-id> --scope <team> --project <name>`. Instant rollback restores the previous deployment's own build and environment variables, it does not rebuild.
  2. **Freeze prod** (`DEPLOY_FREEZE=true`) so nothing promotes over the rollback. Vercel itself stops auto-assigning production domains while a rollback is active.
  3. **Migrations are left in place.** They are backward compatible by rule (expand → backfill → contract), so the old deployment runs on the new schema. If one is not, ship a forward fix migration through the normal pipeline. Never restore the database to undo a schema change (README §14.2). Only data damage goes to RB-01.
  4. Open the incident (PB-02) for SEV1 or SEV2. Record the break-glass reason (ADR-0048).
  5. Fix on `main`, then release the freeze and promote the fixed deployment: run the `deploy` workflow and approve `prod`, or **Promote** in the Vercel dashboard (also clears the rollback state).
- **Rollback of the rollback:** promote the newer deployment again (step 5).
- **Escalation:** owner → backup. Vercel support only if rollback itself fails.
- **Rehearsal:** quarterly (README §14.4). Roll back on `qmath-dev`'s project first, check the smoke paths, promote forward again, and write down the minutes it took.

## Configuration

A human sets these once (CLAUDE.md §2.11; see also [platform-setup.md](../platform-setup.md)). Never commit values.

| Where | Kind | Name | Meaning |
|---|---|---|---|
| Repository | Variable | `DEPLOY_FREEZE` | `true` blocks prod |
| Repository | Variable | `PROD_DEPLOY_ENABLED` | `true` once `qmath-prod` exists; until then no approval is requested |
| Repository | Variable | `VERCEL_DEV_TARGET` | Vercel environment of the dev deployment. Default `production`, which is right while the Vercel Production variables point at `qmath-dev`. Once prod exists, create a Vercel custom environment `dev` that tracks `main` and set this to its slug |
| Repository | Variable | `SMOKE_WEB_PATHS`, `SMOKE_ADMIN_PATHS` | Optional, space separated, default `/en` and `/`. Add `/api/<module>/v1/health` paths as modules ship. A response of 200–399 passes |
| `dev` and `prod` environments | Variables | `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_ADMIN` | Project refs and IDs (`prod` uses the `qmath-prod` ref) |
| `dev` and `prod` environments | Secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `VERCEL_TOKEN` | `SUPABASE_DB_PASSWORD` is per project |
| `dev` and `prod` environments | Secret | `VERCEL_AUTOMATION_BYPASS_SECRET` | Optional. Sent as `x-vercel-protection-bypass` when Deployment Protection is on |
| `prod` environment | Variables | `PROD_WEB_URL` | Production origin of `qmath-web` for the smoke checks |
| GitHub environment `prod` | Protection | | Required reviewer the maintainer, prevent self-review off (ADR-0048), deployment branches `main` only |
| Vercel projects | Setting | Production environment → **Auto-assign Custom Production Domains** off | A push to `main` builds a production deployment that stays staged until the workflow promotes it |

If the admin app's Vercel Firewall IP allowlist blocks the GitHub runner, the admin smoke check fails. Exempt it for the bypass header, or set `SMOKE_ADMIN_PATHS` to a path the allowlist leaves open.
