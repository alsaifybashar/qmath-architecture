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

Milestone 1 (the walking skeleton, [docs/plans/README.md](../plans/README.md#delivery-plan-2026-12-06)) needs steps 1–3 only. Once they are done, every PR gets web and admin preview URLs on `qmath-dev`, and every push to `main` migrates dev and runs the smoke checks.

**Check the previews:** `GET /api/<module>/v1/health` on a preview returns `200 {"status":"ok",...}` for each wired module (it also checks the database login). Send the header `x-vercel-protection-bypass` if the preview is protected. Next, `select platform.trigger_consumers();` in the dev SQL editor returns more than 0 while a queue has messages, and the Vercel logs show a 2xx from `/api/internal/consumers/<module>`.

## 1. Supabase

1. Create an organization, for example `qmath`.
2. Create the project `qmath-dev` in region **eu-central-1 (Frankfurt)** (ADR-0050). Store the database password in a password manager, then as the GitHub secret `SUPABASE_DB_PASSWORD` (step 3).
3. Note the project ref (it appears in the project URL). It becomes the GitHub variable `SUPABASE_PROJECT_REF`.
4. Create a personal access token (Account → Access tokens). It becomes the GitHub secret `SUPABASE_ACCESS_TOKEN`.
5. Leave extensions, schemas and RLS alone: migrations enable `pgmq`, `pg_cron`, `pg_net` and `pgtap` (PLT-01) and create the schemas (PLT-02).
6. Apply the migrations once from a laptop to prove they run: `pnpm exec supabase link --project-ref <ref>`, then `pnpm exec supabase db push --remote`. From then on `deploy.yml` applies them on every push to `main`.
7. Create one login role per module. The migrations create only the NOLOGIN roles `qm_<module>`, and `createModuleDb` (`packages/modules/src/db.ts`) runs `set local role qm_<module>` in every transaction. Run this in the SQL editor once per module, with a new generated password each time. Don't save the SQL anywhere:

   ```sql
   create role qm_profile_login login noinherit password '<generated>';
   grant qm_profile to qm_profile_login;
   ```

   Do this for all 11 modules (`profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`, `admin`). Each module gets the Vercel variable `<MODULE>_DATABASE_URL`, which points at the Supavisor **transaction pooler** (port 6543). Copy the host from **Connect → Transaction pooler**. Supavisor needs the user written as `<role>.<project-ref>`:

   `postgresql://qm_profile_login.<project-ref>:<password>@<pooler-host>:6543/postgres`

   Also create `qm_admin_consumer_login` the same way, granted `qm_admin_consumer` and nothing else. Web runs the admin consumer and the admin queue metrics with it (D-01), as `ADMIN_CONSUMER_DATABASE_URL`. Web never gets `ADMIN_DATABASE_URL`, because `qm_admin` can write `admin.admins`:

   ```sql
   create role qm_admin_consumer_login login noinherit password '<generated>';
   grant qm_admin_consumer to qm_admin_consumer_login;
   ```

   On a project where web still has `ADMIN_DATABASE_URL`, roll out D-01 in this order:
   1. Create the role above and set `ADMIN_CONSUMER_DATABASE_URL` on `qmath-web` before deploying the change.
   2. Deploy, then check that `POST /api/internal/consumers/admin` returns 200 and `admin_events` drains.
   3. Delete `ADMIN_DATABASE_URL` from `qmath-web`.
   4. Rotate the `qm_admin_login` password and update `ADMIN_DATABASE_URL` on `qmath-admin`.
   5. Check `admin.admins` and `admin.audit_log` for rows nobody expects.

   Leave `sslmode` out: `createModuleDb` verifies the pooler's certificate and host name against Supabase's root CA, pinned in `packages/modules/src/supabase-root-ca.ts`. An `sslmode` in the URL replaces that check, and `pg` then rejects the certificate. Turn on **Enforce SSL on incoming connections** (Database → Settings → SSL configuration), so the database also refuses an unencrypted login.
8. In **Vault**, create the secrets that let `pg_cron` wake the event consumers (`platform.trigger_consumers`). Until both exist, events wait in their queues:
   - `qmath_app_base_url`: the origin of the web deployment that runs the consumers (the dev production URL of `qmath-web`, with no trailing slash);
   - `qmath_consumer_secret`: 32 random bytes in hex, the same value as the Vercel variable `CONSUMER_SECRET`.
9. Auth settings: set the site URL, and add the redirect URLs, including the preview wildcard `https://qmath-web-*-<team-slug>.vercel.app/**` and the admin preview equivalent. Turn on TOTP MFA (admin routes need `aal2`). When PLT-05 ships, it records the custom access-token hook and the providers here.
10. **Premium reader token** (`CONTENT_PREMIUM_READ_TOKEN`). The `/content/v1/premium/*` route reads premium lessons from the private bucket `content-premium` after the entitlement cookie check. It uses a JWT for the role `qm_content_premium_reader`, which can read that bucket and nothing else (migration `20261222100000_content_premium_bucket.sql`). The Storage S3 key and `service_role` never appear in a request path. The project signs JWTs with asymmetric keys (`@qmath/authz` verifies ES256/RS256 against the JWKS), so mint the token with a signing key you import:
    1. On a trusted machine, in an empty directory outside the repository: `pnpm exec supabase gen signing-key --algorithm ES256 > premium-reader-key.json`. The file is a JWK that includes the private part `d`.
    2. Go to Dashboard → Project settings → JWT Keys → **Create standby key** → import an existing private key, and paste the JWK. Do not rotate to it: Auth keeps signing user tokens with the current key. Wait 20 minutes for the JWKS cache to update.
    3. Mint a token valid for one year. Run this from `packages/authz`, where `jose` is installed:

       ```sh
       KEY_FILE=/path/to/premium-reader-key.json node --input-type=module -e '
       import { importJWK, SignJWT } from "jose";
       import { readFileSync } from "node:fs";
       const { key_ops, ...jwk } = [JSON.parse(readFileSync(process.env.KEY_FILE, "utf8"))].flat()[0];
       console.log(await new SignJWT({ role: "qm_content_premium_reader" })
         .setProtectedHeader({ alg: "ES256", kid: jwk.kid, typ: "JWT" })
         .setAudience("qm-content-premium").setIssuedAt().setExpirationTime("365d")
         .sign(await importJWK(jwk, "ES256")));'
       ```

       The audience `qm-content-premium` means no `/api` route accepts the token: those routes require `authenticated`.
    4. Check it: `curl -s "$NEXT_PUBLIC_SUPABASE_URL/storage/v1/object/authenticated/content-premium/x" -H "authorization: Bearer <token>" -H "apikey: $SUPABASE_ANON_KEY"`.
       - `"Object not found"` means Storage accepted the token.
       - `"AccessDenied"` or a `jwt` error means Storage did not accept the standby key. Then rotate to the imported key under JWT Keys. Signed-in users stay signed in, and the old key stays trusted.
    5. Delete `premium-reader-key.json`; rotation never reuses a key. Set `CONTENT_PREMIUM_READ_TOKEN` in `qmath-web` for Production and Preview (step 2.6), then redeploy. While the token is missing, malformed or expired, premium lessons and the content health route answer `503 DEPENDENCY_UNAVAILABLE`. The log line gives the reason but never the token.
    6. Put the token's expiry date in the calendar. **Rotate** a month before it: repeat steps 1–5 with a new key, and once the new token is live, revoke the previous imported key. **If the token leaks**, revoke its key at once; premium lessons answer 503 until a new token is set.
    7. **Once per project, after the first deploy of this change:** move premium bundles published before it out of the public bucket. Use the Storage S3 key (Storage → S3 Configuration), from an operator machine only, never from the app:

       ```sh
       export AWS_ACCESS_KEY_ID=<key id> AWS_SECRET_ACCESS_KEY=<secret> AWS_DEFAULT_REGION=eu-central-1
       S3=https://<project-ref>.storage.supabase.co/storage/v1/s3
       aws s3 cp --recursive s3://content-published/premium/ ./premium/ --endpoint-url $S3
       aws s3 cp --recursive ./premium/ s3://content-premium/ --content-type application/json --endpoint-url $S3
       aws s3 ls --recursive s3://content-premium/ --endpoint-url $S3   # the same keys, without premium/
       aws s3 rm --recursive s3://content-published/premium/ --endpoint-url $S3
       rm -r ./premium
       ```

       Until the copy runs, already published premium lessons answer 404, and new publishes go straight to `content-premium`.
11. Wait to create `qmath-prod` until launch preparation. It uses the same steps, a separate GitHub environment, and the Pro plan.

**Cost:** Free plan while there is only dev. Free projects pause after a week without activity, and there are no daily backups. Pro costs USD 25/month per organization, which includes USD 10 of compute credit (one small instance), plus about USD 10/month for each additional project. Set the spend cap on.

## 2. Vercel

1. Create a team. Commercial use needs Pro, which is USD 20/month per member seat; Hobby is for non-commercial use only.
2. Import this GitHub repository twice:
   - `qmath-web` with root directory `apps/web`
   - `qmath-admin` with root directory `apps/admin`

   Both use the Next.js framework preset, and pnpm installs from the repository root. Import a third project, `qmath-grader`, with root directory `services/grader` (Python, `api/grade.py`). Its only variables are `GRADER_SECRET` and `QMATH_PROBLEM_BASE_URL`.
3. In each project, check that **Settings → Functions → Region** is `fra1` (Frankfurt). `vercel.json` (PLT-04) also pins it.
4. Turn on **Spend Management** with a hard limit (PLT-07 documents the amount).
5. Create a team access token. It becomes the GitHub secret `VERCEL_TOKEN`. Note the team ID and both project IDs for step 3.
6. Set the environment variables for **Production** and **Preview**. Both point at `qmath-dev` until `qmath-prod` exists. A module whose variables are missing answers its health route with `503 DEPENDENCY_UNAVAILABLE` ("Configuration is incomplete") but does not fail the build, so the later rows can wait.

   | Project | Variable | Value | When |
   |---|---|---|---|
   | web, admin | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY` | from the Supabase API settings | now |
   | web | `<MODULE>_DATABASE_URL` for the 10 student modules, plus `ADMIN_CONSUMER_DATABASE_URL` (the admin consumer runs in web). Delete `ADMIN_DATABASE_URL` from web | step 1.7 | now |
   | admin | `ADMIN_DATABASE_URL`, `PROFILE_DATABASE_URL`, `CONTENT_DATABASE_URL`, `BILLING_DATABASE_URL`, `TUTOR_DATABASE_URL` | step 1.7 | now |
   | web | `CONSUMER_SECRET` | the same value as Vault `qmath_consumer_secret` | now |
   | web | `APP_BASE_URL` | the public origin of `qmath-web` | now |
   | web | `GRADER_URL`, `GRADER_SECRET` | the `qmath-grader` origin, and the same value as that project's `GRADER_SECRET` | now |
   | web | `AUTH_PROVIDERS` | the social sign-in providers to offer: a comma-separated list of `google`, `azure` and `apple`. List only providers enabled in Supabase Auth; unset means email and password only | with social sign-in |
   | web | `CONTENT_ENTITLEMENT_KEYS`, `BILLING_PLANS` | the content and billing modules define the formats | now |
   | web | `CONTENT_PREMIUM_READ_TOKEN` | the premium reader token, step 1.10 (rotate yearly) | now |
   | admin | `ADMIN_APP_ORIGINS` | the admin origins, comma-separated | now |
   | admin | `CRON_SECRET` | random; Vercel Cron sends it to `/api/internal/jobs/audit-export` | now |
   | web, admin | `QMATH_CSP_REPORT_ONLY` | `true` for the first previews, then remove | now |
   | web, admin | `QMATH_PROBLEM_BASE_URL` | the problem-type base URL | optional |
   | web, admin | `SENTRY_DSN` | step 4 | Sentry |
   | web, admin | `AWS_ROLE_ARN`, `AWS_REGION=eu-north-1`, `AUDIT_BUCKET` (web's erasure ledger job writes to it) | step 5 | AWS |
   | web | `RESEND_API_KEY`, `NOTIFICATIONS_EMAIL_FROM`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET`, `OPS_ALERT_EMAIL` | Resend | later |
   | web | `RESEND_WEBHOOK_SECRET` | the `whsec_...` signing secret of the Resend webhook to `/api/notifications/v1/webhooks/resend`, subscribed to `email.bounced` and `email.complained` only | Resend |

   Secrets that rotate (`CONSUMER_SECRET`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET`) also accept a `*_PREVIOUS` value during rotation. A task that adds a variable adds it to this table in its PR.
7. **Deployment Protection:** leave Vercel Authentication on for previews. Create a **Protection Bypass for Automation** secret; it becomes the GitHub secret `VERCEL_AUTOMATION_BYPASS_SECRET`, which the `deploy.yml` smoke checks use.

**Cost:** about USD 20/month for one seat on Pro. Usage beyond the included allowance stays within the spend limit.

## 3. GitHub

1. Create the environment `dev`, deployable from `main` only.
2. Create the environment `prod`: required reviewer = the maintainer (you), **prevent self-review** off (ADR-0048), deployment branches = `main` only. It stays unused until launch.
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
   | Secret | `VERCEL_AUTOMATION_BYPASS_SECRET` | step 2.7 (optional, for smoke checks on protected deployments) |

4. Branch protection on `main`: require the `ci-gate` check. No required approving review while there is one maintainer, because GitHub blocks approving your own PR (ADR-0048).
5. Leave the repository variable `PROD_DEPLOY_ENABLED` unset until `qmath-prod` exists; `deploy.yml` then skips prod.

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
| Factory (Claude API, ADR-0041 cap) | up to 100 |

If dev needs daily backups or must not pause, moving Supabase to Pro adds USD 25.
