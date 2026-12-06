# Platform setup (accounts and dashboard settings)

This page records the platform settings that can't be code (CLAUDE.md §2.11, README §14). A human does every step: agents have no access to these consoles. Tick each step off in the PR that records it. Never commit keys, tokens or project passwords; they go into GitHub secrets or Vercel environment variables.

Prices are list prices as of 2026-12. Check them at sign-up.

## Order

| Step | Needed by | Account |
|---|---|---|
| 1 | PLT-01 dev deploys, PLT-09 | Supabase org and `qmath-dev` |
| 2 | PLT-04 previews, PLT-09 | Vercel team, projects `qmath-web` and `qmath-admin` |
| 3 | PLT-09 | GitHub environments, variables and secrets |
| 4 | PLT-07 | Sentry (EU) |
| 5 | PLT-06, TUT, PLT-08 | AWS account for Bedrock and the off-site bucket ([bedrock-account-setup.md](bedrock-account-setup.md)) |
| Later | BIL, NTF, PLT-05 social sign-in, launch | Stripe, Resend, Google/Microsoft/Apple OAuth apps, PostHog EU, `qmath-prod`, domain |

Milestone 1 (the walking skeleton, [docs/plans/README.md](../plans/README.md#delivery-plan-2026-12-06)) needs steps 1–3 only.

## 1. Supabase

1. Create an organization, for example `qmath`.
2. Create the project `qmath-dev` in region **eu-north-1 (Stockholm)**. Store the database password in a password manager, then as the GitHub secret `SUPABASE_DB_PASSWORD` (step 3).
3. Note the project ref (it appears in the project URL). It becomes the GitHub variable `SUPABASE_PROJECT_REF`.
4. Create a personal access token (Account → Access tokens). It becomes the GitHub secret `SUPABASE_ACCESS_TOKEN`.
5. Leave extensions, schemas and RLS alone: migrations enable `pgmq`, `pg_cron`, `pg_net` and `pgtap` (PLT-01) and create the schemas (PLT-02).
6. Auth settings that live in the dashboard are recorded here by PLT-05 when it ships: site URL and redirect URLs, the custom access-token hook, TOTP MFA, and the providers.
7. Wait to create `qmath-prod` until launch preparation. It uses the same steps, a separate GitHub environment, and the Pro plan.

**Cost:** Free plan while there is only dev. Free projects pause after a week without activity, and there are no daily backups. Pro costs USD 25/month per organization, which includes USD 10 of compute credit (one small instance), plus about USD 10/month for each additional project. Set the spend cap on.

## 2. Vercel

1. Create a team. Commercial use needs Pro, which is USD 20/month per member seat; Hobby is for non-commercial use only.
2. Import this GitHub repository twice:
   - `qmath-web` with root directory `apps/web`
   - `qmath-admin` with root directory `apps/admin`

   Both use the Next.js framework preset, and pnpm installs from the repository root.
3. In each project, check that **Settings → Functions → Region** is `arn1` (Stockholm). `vercel.json` (PLT-04) also pins it.
4. Turn on **Spend Management** with a hard limit (PLT-07 documents the amount).
5. Create a team access token. It becomes the GitHub secret `VERCEL_TOKEN`. Note the team ID and both project IDs for step 3.
6. Environment variables (Supabase URL and anon key, and later Sentry DSN and OIDC role ARNs) are set per environment in each project. The task that introduces each variable lists it in its PR.

**Cost:** about USD 20/month for one seat on Pro. Usage beyond the included allowance stays within the spend limit.

## 3. GitHub

1. Create the environment `dev`, deployable from `main` only.
2. Create the environment `prod`: required reviewers = 1, **prevent self-review** on, deployment branches = `main` only. It stays unused until launch.
3. In the `dev` environment, add these. PLT-09 reads exactly these names:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `SUPABASE_PROJECT_REF` | project ref of `qmath-dev` |
   | Variable | `VERCEL_ORG_ID` | Vercel team ID |
   | Variable | `VERCEL_PROJECT_ID_WEB` | project ID of `qmath-web` |
   | Variable | `VERCEL_PROJECT_ID_ADMIN` | project ID of `qmath-admin` |
   | Secret | `SUPABASE_ACCESS_TOKEN` | Supabase personal access token |
   | Secret | `SUPABASE_DB_PASSWORD` | `qmath-dev` database password |
   | Secret | `VERCEL_TOKEN` | Vercel team token |

4. Branch protection on `main`: require the `ci-gate` check and one approving review.

**Cost:** USD 0 at current usage.

## 4. Sentry

1. Create an organization with data storage in the **EU** region. The region can't be changed later.
2. Create the projects `qmath-web` and `qmath-admin`. PLT-07 wires the DSNs in as Vercel environment variables.

**Cost:** the free Developer plan covers development.

## 5. AWS (Bedrock and off-site storage)

Follow [bedrock-account-setup.md](bedrock-account-setup.md). Milestone 1 doesn't need it; PLT-06, the tutor and backups do.

**Cost:** pay per token and per GB stored. About USD 0 until the tutor runs. Set an AWS Budget alarm when you create the account.

## Monthly cost for Milestone 1

| Item | USD/month |
|---|---|
| Supabase (Free, dev only) | 0 |
| Vercel Pro, 1 seat | 20 |
| GitHub, Sentry Developer, AWS (idle) | 0 |
| **Platform total** | **about 20** |
| Factory (Claude API, ADR-0041 cap) | up to 300 |

If dev needs daily backups or must not pause, moving Supabase to Pro adds USD 25.
