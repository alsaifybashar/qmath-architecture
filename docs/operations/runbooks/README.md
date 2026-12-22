# Qmath — Runbook and playbook catalogue

> Platform: Vercel + Supabase + one AWS account for Bedrock and off-site storage ([ADR-0043](../../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md), [architecture README](../../architecture/README.md) §12–§14). This catalogue replaces the v1.1 catalogue (RB-01..RB-15, PB-01..PB-06 as SSM Automation documents), which is at tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/README.md). The numbers below are new; do not map them to the old ones.

Each runbook states its trigger, diagnosis, actions, rollback and escalation, and every critical alert names its runbook ID in its description. Runbooks that change prod data are scripts in `ops/runbooks/` (TypeScript or SQL, run from GitHub Actions with the `prod` environment approval) once they are written; until then the steps below are the procedure. **Break-glass:** RB-01, RB-02, RB-03 and RB-06 are run by the maintainer directly: written reason, audit record, self-review within 2 working days (README §14.3, ADR-0048).

Roles: **owner** = platform owner (primary on-call); **backup** = backup operator (vacant while there is one maintainer, ADR-0048); **PO** = product owner; **DPO** = data protection officer.

## Index

| ID | Name | Typical trigger | Break-glass |
|---|---|---|---|
| RB-01 | Database restore | Data loss or corruption, failed migration with data damage | ✔ |
| RB-02 | Maintenance mode | Planned work or a module incident | ✔ |
| RB-03 | Vercel instant rollback | Bad deploy: error spike or failed smoke test | ✔ |
| RB-04 | Secret rotation | 90-day schedule, staff change, suspected leak (with RB-10) | |
| RB-05 | GDPR erasure ledger replay | After any restore, before cut-over | |
| RB-06 | AI cap override | AI spend ladder blocks a legitimate need, or spend must stop now | ✔ |
| RB-07 | Dead-letter re-drive and event replay | Dead-letter queue non-empty, consumer bug fixed | |
| RB-08 | Bedrock outage or throttling | Breaker open, Bedrock 5xx or throttle alerts | |
| RB-09 | Personal-data breach | Suspected unauthorised access to personal data | |
| RB-10 | Credential or secret exposure | Secret in a commit, log or screenshot; vendor leak notice | |
| RB-11 | Supabase region outage | Supabase `eu-central-1` unavailable for > 30 min | |

| ID | Playbook | Use when |
|---|---|---|
| PB-01 | Exam-deadline readiness | A known exam cluster is coming |
| PB-02 | Incident command | Any SEV1 or SEV2 |
| PB-03 | Cost spike | A vendor spend alert at 80 %, or an unexplained jump |
| PB-04 | Abuse and rate-limit response | Sign-up spam, scraping, credential stuffing |
| PB-05 | Post-incident review | After every SEV1/SEV2 and every break-glass use |

---

## RB-01 Database restore

The procedure is [rb-01-database-restore.md](rb-01-database-restore.md): trigger, diagnosis, restore from PITR, the Supabase daily backup or the off-site dump (`ops/db/restore.sh`), the RB-05 erasure-ledger replay before cut-over, rollback and escalation.

## RB-02 Maintenance mode

- **Trigger:** planned work on a module; a module is failing and must stop taking writes; RB-01, RB-11.
- **Diagnosis:** decide which modules (one or several) and the expected end time.
- **Actions:**
  0. Automated alternative for step 2: ops-run `maintenance-on` / `maintenance-off` (see "Automation: ops-run").
  1. `PUT /admin/v1/maintenance/{module}` with `{enabled: true, until, message_en, message_sv}` (step-up). Effective on the server within 30 s and in the UI within 60 s.
  2. If the admin app or the database is down: set the Vercel environment variable `QMATH_MAINTENANCE=<module,...>|all` in the affected project and redeploy (about 1 min); `@qmath/server` honours it without a database read.
  3. Confirm with a request to a module route: `503 MAINTENANCE`; `GET /v1/health` still answers.
- **Rollback:** the same route with `enabled: false`, or ops-run `maintenance-off` (removes the environment variable and redeploys).
- **Escalation:** owner → backup. Tell the PO for any student-visible window longer than 30 min.

## RB-03 Vercel instant rollback

The full procedure is [rb-03-deploy-rollback.md](rb-03-deploy-rollback.md); step 1 is automated by ops-run `rollback`.

