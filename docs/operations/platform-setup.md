# Platform setup (accounts and dashboard settings)

This page records the platform settings that can't be code (CLAUDE.md §2.11, README §14). Agents may change Vercel, Supabase and GitHub settings with the maintainer's OK before each change to a live system. The maintainer does payments, account creation, secret values and prod approvals (decided 2026-12-22). Agents never read or print a secret value. Tick each step off in the PR that records it. Never commit keys, tokens or project passwords; they go into GitHub secrets or Vercel environment variables.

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
11. Create `qmath-prod` at launch preparation, following [section 6](#6-create-production).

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
6. Set the environment variables for **Production** and **Preview**. Both point at `qmath-dev` until [section 6](#6-create-production) moves dev to its own environment. A module whose variables are missing answers its health route with `503 DEPENDENCY_UNAVAILABLE` ("Configuration is incomplete") but does not fail the build, so the later rows can wait.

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
5. Leave the repository variable `PROD_DEPLOY_ENABLED` unset until the bootstrap is done (step 6.8); `deploy.yml` then skips prod.

**Cost:** USD 0 at current usage.

## 4. Sentry

1. Create an organization with data storage in the **EU** region. The region can't be changed later.
2. Create the projects `qmath-web` and `qmath-admin`. PLT-07 wires the DSNs in as Vercel environment variables.

**Cost:** the free Developer plan covers development.

## 5. AWS (Bedrock and off-site storage)

Follow [bedrock-account-setup.md](bedrock-account-setup.md). Milestone 1 doesn't need it; PLT-06, the tutor and backups do.

**Cost:** pay per token and per GB stored. About USD 0 until the tutor runs. Set an AWS Budget alarm when you create the account.

## 6. Create production

Today the Vercel environment **Production** is dev: it holds `qmath-dev` values and every push to `main` deploys to it. These steps create `qmath-prod`, move dev to its own Vercel environment `dev`, and then fill Production with prod values. Facts and Vercel/Supabase behaviour were checked on 2026-12-22. **Unverified** marks what the documentation does not settle; test it where the step says so.

**Who:** *agent* = the driver session, after the maintainer's OK for that step. *You* = the maintainer. Secret values are typed only by you, in a dashboard or your own terminal.

**Switch order (never break it):**

1. Dev values are **added** to `dev` while Production still has them (6.2).
2. Pushes to `main` stop building Production (6.3).
3. Dev values **leave** Production, which is then empty (6.4).
4. Only then do prod values go on Production (6.5), and the first production build follows (6.8).

Between 3 and 4 a new production build has no database URL, so its health routes answer 503. So no new build can mix the two databases. A Vercel deployment keeps the variables it was built with: until 6.8, `qmath-web.vercel.app` keeps serving the last **dev** build, on the dev database.

**Before you start:** merge the `deploy.yml` change from branch `ci/dev-target` (it makes the prod job build production itself, and the dev job check the environment). Merge nothing else to `main` during 6.2–6.4. Run the commands in one **bash** session (they fail in zsh), with Vercel CLI 69 or later, logged in to the team:

```sh
export S=qmath                          # team slug
WEB=https://qmath-web-env-dev-qmath.vercel.app
ADMIN=https://qmath-admin-env-dev-qmath.vercel.app
GRADER=https://qmath-grader-env-dev-qmath.vercel.app
REPO_ID=$(gh api repos/{owner}/{repo} --jq .id)
SHA=$(gh api repos/{owner}/{repo}/commits/main --jq .sha)
envs() { vercel api "/v9/projects/$1/env?slug=$S" | jq '[.envs[] | {id, key, type, target: ([.target] | flatten), custom: (.customEnvironmentIds // [])}]'; }  # never prints values
dev_id() { vercel api "/v9/projects/$1/custom-environments?slug=$S" | jq -r '.environments[] | select(.slug == "dev") | .id'; }
```

### 6.1 Supabase `qmath-prod`

Nothing here touches dev or Vercel, so it can start first.

| # | Who | Do | Good | Undo |
|---|---|---|---|---|
| 1 | You (payment) | Organization → Billing → **Pro**. Leave the **Spend Cap** on (Billing → Cost Control) | Plan is Pro, spend cap on. The plan covers the organization, so dev stops pausing too | Downgrade on the same page |
| 2 | You (database password) | Dashboard → New project: `qmath-prod`, region **Central EU (Frankfurt), `eu-central-1`**. Generate the password into the password manager | Project is healthy and its region is `eu-central-1`. The region can't be changed later | Delete the project while it is empty |
| 3 | You (uses the password) | In a clean checkout of `$SHA`: `pnpm exec supabase login`, then `pnpm exec supabase db push --remote=<prod-ref> --dry-run`, then the same without `--dry-run`. The ref in the command avoids changing the checkout's linked project | The dry run lists every file in `supabase/migrations/`; a second dry run lists none | Delete the project and repeat step 2. Never edit a migration |
| 4 | Agent | Database → Settings → SSL configuration → **Enforce SSL on incoming connections**, or `pnpm exec supabase ssl-enforcement update --remote=<prod-ref> --enable-db-ssl-enforcement` | The setting shows on | The same command with `--disable-db-ssl-enforcement` |
| 5 | You (token) | Auth settings: the command below | The printed values match the command | Send the old values the same way |
| 6 | Agent | Database → Backups | A daily backup is listed within 24 h; Pro keeps 7 days. Backups don't store the passwords of custom roles: after a restore, set the `qm_*_login` passwords again | — |
| 7 | Agent | `curl -s https://<prod-ref>.supabase.co/auth/v1/.well-known/jwks.json` | `keys` has at least one `ES256` or `RS256` key. If it is empty, move the project to asymmetric signing keys (Project settings → JWT Keys) before anyone signs up | — |

Step 5 matches `supabase/config.toml` and adds leaked-password protection (Pro only). Don't use `supabase config push`: the file's site URL is `127.0.0.1`. Until the domains exist (6.7), use the `vercel.app` origins shown.

```sh
read -rs SUPABASE_ACCESS_TOKEN; PROD_REF=<prod-ref>
curl -fsS -X PATCH "https://api.supabase.com/v1/projects/$PROD_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' -d '{
  "site_url": "https://qmath-web.vercel.app",
  "uri_allow_list": "https://qmath-web.vercel.app/**,https://qmath-admin.vercel.app/**",
  "jwt_exp": 3600, "disable_signup": false, "external_anonymous_users_enabled": false,
  "external_email_enabled": true, "mailer_autoconfirm": false,
  "password_min_length": 12, "password_hibp_enabled": true,
  "mfa_totp_enroll_enabled": true, "mfa_totp_verify_enabled": true,
  "hook_custom_access_token_enabled": true,
  "hook_custom_access_token_uri": "pg-functions://postgres/profile/access_token_hook"
}' | jq '{site_url, uri_allow_list, jwt_exp, disable_signup, external_anonymous_users_enabled, external_email_enabled, mailer_autoconfirm, password_min_length, password_hibp_enabled, mfa_totp_enroll_enabled, mfa_totp_verify_enabled, hook_custom_access_token_enabled, hook_custom_access_token_uri}'
```

No preview wildcard goes on `qmath-prod`: previews use `qmath-dev`. Supabase's built-in mail reaches only members of the Supabase organization, at 2 messages an hour. That is enough for your own admin account in 6.8. Other people need Resend as custom SMTP first (launch checklist 2.8).

### 6.2 Vercel: give dev its own environment

A Pro project includes one custom environment, so this costs nothing. Its stable URL is `<project>-env-dev-qmath.vercel.app`.

**Which values can be read back:** `plain` and `encrypted` ones can. `sensitive` ones can't, not even by an owner. Sensitive today: every `*_DATABASE_URL`, `CONSUMER_SECRET`, `GRADER_SECRET`, `CRON_SECRET`. So don't copy them: add the environment `dev` to the existing record, which keeps its value.

1. **Agent: create the environment** in all three projects, with no branch tracking yet.

   ```sh
   for p in qmath-web qmath-admin qmath-grader; do
     echo '{"slug":"dev","description":"main on qmath-dev"}' | vercel api "/v9/projects/$p/custom-environments?slug=$S" -X POST --input - | jq '{id, slug}'
   done
   ```

   Good: `dev_id qmath-web` prints an `env_...` ID. Undo: delete the environment under Settings → Environments.
2. **Agent: test on one record** that the value survives. The API marks `value` as optional in an edit, but the documentation does not promise that a sensitive value is kept (**unverified**). `GRADER_SECRET` in `qmath-grader` is the safest one to try:

   ```sh
   add_dev() { # project env-id
     jq -n --arg e "$(dev_id "$1")" '{customEnvironmentIds: [$e]}' | vercel api "/v9/projects/$1/env/$2?slug=$S" -X PATCH --input - | jq '{key, type, target, customEnvironmentIds}'
   }
   add_dev qmath-grader "$(envs qmath-grader | jq -r '.[] | select(.key == "GRADER_SECRET") | .id')"
   ```

   Good: `type` is still `sensitive`, `target` is still Production and Preview, and `customEnvironmentIds` has the ID. The value itself is proven in step 5. If the call is refused, stop. You then re-enter the sensitive values on `dev`; for lost database passwords, follow RB-04.
3. **Agent: add `dev` to the other records**, except the three that hold a URL of the environment itself.

   ```sh
   for p in qmath-web qmath-admin; do
     envs $p | jq -r '.[] | select((.target | index("production")) and (.key | IN("APP_BASE_URL", "GRADER_URL", "ADMIN_APP_ORIGINS", "ADMIN_DATABASE_URL") | not)) | .id' | while read -r id; do add_dev $p "$id" </dev/null; done
   done
   add_dev qmath-admin "$(envs qmath-admin | jq -r '.[] | select(.key == "ADMIN_DATABASE_URL") | .id')"
   ```

   `ADMIN_DATABASE_URL` must not reach `dev` on `qmath-web` (step 1.7). Good: `envs <project>` shows `dev` on every record except those named above. Undo: the same `PATCH` with `{"customEnvironmentIds": []}`.
4. **Agent: set the three URLs** for `dev` and Preview (they are not secret). First take Preview off the old records, or the new ones collide with them:

   ```sh
   split() { # project key dev-value
     id=$(envs "$1" | jq -r --arg k "$2" '.[] | select(.key == $k and (.target | index("production"))) | .id')
     echo '{"target":["production"]}' | vercel api "/v9/projects/$1/env/$id?slug=$S" -X PATCH --input - | jq '{key, target}'
     jq -n --arg k "$2" --arg v "$3" --arg e "$(dev_id "$1")" '{key: $k, value: $v, type: "plain", target: ["preview"], customEnvironmentIds: [$e]}' | vercel api "/v10/projects/$1/env?slug=$S" -X POST --input - | jq '.created | {key, target, customEnvironmentIds}'
   }
   split qmath-web APP_BASE_URL "$WEB"; split qmath-web GRADER_URL "$GRADER"; split qmath-admin ADMIN_APP_ORIGINS "$ADMIN"
   ```

   Good: `envs` shows two records per key. Undo: delete the new record and `PATCH` the old one back to `["production","preview"]`.
5. **Agent: build dev once** and check it.

   ```sh
   deploy() { # project, then a JSON object that names the environment
     jq -n --arg n "$1" --arg sha "$SHA" --argjson repo "$REPO_ID" --argjson env "$2" '{name: $n, project: $n, gitSource: {type: "github", repoId: $repo, ref: "main", sha: $sha}} + $env' |
       vercel api "/v13/deployments?slug=$S&forceNew=1&skipAutoDetectionConfirmation=1" -X POST --input - | jq '{id, url, target, env: .customEnvironment.slug}'
   }
   for p in qmath-grader qmath-web qmath-admin; do deploy $p '{"customEnvironmentSlugOrId":"dev"}'; done
   ```

   Good: `env` is `dev` and `target` is not `production`. Undo: delete the deployments; nothing points at them yet.
6. **Open the two machine-called URLs.** The projects protect non-production deployments with Vercel Authentication, and Supabase (`pg_net` → web) and web (→ grader) can't log in. Whether that covers a custom environment is **unverified**: `curl -s -o /dev/null -w '%{http_code}\n' $WEB/api/profile/v1/health`. On 401 or a redirect, **agent:** `qmath-web` and `qmath-grader` → Settings → Deployment Protection → **Deployment Protection Exceptions** → add the `env-dev` host name. Leave `qmath-admin` protected.
   - Good: the health route answers 200 and `curl -X POST $GRADER/api/grade` answers 401 as problem+json, from the app.
   - If the exception refuses a generated host name (**unverified**), attach a `dev.` subdomain to the environment and use it in every step instead.
   - Undo: remove the exception.
7. **You: bypass secret for the smoke checks.** They call each deployment's unique URL, which is protected. No project has a bypass secret today. Make one 32-character secret (letters and digits, `openssl rand -hex 16`) and use the **same** value in three places: `qmath-web` and `qmath-admin` → Deployment Protection → Protection Bypass for Automation, and the GitHub `dev` secret `VERCEL_AUTOMATION_BYPASS_SECRET`. Good: `curl -H "x-vercel-protection-bypass: <secret>"` on the unique URL of each project from step 5 gives the app, not a login. Undo: revoke it.
8. **Agent: point `qmath-dev` at the new URLs.**
   - Supabase `qmath-dev` → Auth → URL Configuration: site URL `$WEB`; add `$WEB/**` and `$ADMIN/**` to the redirect URLs.
   - SQL editor of `qmath-dev`: `select vault.update_secret((select id from vault.secrets where name = 'qmath_app_base_url'), 'https://qmath-web-env-dev-qmath.vercel.app');`
   - Good: after a minute, the Vercel logs of the **dev** deployment show 2xx from `POST /api/internal/consumers/*`; sign-in on `$WEB` returns to `$WEB`. That also proves `CONSUMER_SECRET` and the database URLs kept their values.
   - Undo: set the old URL, `https://qmath-web.vercel.app`, back in both places.

### 6.3 Send `main` to dev only

Vercel documents that the Production Branch always builds Production and that *other* branches can build a custom environment. What happens when `main` is both is **not documented**, so `main` stops being the Production Branch.

1. **Agent**, in each of the three projects → Settings → Environments → Production → Branch Tracking: set the branch to `production` and turn **Auto-assign Custom Production Domains** off. Nobody pushes to `production`; the prod job builds production through the API. If the dashboard refuses a branch that does not exist (**unverified**), create it first from `main`; that builds one preview.
2. **Agent**, in each project: `echo '{"branchMatcher":{"type":"equals","pattern":"main"}}' | vercel api "/v9/projects/<project>/custom-environments/dev?slug=$S" -X PATCH --input -`
3. **Agent:** `gh variable set VERCEL_DEV_TARGET --body dev`
4. **Agent:** merge one small PR that touches `apps/web` and `apps/admin`, or wait for the next one.
   - Good: in each project the push made one deployment, in environment `dev`, and none in Production. The `deploy` run is green and its smoke URLs are those `dev` deployments.
   - **If a Production deployment appears, stop.** Do not go on to 6.4.

Undo: Production Branch back to `main`, auto-assign on, `branchMatcher` removed (Branch Tracking off), `gh variable delete VERCEL_DEV_TARGET`.

**Auto-assign and `*.vercel.app`:** turning it off does **not** reliably hold back `vercel.app` addresses. Vercel's API reference says the setting "applies to custom domains only". So treat `qmath-web.vercel.app` as serving the newest production build, promoted or not. This is acceptable because production builds now start only in the prod job or in 6.8.

### 6.4 Take the dev values off Production

**Agent.** Only after 6.3 is good.

```sh
for p in qmath-web qmath-admin qmath-grader; do
  envs $p > "/tmp/env-names-$p.json"   # names and environments only, for the undo
  jq -c '.[] | select(.target | index("production"))' "/tmp/env-names-$p.json" | while read -r r; do
    id=$(jq -r .id <<<"$r")
    if jq -e '.target == ["production"] and .custom == []' <<<"$r" >/dev/null; then echo "production only, delete by hand: $(jq -r .key <<<"$r") $id"; continue; fi
    jq -c '{target: (.target - ["production"]), customEnvironmentIds: .custom}' <<<"$r" | vercel api "/v9/projects/$p/env/$id?slug=$S" -X PATCH --input - | jq -c '{key, target, customEnvironmentIds}'
  done
done
```

Then delete the records it names: `APP_BASE_URL`, `GRADER_URL`, `ADMIN_APP_ORIGINS`, and on `qmath-web` `ADMIN_DATABASE_URL` if it is still there (step 1.7). An `ADMIN_DATABASE_URL` for Preview on `qmath-web` goes too.

- If Vercel refuses a record whose `target` becomes empty (**unverified**; it affects `ADMIN_CONSUMER_DATABASE_URL` on `qmath-web`), you add that variable to `dev` again by hand and delete the Production record.
- Good: `envs <project> | jq '[.[] | select(.target | index("production"))]'` prints `[]` for all three, and `$WEB/api/profile/v1/health` still answers 200 after the next dev build.
- Undo, before 6.5 only: `PATCH` each record with the `target` list in the saved file.

### 6.5 Production values

**You**, on Production only, in bash. This block makes the 12 login roles and their Vercel variables, so no URL is typed by hand and none is shown. It needs `psql` and the **session pooler** host and the **transaction pooler** host from Supabase → Connect.

```sh
set -u; REF=<prod-ref>; SESSION_HOST=<session-pooler-host>; POOLER=<transaction-pooler-host>
read -rsp 'qmath-prod database password: ' PGPASSWORD; export PGPASSWORD
put() { vercel env add "$2" --environment production --type secret --project "$1" --scope qmath --yes; }  # value on stdin
for r in profile content exams tutor analytics adaptive planner notifications gamification billing admin admin_consumer; do
  pw=$(openssl rand -hex 32)
  psql "host=$SESSION_HOST port=5432 user=postgres.$REF dbname=postgres sslmode=require" -v ON_ERROR_STOP=1 -q <<<"create role qm_${r}_login login noinherit password '$pw'; grant qm_$r to qm_${r}_login;" || break
  case $r in admin) projects=qmath-admin ;; profile|content|tutor|billing) projects='qmath-web qmath-admin' ;; *) projects=qmath-web ;; esac
  for p in $projects; do printf %s "postgresql://qm_${r}_login.$REF:$pw@$POOLER:6543/postgres" | put $p "${r^^}_DATABASE_URL"; done
done
openssl rand -hex 32 | tr -d '\n' > ~/.qm-grader; for p in qmath-web qmath-grader; do put $p GRADER_SECRET < ~/.qm-grader; done; rm ~/.qm-grader
openssl rand -hex 32 | tr -d '\n' | put qmath-admin CRON_SECRET
unset PGPASSWORD pw
```

If it stops halfway, drop the roles it made (`drop role qm_<module>_login;`), remove their Production variables and run it again.

Then set the rest of the step 2.6 table on Production by hand:

| Project | Variable | Value |
|---|---|---|
| web, admin | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY` | `qmath-prod` |
| web, admin | `SUPABASE_S3_*` | a new S3 key of `qmath-prod` |
| web | `APP_BASE_URL` | `https://qmath-web.vercel.app` until 6.7 |
| web | `GRADER_URL` | `https://qmath-grader.vercel.app` |
| admin | `ADMIN_APP_ORIGINS` | `https://qmath-admin.vercel.app` until 6.7 |
| web | `CONSUMER_SECRET` | 32 random bytes in hex; keep it for Vault in 6.8 |
| web | `CONTENT_ENTITLEMENT_KEYS`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET` | new random values |
| web | `CONTENT_PREMIUM_READ_TOKEN` | step 1.10, done on `qmath-prod`. Content health answers 503 without it, and the smoke suite checks content health |

Leave `QMATH_CSP_REPORT_ONLY` off Production. Leave `AUTH_PROVIDERS`, `BILLING_PLANS` and `STRIPE_*` unset: billing is off at launch. Sentry, Resend and AWS values follow when those accounts exist.

- Good (**agent**): `envs` shows every Production record with `target` exactly `["production"]` and `custom` `[]`. No key is missing against step 2.6.
- Then **you** can turn on team Settings → Security → **Require Separate Values**. Vercel then refuses a Production secret that has the same value in another environment.
- Undo: delete the Production records. Preview and `dev` have their own.

### 6.6 GitHub `prod` and the firewall

**GitHub (agent creates, you enter secrets).** Create the environment `prod` as in step 3.2, with these entries:

- Variables: `SUPABASE_PROJECT_REF` (prod), `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_ADMIN`, `VERCEL_PROJECT_ID_GRADER`, `PROD_WEB_URL`; `SMOKE_LESSON_PATH` comes in 6.8.
- Secrets: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` (prod), `VERCEL_TOKEN`.

Limit `prod` and `dev` to the branch `main`. Undo: delete the environment.

> **Blocker: the approval click may not exist.** GitHub offers *required reviewers* only for public repositories on the Free, Pro and Team plans. This repository is private and belongs to a personal account. Without a reviewer, `PROD_DEPLOY_ENABLED=true` sends every merge to production with no approval, against ADR-0048. If the reviewer setting is missing or refused, leave `PROD_DEPLOY_ENABLED` unset until the maintainer has chosen another gate. `ops-run.yml` relies on the same approval.

**Firewall (agent; you give the admin IP addresses).** Rules are staged until `publish`. Don't write the addresses into this file. The limits are proposals: a school class shares one address, so watch the firewall traffic page after launch.

```sh
limit() { # name path-regex requests-per-minute
  vercel firewall rules add "$1" --project qmath-web --scope qmath --yes --action rate_limit --rate-limit-window 60 --rate-limit-requests "$3" --rate-limit-keys ip \
    --condition '{"type":"method","op":"eq","value":"POST"}' --condition "$(jq -nc --arg v "$2" '{type: "path", op: "re", value: $v}')"
}
limit 'auth forms' '^/(en|sv)/sign-(in(/mfa)?|up)$' 30       # sign-in, TOTP, sign-up; password reset posts to /sign-in
limit 'analytics'  '^/api/analytics/v1/' 300
limit 'exports'    '^/api/profile/v1/me/exports$' 5
limit 'webhooks'   '^/api/[a-z]+/v1/webhooks/' 120
vercel firewall diff --project qmath-web --scope qmath       # review, then:
vercel firewall publish --project qmath-web --scope qmath

vercel firewall rules add 'admin allowlist' --project qmath-admin --scope qmath --yes --action deny \
  --condition '{"type":"environment","op":"eq","value":"production"}' \
  --condition '{"type":"ip_address","op":"ninc","value":"<ip-1>,<ip-2>"}' \
  --condition '{"type":"path","op":"pre","value":"/api/internal/jobs/","neg":true}'
vercel firewall publish --project qmath-admin --scope qmath
```

- The allowlist names the environment, not the host, so it also covers the generated production URLs. It leaves `dev` open to the smoke checks: the bypass secret does not skip custom rules. It exempts the two cron paths, because a deny rule also blocks Vercel Cron; those routes check `CRON_SECRET`. How the condition classes a custom environment is **unverified**: check that `$ADMIN` still loads.
- Good: 31 quick `POST`s to `$WEB/en/sign-in` end in 429 (row 1.6). After 6.8, `qmath-admin.vercel.app` answers 403 from a phone network and loads from a listed address (row 1.7).
- Undo: `vercel firewall rules remove '<name>'`, then `publish`. If you lock yourself out of the console, the Vercel dashboard still works.

### 6.7 Domains

1. **You:** buy the domain (payment).
2. **Agent:** attach `app.qmath.<tld>` to Production of `qmath-web` and `admin.qmath.<tld>` to Production of `qmath-admin` (Settings → Environments → Production). Add the CNAME records Vercel shows. Good: both load over HTTPS. Undo: remove the domain from the project.
3. Change these together, then rebuild production: `APP_BASE_URL`, `ADMIN_APP_ORIGINS` (Vercel, Production); site URL and redirect URLs (Supabase Auth, `qmath-prod`); Vault `qmath_app_base_url` (`qmath-prod`); `PROD_WEB_URL` (GitHub `prod`). Student writes answer 403 while `APP_BASE_URL` differs from the address in the browser.

Without a domain the bootstrap still works on `qmath-web.vercel.app`. Do step 3 when the domain is ready.

### 6.8 Bootstrap

The normal release can't be first: its smoke suite needs `client.json` and a published lesson, and a failure rolls back to the previous production build, which is a **dev** build.

1. **You (approve), agent (runs):** check that the admin allowlist is published and that `qmath-prod` has the migrations of the commit you deploy (6.1 step 3 again if `main` moved; set `SHA` anew). Then build and promote:

   ```sh
   for p in qmath-grader qmath-web qmath-admin; do deploy $p '{"target":"production"}'; done
   vercel promote <deployment-id> --scope qmath --yes     # once per project, when it is READY, grader first
   ```

   - Good: `target` is `production`; `https://qmath-web.vercel.app/api/profile/v1/health` answers 200; sign-in with a **dev** account on that address fails.
   - Undo: until step 3 there is no prod data to protect. `vercel rollback` would bring back a dev build; use it only to take the site off prod.
2. **You:** in the SQL editor of `qmath-prod`, create the Vault secrets. From now on `pg_cron` calls the prod web app.

   ```sql
   select vault.create_secret('https://qmath-web.vercel.app', 'qmath_app_base_url');
   select vault.create_secret('<CONSUMER_SECRET of Production>', 'qmath_consumer_secret');
   ```

   Good: the Vercel production logs show 2xx, not 401, from `/api/internal/*`. Undo: `delete from vault.secrets where name in ('qmath_app_base_url', 'qmath_consumer_secret');`
3. **You (approve), agent:** delete every production deployment older than the ones from step 1, in all three projects. They hold dev variables, and Instant Rollback on Pro offers every build that ever served production. **This can't be undone.** Good: `vercel api "/v6/deployments?slug=$S&projectId=<project>&target=production&limit=100"` lists only the new one.
4. **You:** sign up at `https://qmath-web.vercel.app/en/sign-up` with an address that is a member of the Supabase organization, and confirm the mail. Then add yourself as admin in the `qmath-prod` SQL editor:

   ```sql
   -- must return exactly one row: you
   select m.user_id from profile.identity_map m join auth.users u on u.id = m.auth_user_id where u.email = '<your address>';
   insert into admin.admins (admin_id, user_id, roles) values (admin.new_ulid(), '<user_id>', array['admin-super']);
   ```

   Good: from a listed IP, sign in at the admin address with the mail link, enrol TOTP, and open the health view. Undo: `update admin.admins set disabled_at = now() where user_id = '<user_id>';`
5. **You: launch switches.** The flags page lists only flags that exist, so create the two flags from the browser console of the signed-in admin tab, within 10 minutes of a TOTP check:

   ```js
   for (const m of ['tutor', 'billing']) console.log(m, (await fetch(`/api/admin/v1/flags/module.${m}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"enabled":false}' })).status);
   ```

   Then Maintenance → `billing` → on. Good: `/api/config/client.json` answers 200 with `enabled: false` for both. A 404 means `SUPABASE_S3_*` is wrong on `qmath-admin`; the admin log says "client config publish failed". Undo: the same call with `true`.
6. **You: authors.** Each author signs up (needs custom SMTP unless they are in the Supabase organization), then gets a row as in step 4 with `array['cms-editor']` or `array['cms-reviewer']`, and their IP address goes on the allowlist. Undo: `disabled_at`.
7. **Authors:** write and publish the course. One lesson must be free. **Agent:** set `SMOKE_LESSON_PATH` in the GitHub environment `prod` to `/en/courses/<courseId>/lessons/<lessonId>`. Good, from a checkout: `SMOKE_WEB_URL=https://qmath-web.vercel.app SMOKE_LESSON_PATH=<path> pnpm --filter @qmath/e2e run test -- smoke` passes. It only reads.
8. **You:** once the approval gate of 6.6 is settled, `gh variable set PROD_DEPLOY_ENABLED --body true`, then `gh workflow run deploy.yml --ref main` and approve. Good: the prod job is green and you have checked the admin console by hand (row 1.8). Undo: `gh variable delete PROD_DEPLOY_ENABLED`; for a bad release, RB-03.

### 6.9 Check the separation

- A push to `main` creates deployments in `dev` only.
- `envs <project>`: no record has both `production` and another environment.
- An account made on `$WEB` can't sign in on the production address, and the reverse.
- Once AWS exists: the OIDC subject of the new environment ends in `environment:dev`, and `ops/aws/vercel-oidc-trust-dev-web.json` accepts only `environment:preview`. Change it before dev needs AWS.

## Monthly cost for Milestone 1

| Item | USD/month |
|---|---|
| Supabase (Free, dev only) | 0 |
| Vercel Pro, 1 seat | 20 |
| GitHub, Sentry Developer, AWS (idle) | 0 |
| **Platform total** | **about 20** |
| Factory (Claude API, ADR-0041 cap) | up to 100 |

If dev needs daily backups or must not pause, moving Supabase to Pro adds USD 25.
