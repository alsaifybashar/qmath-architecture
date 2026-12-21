# Launch checklist: free launch

One row per go-live gate for the free launch (tutor and billing off). Launch needs every row **done**, or accepted by the PO in writing in the row itself. This list replaces nothing: it collects the gates from [`prelaunch-review.md`](../architecture/prelaunch-review.md) (§10, §12), [ADR-0051](../architecture/adr/ADR-0051-launch-without-external-pen-test.md), [`security/stride.md`](../architecture/security/stride.md), [`security/dpia.md`](../architecture/security/dpia.md), [`platform-setup.md`](platform-setup.md), [`alerts.md`](alerts.md) and the runbooks.

**Owners:** **user** = the maintainer and PO (dashboards, approvals, legal); **driver** = the session that coordinates the lanes and updates `prelaunch-review.md` at close-out; **L1/L2/L3** = the round's lanes. A human does every dashboard step: agents have no access to the consoles. Record each setting in the doc the row names, in the PR that ticks the row.

Status as of 2026-12-21 (`8704b26`): every row is open.

## 1. Pre-launch review: High rows and their conditions

| # | Gate | Source | Owner | How it is verified |
|---|---|---|---|---|
| 1.1 | D-01 rolled out on the hosted projects: `ADMIN_CONSUMER_DATABASE_URL` on `qmath-web`; `ADMIN_DATABASE_URL` deleted from `qmath-web`; `qm_admin_login` password rotated; no unexpected rows in `admin.admins` or `admin.audit_log` | A-05, A-08; platform-setup §1 step 7 | user | Vercel `qmath-web` variables list has no `ADMIN_DATABASE_URL`; logs show 200 from `POST /api/internal/consumers/admin` and `admin_events` drains; SQL `select count(*) from admin.admins` matches the admins you know |
| 1.2 | D-18 accepted and recorded: module database URLs are full-power for their module | C-05; DPIA §7 | user (accept), DPO (sign) | DPIA §7 row signed (§3.4); RB-04 has the login-password steps |
| 1.3 | Every `qmath-prod` secret is scoped to **Production** only; Preview keeps pointing at `qmath-dev` | STRIDE N-04; D-18 condition | user | In each Vercel project, every `qmath-prod` value shows only the Production environment |
| 1.4 | D-13: ADR-0051 merged; STRIDE pass published; each new **M** finding (N-01..N-04) fixed or accepted by the PO | C-12; ADR-0051 | user (merge), driver (track) | ADR-0051 on `main`; rows 1.3, 1.5, 1.6 and 1.8 done |
| 1.5 | N-01: student API routes refuse a cookie-authenticated state change whose `Origin` is not `APP_BASE_URL` (or the PO accepts the risk). Needed before custom domains go live | STRIDE N-01 | driver (assign a lane) | Unit test in the shared student route wrapper; a cross-origin `POST` with the session cookie answers 403 on dev |
| 1.6 | D-04: Vercel Firewall rate-limit rules on `qmath-web` for `POST` to `/{locale}/sign-in`, `/{locale}/sign-in/mfa`, `/{locale}/sign-up`, the password-reset page, `/api/analytics/v1/*`, `/api/profile/v1/me/exports` and the webhooks; recorded in platform-setup §2 | G3, S6-7; STRIDE N-02 | user | platform-setup §2 lists each rule; a burst from one IP above the limit gets 429 on dev |
| 1.7 | D-03: Vercel Firewall IP allowlist on `qmath-admin`, recorded in platform-setup §2 | G2, A-04 | user | From a non-listed IP the admin origin answers 403; from a listed IP the console loads |
| 1.8 | N-03 **decided 2026-12-21 (user):** the prod smoke checks only `qmath-web`; the admin app stays behind its allowlist and is checked by hand. After every prod release: from an allowlisted IP, sign in to the admin console (TOTP, `aal2`) and open the health view | STRIDE N-03 | driver (`deploy.yml`, done on this branch), user (the check after each release) | `deploy.yml`'s prod smoke has no admin call; after each release the health view loads and `admin.audit_log` has a new `health.view` row |
| 1.9 | GDPR export works end to end on dev (D-05 merged in #268) | F-01, S6-2 | user | On dev, "Download my data" on the account page returns a zip within minutes; the tracker is `READY` with `expires_at` 7 days out |
| 1.10 | One erasure finalised on dev: ledger record in the audit bucket; the user's Supabase Auth audit rows purged (D-06, #267) | F-03, S6-2, A-07 | user | `erasure-ledger/<qmathUserId>.json` exists in the audit bucket; `select count(*) from auth.audit_log_entries` for that auth user ID is 0; `user.erasure.finalized` emitted |
| 1.11 | CSP enforced in prod after one week of clean report-only reports on dev (D-12) | SE-07 | user | `QMATH_CSP_REPORT_ONLY` removed on Production of both projects; a prod response carries `content-security-policy` |

## 2. Hosting

| # | Gate | Source | Owner | How it is verified |
|---|---|---|---|---|
| 2.1 | AWS account set up (D-02): off-site backup bucket, audit bucket, OIDC trusts for GitHub and the Vercel runtime roles (prod web and admin), SCPs applied, AWS Budgets | R2, S6-1, EU-03, SE-03; [`bedrock-account-setup.md`](bedrock-account-setup.md) | user | `ops/aws/setup.sh` finished; the SCPs are attached; `aws iam list-access-keys` shows no long-lived keys |
| 2.2 | One green `db-backup` run (off-site dump of prod) | R2 | user | The `db-backup` workflow run is green; the dump object exists in `qmath-prod-offsite` |
| 2.3 | One green `audit-export` run (`qmath-admin` has `AWS_ROLE_ARN`, `AWS_REGION`, `AUDIT_BUCKET`) | A-07, S6-3 | user | Vercel Cron log shows 200; new rows under `audit/` in the audit bucket |
| 2.4 | First RB-01 restore drill recorded | R2; RB-01 | user | A drill record under `docs/operations/drills/` |
| 2.5 | `qmath-prod` created in `eu-central-1` on the Supabase **Pro** plan; spend cap on; daily backups on; Enforce SSL on; module login roles created (platform-setup §1 step 7) | R2, G-6; ADR-0050 | user | Supabase dashboard: region, plan, backups list; `GET /api/<module>/v1/health` 200 on prod for each enabled module |
| 2.6 | Supabase Auth on `qmath-prod` matches `supabase/config.toml`: access-token hook enabled, minimum password length 12, email confirmation on, TOTP on, JWT expiry 3600 s, site URL and redirect URLs; values recorded in platform-setup §1 step 9 | C-06; STRIDE ID-03, N-02 | user | A new prod account's access token carries `qm:uid` (decode it); platform-setup §1 step 9 lists the values |
| 2.7 | Vault secrets `qmath_app_base_url` and `qmath_consumer_secret` on `qmath-prod`; `CONSUMER_SECRET` on prod `qmath-web` | platform-setup §1 step 8 | user | `select platform.trigger_consumers();` returns > 0 while a queue has messages; Vercel logs show 2xx from `/api/internal/consumers/*` |
| 2.8 | Resend in the EU region with a verified sending domain; Resend as custom SMTP for Supabase Auth; `RESEND_*` and `NOTIFICATIONS_*` set; DPA checked (D-10) | EU-02, EU-06 | user (setup), DPO (DPA) | A sign-up confirmation mail to an address outside the team arrives from the Qmath domain |
| 2.9 | Sentry in the EU region; `SENTRY_DSN` on both projects; the alert rules of alerts.md §4, including `dead-letter-depth` once its check exists (D-08) | F-04, EU-07; alerts.md §1.1, §4 | user (Sentry), driver (assign the DLQ check) | A test event appears in Sentry EU; a test `alert=dead-letter-depth` message rings the on-call phone |
| 2.10 | The uptime monitor's `availability-check` does not use billing health while billing is off | alerts.md §2 | user | The monitor lists only `/health.json` and profile health (or another enabled module) |
| 2.11 | SE-06: every variable the code reads is set on prod: `SUPABASE_S3_*` (web and admin), `CONTENT_PREMIUM_READ_TOKEN`, `CONTENT_ENTITLEMENT_KEYS`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET`, `RESEND_API_KEY`, `SENTRY_DSN`, `AWS_ROLE_ARN`, `AUDIT_BUCKET`, `GRADER_URL`, `GRADER_SECRET`, `APP_BASE_URL` | SE-06, SE-08 | user | The Production variables of both projects match the platform-setup §2 table; each enabled module's health answers 200 on prod |
| 2.12 | Vercel **Pro**; Spend Management with a hard limit and the 80 % notification | R4; platform-setup §2 step 4 | user | Vercel billing page shows Pro and the limit; alerts.md §4 item ticked |
| 2.13 | Domains: `app.qmath.<tld>` on `qmath-web`, `admin.qmath.<tld>` on `qmath-admin`, TLS issued; `APP_BASE_URL`, `ADMIN_APP_ORIGINS`, Supabase site and redirect URLs updated | A-01; README §3.1 | user | Both origins load over HTTPS; sign-in on each lands back on its own origin |
| 2.14 | GitHub environment `prod`: the maintainer as required reviewer, prevent self-review off, `main` only; prod variables (`SUPABASE_PROJECT_REF`, Vercel IDs, `PROD_WEB_URL`, `SMOKE_LESSON_PATH`) and secrets; tokens scoped to the environment; then `PROD_DEPLOY_ENABLED=true` | SE-09; ADR-0048 | user | Settings → Environments → `prod` shows the rules; the first prod run waits for approval |
| 2.15 | Tutor and billing off on prod. Both get the `client.json` module flag `enabled: false` (read by the web shell from `feat/web-launch-switches`: no nav entry, no tutor link in lessons, no Premium prompts, and the smoke checks skip their health). Billing is **also** in maintenance (RB-02), because its routes and health would otherwise answer 503 from missing Stripe settings; the tutor is not in maintenance | Launch scope; D-14 | user | `/api/config/client.json` on prod shows `enabled: false` for `tutor` and `billing`; a lesson page has no "Ask the tutor" link and the nav has no tutor or billing entry; `GET /api/billing/v1/plans` answers `503 MAINTENANCE`; the prod smoke log shows tutor and billing health skipped |
| 2.16 | Exams published for launch need no AI grading (AI grading waits for the tutor) | ADR-0047; launch scope | user | Each published exam template holds only questions graded in code (multiple choice, true/false, numeric, symbolic) |

## 3. Assurance, legal and content

| # | Gate | Source | Owner | How it is verified |
|---|---|---|---|---|
| 3.1 | STRIDE pass published | C-12; ADR-0051 | L3 | `docs/architecture/security/stride.md` on `main` |
| 3.2 | RB-04 covers the Storage S3 key and the database login passwords | SE-08 | L3 | RB-04 in `runbooks/README.md` on `main` |
| 3.3 | Read-only prod smoke suite runs in the prod job | README §14.1 | L3 (spec), user (approve the workflow change) | `tests/e2e/smoke/prod.spec.ts` and the "Smoke suite on production" step in `deploy.yml` on `main`; its first prod run is green |
| 3.4 | DPIA signed by the DPO, with the open questions of DPIA §8 answered (D-11 may stay open while the tutor is off) | G-1; ADR-0037 | user, DPO | DPIA §10 filled in |
| 3.5 | Legal pages approved and linked: privacy notice (sv, en), terms of use, cookie and consent text | DPIA §8; README §11.3 | user | Pages reachable from the sign-up page and the footer; DPO and PO approval recorded |
| 3.6 | Launch content published in both locales; one free lesson's path set as `SMOKE_LESSON_PATH` | README §5.2 | user | The CMS shows the courses published; the prod smoke "lesson" test passes |
| 3.7 | RB-03 rehearsed on dev (instant rollback and roll forward) | README §14.4; G-3 | user | A drill record under `docs/operations/drills/` |
| 3.8 | D-07: dated task to build activity tracking and inactivity erasure within 6 months of launch | F-02 | driver | Backlog task with the due date |
| 3.9 | T-01: stale branch `origin/docs/org-bootstrap-runbook` deleted | SE-01 | user | `git ls-remote origin docs/org-bootstrap-runbook` prints nothing |
| 3.10 | Pen-test revisit trigger watched: before billing or the tutor launches, or at 1,000 registered students | ADR-0051 | user | A calendar or monitoring note with the trigger; the admin view's student count is checked monthly |
| 3.11 | `prelaunch-review.md` closed out: each H row done, accepted, or pointing to a row above | §10, §12 | driver | No H row left without a status |
| 3.12 | After ADR-0051 merges: traceability gate G-2 and README §11.7 point to ADR-0051 (no pre-launch pen test; the per-boundary STRIDE pass with its module map counts as the per-module pass) | ADR-0051 Consequences | driver | Both texts on `main` cite ADR-0051 |