- **Trigger:** error-rate spike in Sentry after a deploy; failed post-deploy smoke test; a broken user journey reported.
- **Diagnosis:** compare the current deployment with the previous one (Vercel deployments list, Sentry release tag). Check whether the deploy shipped a migration.
- **Actions:**
  1. Vercel dashboard → project → Deployments → previous production deployment → **Instant Rollback** (or `vercel rollback <deployment-url>`). About 1 min.
  2. If a migration shipped with it: it is backward compatible by rule (expand → backfill → contract), so leave it in place. If it is not, write a forward fix migration; never restore the database to undo a schema change.
  3. Freeze further prod promotions until the fix is merged.
- **Rollback:** promote the newer deployment again once fixed.
- **Escalation:** owner → backup. Vercel support only if rollback itself fails.

## RB-04 Secret rotation

- **Trigger:** the 90-day schedule (Stripe restricted key 180 days); a person leaves; RB-10. The database login passwords and the Storage S3 key also rotate after any suspected exposure of a Vercel project's environment variables: each database URL is full-power for its module (D-18, prelaunch C-05).
- **Diagnosis:** list the secret, where it is used (Vercel project and environment, Supabase, GitHub secret) and whether a second value can be active at the same time.
- **Actions** (per secret):
  - **Stripe restricted key / webhook secret:** create the new key in Stripe, add it to Vercel (`STRIPE_*`), redeploy, verify a webhook, then revoke the old key.
  - **Consumer secret** (`pg_net` → `/api/internal/*`): the route accepts `CONSUMER_SECRET` and `CONSUMER_SECRET_PREVIOUS`. Set the new value as current in Vercel, redeploy, update the secret in the Supabase Vault, then remove the previous value.
  - **Entitlement cookie key, unsubscribe HMAC key:** same current/previous pattern.
  - **Resend API key, Sentry DSN, IdP client secrets (Google, Microsoft, Apple):** create new, update Vercel or Supabase Auth settings, verify sign-in or send, revoke old.
  - **Supabase `service_role` key / JWT secret:** rotate in Supabase (this signs out every user if the JWT secret changes); plan a maintenance window.
  - **Storage S3 key** (`SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY`). It bypasses Storage RLS and reaches every bucket, `gdpr-exports` and `exam-artifacts` included (prelaunch SE-08). `qmath-web` holds it (jobs, exports, exam artifacts) and `qmath-admin` holds it (CMS assets, `client.json`). Supabase allows several keys at once, so there is no downtime:
    1. Supabase dashboard → Storage → S3 Configuration → **New access key**. Copy the key ID and secret into the password manager.
    2. From an operator machine, check the new key with a read only: `AWS_ACCESS_KEY_ID=<new id> AWS_SECRET_ACCESS_KEY=<new secret> AWS_DEFAULT_REGION=eu-central-1 aws s3 ls s3://client-config/ --endpoint-url https://<project-ref>.storage.supabase.co/storage/v1/s3`. Good: `client.json` is listed.
    3. Set both variables to the new values in `qmath-web` and `qmath-admin` (Production; Preview only for `qmath-dev`), then redeploy both projects.
    4. Watch the Vercel logs and Sentry for 15 minutes, or until the next `gdpr-exports` or `content-publish` job run. Good: no `InvalidAccessKeyId` or `SignatureDoesNotMatch`.
    5. Delete the old key under S3 Configuration. Run step 2 with the old key. Good: access denied.
  - **Database login passwords** (`qm_<module>_login` for the 11 modules, and `qm_admin_consumer_login`; platform-setup §1 step 7). Each password sits in one or two Vercel variables:

    | Login role | Variable | Project |
    |---|---|---|
    | `qm_profile_login`, `qm_content_login`, `qm_billing_login`, `qm_tutor_login` | `<MODULE>_DATABASE_URL` | `qmath-web` and `qmath-admin` |
    | `qm_exams_login`, `qm_analytics_login`, `qm_adaptive_login`, `qm_planner_login`, `qm_notifications_login`, `qm_gamification_login` | `<MODULE>_DATABASE_URL` | `qmath-web` |
    | `qm_admin_consumer_login` | `ADMIN_CONSUMER_DATABASE_URL` | `qmath-web` |
    | `qm_admin_login` | `ADMIN_DATABASE_URL` | `qmath-admin` only. If `qmath-web` still has it, delete it there first (D-01) |

    A role has one password, so new connections fail between the password change and the redeploy (about 1–2 minutes). Rotate one role at a time, in a quiet hour. Supabase Auth sign-in is not affected: the access-token hook runs as `supabase_auth_admin`. For each role:
    1. Generate a password (32 random bytes, hex). Build the new URL as in platform-setup §1 step 7 (`postgresql://<role>.<project-ref>:<password>@<pooler-host>:6543/postgres`, no `sslmode`).
    2. Set the variable to the new URL in every project in the table (Production), without redeploying yet.
    3. SQL editor: `alter role qm_<module>_login password '<new>';`. Do not save the SQL.
    4. Check from an operator machine: `psql "<new URL>?sslmode=require" -c 'select current_user'`. Good: the role name.
    5. Redeploy the projects from step 2.
    6. Check each project that holds the URL:
       - `qmath-web`: `GET /api/<module>/v1/health` returns 200 (it checks the database login).
       - `qm_admin_login` (`qmath-admin`): signed in to the console as an `admin-support` admin at `aal2`, from an allowlisted IP, open the health view. Good: it loads and writes a `health.view` row to `admin.audit_log`.
       - The module URLs that `qmath-admin` also holds, one read each in the console (an `admin-super` admin passes every role):
         - `PROFILE_DATABASE_URL`: Users → search for a known user (`account.search`). Good: the user is found.
         - `CONTENT_DATABASE_URL`: Content → the course list loads (`cms.course.list`).
         - `BILLING_DATABASE_URL`: Users → a user → Billing (`user.billing.view`, `admin-finance`). Good: the subscription shows. A user with a Stripe customer answers 503 while `STRIPE_SECRET_KEY` is unset, so pick one without.
         - `TUTOR_DATABASE_URL`: no console page reads it yet; in the signed-in console tab, open `/api/admin/v1/ai/spend-cap` (`admin-super`, `ai.spend-cap.view`). Good: 200 with the current cap.
       - `qm_admin_consumer_login` (`qmath-web`): the Vercel logs show 200 from `POST /api/internal/consumers/admin` and `admin_events` drains.
    7. After a suspected leak of `qm_admin_login` or a module URL that can set `qm.actor` (prelaunch A-05, C-05): check `admin.admins` and `admin.audit_log` for rows nobody expects.
