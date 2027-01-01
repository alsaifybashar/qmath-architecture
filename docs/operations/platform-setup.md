# Platform setup (accounts and dashboard settings)

This page records the platform settings that can't be code (CLAUDE.md §2.11, README §14). Agents may change Vercel, Supabase and GitHub settings with the maintainer's OK before each change to a live system. The maintainer does payments, account creation, secret values and prod releases (decided 2026-12-22). Agents never read or print a secret value. Tick each step off in the PR that records it. Never commit keys, tokens or project passwords; they go into GitHub secrets or Vercel environment variables.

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

Milestone 1 (the walking skeleton, [docs/plans/README.md](../plans/README.md#delivery-plan-2026-12-06)) needs steps 1–3 only. Once they are done, every PR gets web and admin preview URLs on `qmath-dev` (except on `agent/*` and `loop/*` branches, ADR-0057), and every push to `main` migrates dev and runs the smoke checks.

**Check the previews:** `GET /api/<module>/v1/health` on a preview returns `200 {"status":"ok",...}` for each wired module (it also checks the database login). Send the header `x-vercel-protection-bypass` if the preview is protected. Next, `select platform.trigger_consumers();` in the dev SQL editor returns more than 0 while a queue has messages, and the Vercel logs show a 2xx from `/api/internal/consumers/<module>`.

## 1. Supabase

**If dev is paused:** Supabase can pause a Free project after about a week of low activity, and emails first. The `deploy` dev job then fails, which also blocks a release. Open `qmath-dev` in the dashboard, click **Resume project**, wait until it is healthy, and run `deploy` again. The data and settings stay.

1. Create an organization on the **Free** plan for dev, `qmath-free`. Prod gets its own Pro organization (6.1, ADR-0053).
2. Create the project `qmath-dev` in region **eu-central-1 (Frankfurt)** (ADR-0050). Store the database password in a password manager, then as the GitHub secret `SUPABASE_DB_PASSWORD` (step 3).
3. Note the project ref (it appears in the project URL). It becomes the GitHub variable `SUPABASE_PROJECT_REF`.
4. Create a personal access token (Account → Access tokens). It becomes the GitHub secret `SUPABASE_ACCESS_TOKEN`. A token limited to one organization works only for the projects in it.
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
9. Auth settings: set the site URL, and add the redirect URLs, including the preview wildcard `https://qmath-web-*-<team-slug>.vercel.app/**` and the admin preview equivalent. Turn on TOTP MFA (admin routes need `aal2`). The Auth hooks and social providers for student accounts are in [section 7](#7-student-accounts).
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
11. Create `qmath-prod` at launch preparation, following [section 6](#6-create-production).

**Cost:** dev stays on the Free plan in its own organization (ADR-0053). Free projects can pause after about a week of low activity, and there are no daily backups. Prod is on Pro. It costs USD 25/month per organization, which includes USD 10 of compute credit (one small instance), plus about USD 10/month for each additional project. Set the spend cap on in the Pro organization.

## 2. Vercel

1. Create a team. Commercial use needs Pro, which is USD 20/month per member seat; Hobby is for non-commercial use only.
2. Import this GitHub repository twice:
   - `qmath-web` with root directory `apps/web`
   - `qmath-admin` with root directory `apps/admin`

   Both use the Next.js framework preset, and pnpm installs from the repository root. Import a third project, `qmath-grader`, with root directory `services/grader` (Python, `api/grade.py`). Its only variables are `GRADER_SECRET` and `QMATH_PROBLEM_BASE_URL`.

   In `qmath-grader` only, set **Settings → Git → Ignored Build Step** to this command, so the grader builds only when `services/grader` changed since its last deployment (ADR-0057). Exit code 0 skips the build:

   ```sh
   [ -n "$VERCEL_GIT_PREVIOUS_SHA" ] && git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . || exit 1
   ```

   After you change one of its environment variables, redeploy it by hand.
3. In each project, check that **Settings → Functions → Region** is `fra1` (Frankfurt). `vercel.json` (PLT-04) also pins it.
4. Turn on **Spend Management** with a hard limit (PLT-07 documents the amount).
5. Create a team access token. It becomes the GitHub secret `VERCEL_TOKEN`. Note the team ID and both project IDs for step 3.
6. Set the environment variables for **Production** and **Preview**. Both point at `qmath-dev`: these three projects are dev. Production has its own projects ([section 6](#6-create-production)). A module whose variables are missing answers its health route with `503 DEPENDENCY_UNAVAILABLE` ("Configuration is incomplete") but does not fail the build, so the later rows can wait.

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
   | web, admin | `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY` | Storage → S3 Configuration → **New access key**; the endpoint is `https://<project-ref>.storage.supabase.co/storage/v1/s3`. Web needs them for publish jobs, GDPR exports and exam artifacts; admin for CMS assets and `client.json`. The key reaches every bucket | now |
   | web, admin | `SUPABASE_S3_REGION` | defaults to `eu-central-1` | optional |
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
2. The environment `prod` comes with production (step 6.4). It has no required reviewer: GitHub offers none for this private repository, so a release is a manual, confirmed run (ADR-0052).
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
5. Leave the repository variable `PROD_DEPLOY_ENABLED` unset until step 6.6; a release fails at the gate without it.

**Cost:** USD 0 at current usage.

## 4. Sentry

1. Create an organization with data storage in the **EU** region. The region can't be changed later.
2. Create the projects `qmath-web` and `qmath-admin`. PLT-07 wires the DSNs in as Vercel environment variables.

**Cost:** the free Developer plan covers development.

## 5. AWS (Bedrock and off-site storage)

Follow [bedrock-account-setup.md](bedrock-account-setup.md). Milestone 1 doesn't need it; PLT-06, the tutor and backups do.

**Cost:** pay per token and per GB stored. About USD 0 until the tutor runs. Set an AWS Budget alarm when you create the account.

## 6. Create production

Production has its own Supabase project and its own three Vercel projects. The projects from section 2 stay dev and don't change. A push to `main` never touches production: a release is a manual run of `deploy.yml` (ADR-0052, [RB-03](runbooks/rb-03-deploy-rollback.md)). Facts were checked on 2026-12-22; **unverified** marks what the documentation does not settle.

**Who:** *agent* = the driver session, after the maintainer's OK for that step. *You* = the maintainer. Only you type secret values, in a dashboard or your own terminal.

**Before you start:** merge the branch `ci/manual-prod-release`. Use **bash** (the commands fail in zsh) and Vercel CLI 69 or later, logged in to the team. Do the steps in order; until 6.6, students can't reach anything.

### 6.1 Supabase `qmath-prod`

| # | Who | Do | Good | Undo |
|---|---|---|---|---|
| 1 | You (payment) | Use an organization of its own for prod, not `qmath-free`: Organization → Billing → **Pro**. Leave the **Spend Cap** on (Billing → Cost Control) | Plan is Pro, spend cap on. Dev is not in this organization (ADR-0053) | Downgrade on the same page |
| 2 | You (database password) | Dashboard → New project: `qmath-prod`, region **Central EU (Frankfurt), `eu-central-1`**. Generate the password into the password manager | Project is healthy and its region is `eu-central-1`. The region can't be changed later | Delete the project while it is empty |
| 3 | You (uses the password) | In a clean, up-to-date checkout of `main`: `pnpm exec supabase login`, then `pnpm exec supabase db push --remote=<prod-ref> --dry-run`, then the same without `--dry-run`. The ref in the command avoids changing the checkout's linked project | The dry run lists every file in `supabase/migrations/`; a second dry run lists none | Delete the project and repeat step 2. Never edit a migration |
| 4 | Agent | Database → Settings → SSL configuration → **Enforce SSL on incoming connections**, or `pnpm exec supabase ssl-enforcement update --remote=<prod-ref> --enable-db-ssl-enforcement` | The setting shows on | The same command with `--disable-db-ssl-enforcement` |
| 5 | You (token) | Auth settings: the command below | The printed values match the command | Send the old values the same way |
| 6 | Agent | Database → Backups | A daily backup is listed within 24 h; Pro keeps 7 days. Backups don't store the passwords of custom roles: after a restore, set the `qm_*_login` passwords again | — |
| 7 | Agent | `curl -s https://<prod-ref>.supabase.co/auth/v1/.well-known/jwks.json` | `keys` has at least one `ES256` or `RS256` key. If it is empty, move the project to asymmetric signing keys (Project settings → JWT Keys) before anyone signs up | — |

Step 5 matches `supabase/config.toml` and adds leaked-password protection (Pro only). Don't use `supabase config push`: the file's site URL is `127.0.0.1`. The command shows the live origins (6.7).

```sh
read -rs SUPABASE_ACCESS_TOKEN; PROD_REF=<prod-ref>
curl -fsS -X PATCH "https://api.supabase.com/v1/projects/$PROD_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' -d '{
  "site_url": "https://app.formla.se",
  "uri_allow_list": "https://app.formla.se/**,https://admin.formla.se/**",
  "jwt_exp": 3600, "disable_signup": false, "external_anonymous_users_enabled": false,
  "external_email_enabled": true, "mailer_autoconfirm": false,
  "password_min_length": 12, "password_hibp_enabled": true,
  "mfa_totp_enroll_enabled": true, "mfa_totp_verify_enabled": true,
  "hook_custom_access_token_enabled": true,
  "hook_custom_access_token_uri": "pg-functions://postgres/profile/access_token_hook"
}' | jq '{site_url, uri_allow_list, jwt_exp, disable_signup, external_anonymous_users_enabled, external_email_enabled, mailer_autoconfirm, password_min_length, password_hibp_enabled, mfa_totp_enroll_enabled, mfa_totp_verify_enabled, hook_custom_access_token_enabled, hook_custom_access_token_uri}'
```

No preview wildcard goes on `qmath-prod`: previews use `qmath-dev`. Supabase's built-in mail reaches only members of the Supabase organization, at 2 messages an hour. That is enough for your own admin account in 6.6. Other people need Resend as custom SMTP first (launch checklist 2.8).

### 6.2 Vercel projects

**Agent.** The projects get no Git connection, so nothing builds in them until a release does.

```sh
S=qmath                                  # team slug
make() { # name root-directory framework
  jq -n --arg n "$1" --arg r "$2" --argjson f "$3" '{name: $n, rootDirectory: $r, framework: $f, serverlessFunctionRegion: "fra1", ssoProtection: {deploymentType: "preview"}}' |
    vercel api "/v11/projects?slug=$S" -X POST --input - | jq '{id, name}'
  echo '{"autoAssignCustomDomains": false, "sourceFilesOutsideRootDirectory": true}' |
    vercel api "/v9/projects/$1?slug=$S" -X PATCH --input - | jq '{name, rootDirectory, framework, serverlessFunctionRegion, autoAssignCustomDomains, sourceFilesOutsideRootDirectory, ssoProtection, link}'
}
make qmath-web-prod apps/web '"nextjs"'; make qmath-admin-prod apps/admin '"nextjs"'; make qmath-grader-prod services/grader null
```

- Good: the printed values match, and `link` is `null`. The settings copy the dev projects; the Node version comes from the project default, so compare it with the dev projects and set it with `vercel project update <name> --node-version <major>.x`.
- After the first release (6.6), check under Settings → Domains that each project has `<name>.vercel.app`. Vercel adds a suffix if the name is taken; then use the real address everywhere below.
- Undo: delete the project while it is empty.

### 6.3 Production values

**You**, in bash. This block makes the 12 login roles and their Vercel variables, so no URL is typed by hand and none is shown. It needs `psql` and the **session pooler** host and the **transaction pooler** host from Supabase → Connect.

```sh
set -u; REF=<prod-ref>; SESSION_HOST=<session-pooler-host>; POOLER=<transaction-pooler-host>
read -rsp 'qmath-prod database password: ' PGPASSWORD; export PGPASSWORD
put() { vercel env add "$2" --environment production --type secret --project "$1" --scope qmath --yes; }  # value on stdin
for r in profile content exams tutor analytics adaptive planner notifications gamification billing admin admin_consumer; do
  pw=$(openssl rand -hex 32)
  psql "host=$SESSION_HOST port=5432 user=postgres.$REF dbname=postgres sslmode=require" -v ON_ERROR_STOP=1 -q <<<"create role qm_${r}_login login noinherit password '$pw'; grant qm_$r to qm_${r}_login;" || break
  case $r in admin) projects=qmath-admin-prod ;; profile|content|tutor|billing) projects='qmath-web-prod qmath-admin-prod' ;; *) projects=qmath-web-prod ;; esac
  for p in $projects; do printf %s "postgresql://qm_${r}_login.$REF:$pw@$POOLER:6543/postgres" | put $p "${r^^}_DATABASE_URL"; done
done
openssl rand -hex 32 | tr -d '\n' > ~/.qm-grader; for p in qmath-web-prod qmath-grader-prod; do put $p GRADER_SECRET < ~/.qm-grader; done; rm ~/.qm-grader
openssl rand -hex 32 | tr -d '\n' | put qmath-admin-prod CRON_SECRET
unset PGPASSWORD pw
```

If it stops halfway, drop the roles it made (`drop role qm_<module>_login;`), remove their variables and run it again.

Then set the rest of the step 2.6 table by hand, on Production of the `-prod` projects:

| Project | Variable | Value |
|---|---|---|
| web, admin | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY` | `qmath-prod` |
| web, admin | `SUPABASE_S3_*` | a new S3 key of `qmath-prod` |
| web | `APP_BASE_URL` | `https://app.formla.se` |
| web | `GRADER_URL` | `https://qmath-grader-prod.vercel.app` |
| admin | `ADMIN_APP_ORIGINS` | `https://admin.formla.se` |
| web | `CONSUMER_SECRET` | 32 random bytes in hex; keep it for Vault in 6.6 |
| web | `CONTENT_ENTITLEMENT_KEYS`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET` | new random values |
| web | `CONTENT_PREMIUM_READ_TOKEN` | step 1.10, done on `qmath-prod`. Content health answers 503 without it, and the smoke suite checks content health |

Leave `QMATH_CSP_REPORT_ONLY` unset. Leave `AUTH_PROVIDERS`, `BILLING_PLANS` and `STRIPE_*` unset: billing is off at launch. Sentry, Resend and AWS values follow when those accounts exist.

- Good (**agent**; prints names, never values): `vercel api "/v9/projects/<name>/env?slug=qmath" | jq -c '.envs[] | {key, type, target}'` misses no key of step 2.6.
- Undo: `vercel env rm <NAME> production --project <name> --scope qmath`.

### 6.4 GitHub environment `prod`

Environment secrets and branch rules on a private repository need GitHub **Pro** or higher (Team for an organization). What a read-only check showed: `dev` already serves its secrets to `deploy.yml`, so the plan is evidently Pro or higher; its name was not readable. `dev`, `dev-backup` and `prod-backup` have **no** branch rule today, so any branch can use them.

1. **Agent:** create `prod` and limit it to `main`. Do the same for `dev`, `dev-backup` and `prod-backup`: the `dev` tokens reach the production projects too (ADR-0052).

   ```sh
   for e in prod dev dev-backup prod-backup; do
     echo '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' | gh api -X PUT "repos/{owner}/{repo}/environments/$e" --input - --jq '{name, deployment_branch_policy}'
     gh api -X POST "repos/{owner}/{repo}/environments/$e/deployment-branch-policies" -f name=main --jq .name
   done
   ```

   Good: each prints `main`, and the next push still deploys dev. If GitHub refuses the rule, the plan is too low: stop and upgrade. Undo: `PUT` with `{"deployment_branch_policy":null}`; delete `prod`.
2. **Agent:** variables of `prod`: `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_ADMIN`, `VERCEL_PROJECT_ID_GRADER` (the `-prod` projects) and `PROD_WEB_URL` (`https://app.formla.se`).
3. **You:** secrets of `prod`: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` (of `qmath-prod`), `VERCEL_TOKEN` (new tokens, not the dev ones). For `ops-run`, also the setup in the [runbook catalogue](runbooks/README.md#automation-ops-run).

### 6.5 Firewall

**Agent; you give the admin IP addresses.** Do this before the first release. Rules are staged until `publish`. Don't write the addresses into this file. The limits are proposals: a school class shares one address, so watch the firewall traffic page after launch.

```sh
limit() { # name path-regex requests-per-minute
  vercel firewall rules add "$1" --project qmath-web-prod --scope qmath --yes --action rate_limit --rate-limit-window 60 --rate-limit-requests "$3" --rate-limit-keys ip \
    --condition '{"type":"method","op":"eq","value":"POST"}' --condition "$(jq -nc --arg v "$2" '{type: "path", op: "re", value: $v}')"
}
limit 'auth forms' '^/(en|sv)/(sign-(in(/mfa)?|up)|forgot-password|check-email|auth-link-error)$' 30  # sign-in, TOTP, sign-up, password reset, resend
limit 'analytics'  '^/api/analytics/v1/' 300
limit 'exports'    '^/api/profile/v1/me/exports$' 5
limit 'webhooks'   '^/api/[a-z]+/v1/webhooks/' 120

vercel firewall rules add 'admin allowlist' --project qmath-admin-prod --scope qmath --yes --action deny \
  --condition '{"type":"ip_address","op":"ninc","value":"<ip-1>,<ip-2>"}' \
  --condition '{"type":"path","op":"pre","value":"/api/internal/jobs/","neg":true}'

for p in qmath-web-prod qmath-admin-prod; do vercel firewall diff --project $p --scope qmath; done   # review, then:
for p in qmath-web-prod qmath-admin-prod; do vercel firewall publish --project $p --scope qmath; done
```

- The allowlist exempts the two cron paths, because a deny rule also blocks Vercel Cron. Those routes check `CRON_SECRET`.
- Good, after the first release: 31 quick `POST`s to `/en/sign-in` end in 429 (row 1.6). The admin address answers 403 from a phone network and loads from a listed address (row 1.7).
- Undo: `vercel firewall rules remove '<name>'`, then `publish`. If you lock yourself out of the console, the Vercel dashboard still works.

### 6.6 First release and bootstrap

1. **You: first release.** `gh variable set PROD_DEPLOY_ENABLED --body true`, then `gh workflow run deploy.yml --ref main -f confirm_prod='release to prod'`.
   - **The prod job ends red this once.** Its smoke suite needs a published lesson, which does not exist yet. There is no earlier deployment to roll back to, so the release stays up.
   - Good: migrations, build and promote are green. `https://app.formla.se/api/profile/v1/health` answers 200 and its `version` is the commit; if it says `dev`, Vercel does not pass the commit to CLI builds (**unverified**) and Sentry releases lack it too. Signing in with a dev account fails.
   - Undo: `gh variable delete PROD_DEPLOY_ENABLED`, then pause the projects (`vercel project pause <name>`).
2. **You: Vault**, in the SQL editor of `qmath-prod`. From now on `pg_cron` calls the web app.

   ```sql
   select vault.create_secret('https://app.formla.se', 'qmath_app_base_url');
   select vault.create_secret('<CONSUMER_SECRET of qmath-web-prod>', 'qmath_consumer_secret');
   ```

   Good: the logs of `qmath-web-prod` show 2xx, not 401, from `/api/internal/*`. Undo: `delete from vault.secrets where name in ('qmath_app_base_url', 'qmath_consumer_secret');`
3. **You: first admin.** Sign up at `https://app.formla.se/en/sign-up` with an address that is a member of the Supabase organization, and confirm the mail. Then add yourself as admin in the `qmath-prod` SQL editor:

   ```sql
   -- must return exactly one row: you
   select m.user_id from profile.identity_map m join auth.users u on u.id = m.auth_user_id where u.email = '<your address>';
   insert into admin.admins (admin_id, user_id, roles) values (admin.new_ulid(), '<user_id>', array['admin-super']);
   ```

   Good: from a listed IP, sign in at the admin address with the mail link, enrol TOTP, and open the health view. Undo: `update admin.admins set disabled_at = now() where user_id = '<user_id>';`
4. **You: launch switches.** Within 10 minutes of a TOTP check, open Feature flags and turn off `module.tutor` and `module.billing`. Then open Maintenance, set `billing` to on and save. Good: `/api/config/client.json` answers 200 with `enabled: false` for both. If the flags are off but the file is missing, `SUPABASE_S3_*` is wrong on `qmath-admin-prod`; the admin log says "client config publish failed" or "client config not published". Undo: turn them on again.
5. **You: authors.** Each author signs up (needs custom SMTP unless they are in the Supabase organization), then gets a row as in step 3 with `array['cms-editor']` (an author who only writes) or `array['cms-editor','cms-reviewer']` (a reviewer; every CMS read needs `cms-editor`), and their IP address goes on the allowlist. Undo: `disabled_at`.
6. **Authors:** write and publish the course. One lesson must be free. **Agent:** set `SMOKE_LESSON_PATH` in the GitHub environment `prod` to `/en/courses/<courseId>/lessons/<lessonId>`. Good, from a checkout: `SMOKE_WEB_URL=https://qmath-web-prod.vercel.app SMOKE_LESSON_PATH=<path> pnpm --filter @qmath/e2e run test -- smoke` passes. It only reads.
7. **You: second release**, with the same command as in step 1. Good: the prod job is green, and you have checked the admin console by hand (row 1.8). From here a failed release rolls back by itself. Undo: RB-03.

### 6.7 Domains

Done on 2026-12-26: `formla.se`, registered and with its DNS at Strato.

| Name | DNS record | Goes to |
|---|---|---|
| `app.formla.se` | CNAME from Vercel | `qmath-web-prod` |
| `admin.formla.se` | CNAME from Vercel | `qmath-admin-prod` |
| `formla.se`, `www.formla.se` | A record from Vercel; `www` follows it | redirect to `app.formla.se` |
| `mail.formla.se` | DKIM and return-path records from Resend | email (6.8) |

To change the domain, add the new names in Vercel (Settings → Domains) and their DNS records. Then change these together and release: `APP_BASE_URL`, `ADMIN_APP_ORIGINS` (Vercel); site URL and redirect URLs (Supabase Auth, `qmath-prod`); Vault `qmath_app_base_url`; `PROD_WEB_URL` (GitHub `prod`). Student writes answer 403 while `APP_BASE_URL` differs from the address in the browser.

### 6.8 Email

1. **You:** in Resend, add `mail.formla.se` in the region Ireland (`eu-west-1`) and put its DNS records at Strato. `formla.se` has the DMARC policy `p=reject`, so mail that fails DKIM and SPF alignment is refused.
2. **You (secret):** create a Resend key with sending access to `mail.formla.se` only. In `qmath-prod`: Authentication → Email → SMTP Settings: sender `Formla <no-reply@mail.formla.se>`, host `smtp.resend.com`, port 465, user `resend`, password: the key.
3. **You:** Authentication → Email → Templates: paste the subjects from `supabase/config.toml` (`[auth.email.template.*]`) and the bodies from `supabase/templates/` for "Confirm sign up" and "Reset password". Repeat this when they change; nothing syncs them.
4. **You:** Authentication → Rate Limits: raise the emails per hour before a class signs up.
5. Good: a sign-up on `/sv/sign-up` with an address outside the team gets the Swedish mail, and its link opens `app.formla.se`.

## 7. Student accounts

Do this on `qmath-dev` first, then on `qmath-prod`. `<ref>` is the project ref and `<site>` the origin of `qmath-web`.

**Supabase (Authentication)**

1. URL configuration: site URL `<site>`, and redirect URLs that cover `<site>/auth/callback?...` (`<site>/**`).
2. Email provider on, **Confirm email** on, minimum password length 12. MFA: TOTP enrol and verify on.
3. Hooks: **Custom access token** → `pg-functions://postgres/profile/access_token_hook`.
4. Email templates and SMTP: [6.8](#68-email). Without custom SMTP only members of the Supabase organization get mail.

**Social sign-in** (optional; one at a time). The redirect URI to register at each provider is `https://<ref>.supabase.co/auth/v1/callback`. Put the client ID and secret in Supabase → Providers, then list the provider in `AUTH_PROVIDERS` on `qmath-web` and redeploy.

- **Google** (`google`): Google Cloud console → Google Auth Platform: branding with the privacy and terms links, audience External and published, scopes `openid`, email and profile; Clients → Web application with the redirect URI.
- **Microsoft** (`azure`): Azure portal → Entra ID → App registrations → New, account type **Personal Microsoft accounts only**, Web redirect URI; Certificates & secrets → new client secret (copy the value, note the expiry date). Add the optional ID-token claims `email` and `xms_edov` in the manifest. In Supabase set the tenant URL `https://login.microsoftonline.com/consumers`.
- **Apple** (`apple`, needs the paid Apple Developer Program): an App ID with Sign in with Apple; a Services ID (the client ID) with domain `<ref>.supabase.co` and the redirect URI as return URL; a Sign in with Apple key (`.p8`). Generate the client secret from the key as the Supabase Apple guide describes. **It expires after 6 months**: put the date in the calendar. Register the sending domain under Sign in with Apple for Email Communication, or mail to hidden addresses bounces.

**Sign-up pilot (18+).** `FORMLA_SIGNUP_PILOT=1` on `qmath-web` adds the "18 or older" box to email sign-up, hides social sign-up and pauses optional tracking. The box alone is not a gate: also enable the **Before User Created** hook, `pg-functions://postgres/profile/before_self_service_signup`. With the hook on, Auth refuses every new account without the confirmation, including every new social account (existing ones still sign in) and dashboard invites; **Add user** in the dashboard is not checked. With the hook off, a first social sign-in creates an account with no confirmation. Change the flag and the hook together: the hook without the flag refuses every sign-up.

**Check:** on `<site>/sv/sign-up`, sign up with an address outside the team, open the mail in the same browser, skip two-step verification and land on the dashboard. Then sign out and try "Forgot your password?".

## Monthly cost for Milestone 1

| Item | USD/month |
|---|---|
| Supabase (Free, dev only) | 0 |
| Vercel Pro, 1 seat | 20 |
| GitHub, Sentry Developer, AWS (idle) | 0 |
| **Platform total** | **about 20** |
| Factory (Claude API, ADR-0041 cap) | up to 100 |

If dev needs daily backups or must not pause, transfer `qmath-dev` to the prod Pro organization (about USD 10 for its compute, ADR-0053).