- **Rollback:** restore the previous value while it is still valid. For a database login: `alter role ... password '<old>'` and redeploy, but never after a suspected leak; fix forward instead.
- **Escalation:** owner → backup. Record every rotation in the admin audit log.

## RB-05 GDPR erasure ledger replay

- **Trigger:** any database or Storage restore (RB-01, RB-11) before cut-over; a restore drill.
- **Diagnosis:** list `erasure-ledger/` objects in `qmath-prod-audit` with `LastModified` after the restore point.
- **Actions:** for each `qmathUserId` in those objects, against the **restored** project:
  1. delete the user's rows in every module schema (the same erasure functions the modules use);
  2. delete the user's Storage objects (`exam-artifacts/{userId}/*`, exports);
  3. delete the auth user if the restored `auth` schema still holds it;
  4. write the tombstones **before** any outbox replay (RB-07).
  Record the count of replayed users in the incident log.
- **Rollback:** none needed (deletions repeat what the user already asked for).
- **Escalation:** owner → DPO if any user cannot be erased.

## RB-06 AI cap override

- **Trigger:** the global or a pool ladder blocks a legitimate need (for example an exam week); or spend must stop immediately (abuse, runaway cost).
- **Diagnosis:** `GET /admin/v1/ai/spend-cap` and the admin cost view: spend per pool, the current ladder step, and the trend.
- **Actions:**
  1. Raise or lower: `PUT /admin/v1/ai/spend-cap` (step-up) with the new cap and pools (pools must sum to the cap). This writes a new `tutor.ai_limits` version and emits `ai.cap.changed`, which re-drives `PENDING_AI`.
  2. Stop AI now: set the cap to the current spend, or set the feature flag `tutor.enabled=false`.
  3. Never raise above the formula maximum (USD 120 at launch) without PO approval in writing; update AWS Budgets to 1.1 × the new cap.
- **Rollback:** `PUT` the previous version's values.
- **Escalation:** owner → PO (approval for any raise).

## RB-07 Dead-letter re-drive and event replay

- **Trigger:** any `{module}_events_dlq` or internal dead-letter queue is non-empty; a consumer bug was fixed and missed events must be re-applied.
- **Diagnosis:** `GET /admin/v1/ops/dlqs`; read sample messages and the consumer's Sentry errors. Fix the cause first.
- **Actions:**
  1. Re-drive: `POST /admin/v1/ops/dlqs/{queue}/redrive` (step-up) moves messages back to the source queue. Deferred exercise checks and exam answers (`exams_symbolic`) older than 7 d are already `NOT_GRADED` and do not regrade on re-drive.
  2. Replay from the outbox: `POST /admin/v1/ops/event-replays {from, to, sources[], consumers[]}` (step-up). Replayed messages carry `replay-name`, so consumers skip external side effects.
  3. Watch the queue drain and the dead-letter queue stay empty.
- **Rollback:** none; consumers are idempotent. Stop a replay by deleting its remaining messages from the target queue.
- **Escalation:** owner → module owner.

## RB-08 Bedrock outage or throttling

- **Trigger:** `ai.circuit.changed` to `OPEN`; Bedrock 5xx or `ThrottlingException` alerts; TTFT SLO burn.
- **Diagnosis:** AWS Health Dashboard for Bedrock in eu-north-1 and the source regions of the `eu.` profiles; throttles vs errors; which model and route.
- **Actions:**
  1. Confirm the breaker opened and the UI hides the tutor (`client.json` `tutor.available=false`). Lessons and exams are unaffected.
  2. Throttling only: lower `deep` routing (flag `tutor.r3.enabled=false`) and AI-grading concurrency; request a quota increase for the profile.
  3. Outage: leave the breaker open; AI grading stays queued and parks as `PENDING_AI`. Post a status message.
  4. After recovery the breaker half-opens on its own; `ai-pending-redrive` and `ai.cap.changed` re-drive parked grading.
- **Rollback:** re-enable flags.
- **Escalation:** owner → AWS Support (Bedrock). Vertex AI EU is the documented fallback only once GA and DPIA-approved.

## RB-09 Personal-data breach

- **Trigger:** suspected unauthorised access to, or loss of, personal data (alert, vendor notice, report).
- **Diagnosis:** scope: which data, which users, since when, which vector. Preserve evidence: export Vercel and Supabase logs, Sentry events, audit rows and the GitHub audit log before they age out.
- **Actions:**
  1. Declare SEV1 (PB-02). Contain: rotate exposed credentials (RB-10), block the vector (Firewall rule, revoke sessions, disable the feature by flag or RB-02).
  2. Start the breach register entry with times. The DPO decides on notification to IMY **within 72 h** of awareness (GDPR Art. 33) and on notifying students (Art. 34).
  3. Notify affected subprocessors or receive their report (Vercel, Supabase, AWS, Stripe, Resend, Sentry, PostHog).
  4. Eradicate and recover; run PB-05.
- **Rollback:** not applicable.
- **Escalation:** owner (incident manager) → DPO (notification decision) → PO (communications).

## RB-10 Credential or secret exposure

- **Trigger:** gitleaks or GitHub secret-scanning alert; a secret seen in a log, screenshot or chat; a vendor leak notice.
- **Diagnosis:** which secret, where exposed, since when; check the vendor's access logs for use (Stripe, Supabase, AWS CloudTrail for the Bedrock account, Vercel audit log).
- **Actions:**
  1. Rotate immediately (RB-04); revoke the old value even if it breaks something briefly.
  2. Remove it from the source (rewrite history only for a public leak; otherwise revoke is enough).
  3. If the logs show use: treat as RB-09.
- **Rollback:** not applicable.
- **Escalation:** owner → backup → DPO if personal data may have been reached.

## RB-11 Supabase region outage

- **Trigger:** Supabase status shows `eu-central-1` degraded or down for > 30 min; Postgres or Auth unreachable from all functions.
- **Diagnosis:** Supabase status page and support; Vercel functions healthy? Static lessons still served (they should be).
- **Actions:**
  1. RB-02 with the environment variable (`all`), so students see the bilingual maintenance page; lessons keep rendering from the CDN.
  2. Wait if Supabase gives an ETA within the RTO (2–4 h).
  3. Otherwise, with PO approval (C-09): create a project in another EU region, restore the latest off-site dump (RB-01 step 3), run RB-05, re-point Vercel, and record the residency exception.
  4. When `eu-central-1` returns, plan the move back as a scheduled RB-01.
- **Rollback:** re-point to the original project.
- **Escalation:** owner → Supabase support → PO (region decision) → DPO (residency exception).

---

## PB-01 Exam-deadline readiness

- **Trigger:** a known exam cluster starts within a week.
- **Diagnosis:** check Bedrock quota headroom for the `eu.` profiles, the AI cap and pools (`GET /admin/v1/ai/spend-cap`), the symbolic-grading queue alert, and the on-call rota.
- **Actions:**
  1. Freeze prod deploys for the window (ops-run `freeze-on`, README §14.2).
  2. Run a load test on `POST /exams/v1/exams/{id}/submit` at 10x the expected peak in dev.
  3. Raise the cap if needed (RB-06, PO approval); request quota increases early (RB-08).
  4. Confirm both on-call phones receive a test page.
- **Rollback:** lift the freeze after the window (ops-run `freeze-off`); restore the previous cap with RB-06.
- **Escalation:** owner -> backup -> PO.

## PB-02 Incident command

- **Trigger:** any SEV1 or SEV2 (README §14.3).
- **Diagnosis:** set the severity: SEV1 = platform or a core journey down, or a suspected personal-data breach; SEV2 = one module degraded.
- **Actions:**
  1. Assign the incident manager (owner by default) and the communications lead (PO).
  2. Open an incident log (GitHub issue, label `incident`) with times; update it every 30 min for SEV1.
  3. Decide early on maintenance (RB-02), rollback (RB-03) and a deploy freeze.
  4. Close with PB-05.
- **Rollback:** not applicable; undo the containment steps through their own runbooks.
- **Escalation:** owner -> backup -> PO. A suspected personal-data breach goes to RB-09 and the DPO at once.

## PB-03 Cost spike

- **Trigger:** a vendor spend alert at 80 %, or an unexplained jump.
- **Diagnosis:** find the vendor and line item (Vercel usage, Supabase usage, AWS Cost Explorer for the Bedrock account). Common causes: function loops or retries, a scraper, a stuck queue, AI abuse.
- **Actions:**
  1. Contain with a Firewall rule (PB-04), a feature flag, or RB-06 for AI spend.
  2. Fix the cause (loop, retry storm, stuck queue: RB-07).
  3. Check that the spend limits (Vercel Spend Management, Supabase spend cap, AWS Budgets) are still set.
- **Rollback:** remove the Firewall rule or re-enable the flag once spend is normal.
- **Escalation:** owner -> PO for any vendor limit increase.

## PB-04 Abuse and rate-limit response

- **Trigger:** sign-up spam, scraping, credential stuffing, or an abuse alert.
- **Diagnosis:** identify the pattern in Vercel Firewall and Supabase Auth logs (IPs, ASNs, user agents, routes).
- **Actions:**
  1. Add a Vercel Firewall custom rule or tighten a rate limit.
  2. Enable Supabase Auth CAPTCHA for sign-up if needed.
  3. Suspend abusing accounts through the admin suspend route.
  4. Record every change in the incident log.
- **Rollback:** remove the rule or CAPTCHA once the pattern stops.
- **Escalation:** owner -> backup. Personal data reached: RB-09.

## PB-05 Post-incident review

- **Trigger:** after every SEV1/SEV2 and every break-glass use (the ops-run audit issue is the reminder).
- **Diagnosis:** collect the incident log, alerts, deploy and ops-run history.
- **Actions:** within 5 working days (2 for break-glass), write the timeline, impact (students, minutes, data), root cause, what went well and what to change. Blameless. Each action is a GitHub issue labelled `coe` with an owner and date. Update the affected runbook.
- **Rollback:** not applicable.
- **Escalation:** owner -> PO signs off the actions.

---

## Automation: ops-run

[`.github/workflows/ops-run.yml`](../../../.github/workflows/ops-run.yml) (**Run workflow**, `main` only) runs the steps below. It runs only the allowlisted `action` choices; inputs are validated first and never interpolated into commands.

| Action | Runbook step | Approval |
|---|---|---|
| `freeze-on` | RB-03 step 2, PB-01, PB-02 | none (it only blocks prod) |
| `freeze-off` | RB-03 step 5, PB-01 | `prod` environment |
| `maintenance-on` (`modules`), `maintenance-off` | RB-02 step 2 and rollback | `prod` environment |
| `rollback` (`web_deployment`, `admin_deployment`) | RB-03 step 1 | `prod` environment |

Break-glass (`breakglass: true`, RB-02 and RB-03 actions only, written `reason` of 10+ characters): the job runs in `prod-breakglass`, which needs no reviewer and has no wait timer (ADR-0048), and opens an issue labelled `coe` for the review within 2 working days. RB-01 and RB-06 are not automated here: RB-01 is manual with `ops/db/restore.sh`, RB-06 uses the admin route.

One-time setup (a human, never commit values; see also [platform-setup.md](../platform-setup.md)):
- Environment secret `OPS_GITHUB_TOKEN` (fine-grained token, Variables: write on this repository only), in `prod` and in `ops-freeze`. Not a repository secret, so `freeze-off` cannot run without the `prod` approval.
- Environment `ops-freeze`: deployment branches `main` only, no reviewers (used by `freeze-on`).
- Environment `prod-breakglass`: deployment branches `main` only, no wait timer, deployer limited to the maintainer (ADR-0048), and the same variables and secrets as `prod` (`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_ADMIN`, `VERCEL_TOKEN`).
- Labels `coe` and `incident`.
