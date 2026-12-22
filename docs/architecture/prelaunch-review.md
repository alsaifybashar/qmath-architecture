# Pre-launch security and privacy review (QA-04)

- **Date:** 2026-12-20. **Reviewed commit:** `a4936c7` (origin/main, after QA-01 and XCT-02).
- **Scope:** the system as built: code, migrations, RLS policies, `ops/aws/`, `docs/operations/`, plus the hosted settings the maintainer read from the Vercel and Supabase dashboards on 2026-12-20 (names only, no values). Sources: SRS NFR-06, NFR-07, NFR-08, C-09, PRV-07; ADR-0043, ADR-0048, ADR-0050; README §11; `contracts/api.md` and `contracts/events.md`. The risk list comes from hosting-alternatives §6 and §8 (background only).
- **Method:** read-only. grep, reading migrations and policies, `pnpm run db:test` on a local stack at main, read-only `psql` queries inside a rolled-back transaction, and `gitleaks detect`. No hosted service was called. No code was changed.

> **Closed out on 2026-12-22.** Sections 1 to 12 show the state on 2026-12-20 and are not updated. The current status of every open row is in [§13](#13-close-out-2026-12-22).

## 1. Result

The task's `done_when` is **not met**. 13 rows rated **H** are open or partial. They come from 8 distinct issues (§10). The platform must not launch until each is closed or the PO accepts it in writing (§12).

| Status | Rows |
|---|---|
| closed | 23 |
| partial | 15 |
| open | 31 |
| open (in progress) | 1 |
| not verified (dashboard) | 1 |
| **Total** | **71** |

Four rows repeat another row ("dup of X") and are left out of these counts.

Risk is the impact if the row stays as it is at launch: **H** (blocks launch: legal, data exposure or privilege escalation), M (fix before or soon after launch), L (track).

Hosted facts the maintainer read and that rows below rely on (marked *dashboard* in the evidence):

- `qmath-web` has `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CONSUMER_SECRET`, `GRADER_URL`, `GRADER_SECRET`, `APP_BASE_URL`, `QMATH_CSP_REPORT_ONLY=true`, the 10 student `<MODULE>_DATABASE_URL` and `ADMIN_DATABASE_URL`. It has no AWS, Sentry, Resend or `AUDIT_BUCKET` variable.
- `qmath-admin` has `ADMIN`, `PROFILE`, `CONTENT`, `BILLING` and `TUTOR_DATABASE_URL`, `CRON_SECRET`, `ADMIN_APP_ORIGINS` and `QMATH_CSP_REPORT_ONLY=true`.
- Functions run in `fra1`. Supabase `qmath-dev` is in `eu-central-1`.
- AWS is not set up: no Bedrock, backup bucket or audit bucket. The daily `db-backup` workflow fails with "Credentials could not be loaded". Sentry and Resend are not set up.
- The admin consumer (it runs in web) does not work on hosted dev yet. The web queue-metrics job skips admin because its database connection fails. This is under investigation.

## 2. Accepted gaps G1–G3 (ADR-0043)

| ID | Area | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| G1 | One deployable app (NFR-01, NFR-02) | Per-consumer queues and DLQs, per-module maintenance, static lessons, exams never call the tutor synchronously | partial (gap accepted in ADR-0043) | L–M | One `<consumer>_events` queue each: `supabase/migrations/20261211101103_platform_events.sql:88-91`. Exams send AI work to the `exams_ai_requests` queue (events.md §3). Free lessons read only static bundles (`apps/web/features/lessons/bundles.ts:14-16`). A premium lesson without the entitlement cookie calls `GET /api/content/v1/access` before it renders (`bundles.ts:55-58`), against CLAUDE.md §2.10, so premium lessons need the content API up | Render premium lessons from a cookie issued at sign-in, or accept that premium lessons need the content API. The silent-DLQ risk is F-04 |
| G2 | Admins share the student auth instance (FR-ADM-01) | Admin gate in code and in the database; admin IP allowlist | partial | M | Role from `admin.admins`, never the token, then `aal2`: `packages/authz/src/admin.ts:47-62`. DB check `admin.is_admin` needs `aal2` and a row: `20261211170000_admin_schema.sql:55-69`. The IP allowlist is not in code (`apps/admin/middleware.ts` has no IP check) and `docs/operations/platform-setup.md` has no Firewall step | Add the Vercel Firewall IP allowlist on `qmath-admin` and record it in platform-setup §2. PO accepts G2 (D-03) |
| G3 | No managed WAF (NFR-06) | Rate limits in code; Firewall rules recorded in `docs/operations/` | open | **H** | The only limiter in code is the analytics per-`qm:uid` budget, per function instance (`packages/modules/src/analytics/ingest/rate-limit.ts:18-21`). No other route has one. `platform-setup.md` has no Firewall rule. PB-04 (`runbooks/README.md:196-206`) assumes rules exist | Create Vercel Firewall rate-limit rules for sign-in, tutor, analytics beacon, exports and webhooks; record them in platform-setup. PO accepts G3 (D-04) |

## 3. Risks from hosting-alternatives §8

| ID | Risk | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| R1 | Supabase Stockholm capacity | ADR-0050 | closed | L | ADR-0050 moves Supabase to `eu-central-1` and supersedes the Stockholm risk. *Dashboard:* `qmath-dev` is in `eu-central-1` | Nothing |
| R2 | Single database is a single point of failure | Backups, off-site dump, restore runbook and drill | open | **H** | Dev is on the Free plan with no daily backups (`platform-setup.md:83`). *Dashboard:* `db-backup` fails on AWS credentials, so no off-site dump exists. `rb-01-database-restore.md:121-125` defines a quarterly drill; no drill is recorded. Free lessons survive an outage (G1) | Set up the AWS account (D-02), get one green `db-backup` run, record the first RB-01 drill, put `qmath-prod` on Pro |
| R3 | Vendor lock-in | Data format and export path | closed (accepted) | L | Plain SQL migrations in `supabase/migrations/`; `pg_dump` in `.github/workflows/db-backup.yml`. Supabase Auth is the highest lock-in, as ADR-0043 accepts | Nothing |
| R4 | Vercel cost surprises | Spend Management | open | L | `docs/operations/alerts.md:99` lists Spend Management, the Supabase cap and AWS Budgets as unchecked items | Turn on Spend Management with a hard limit; tick the checklist |
| R5 | Vertex EU preview | Which AI provider the code uses | closed | L | Bedrock `eu.` profiles only: `packages/ai-core/src/models.ts:16-18` | Nothing |
| R6 | Weaker edge security than AWS WAF | — | dup of G3 | **H** | See G3 | See G3 |
| R7 | No vendor SLA | Uptime monitoring | partial (accepted in SRS) | L | `docs/operations/monitoring.md:71` defines uptime checks; Sentry is not set up (*dashboard*) | PO accepts (D-15); set up the uptime checks |
| R8 | Postgres hot spots at 10k | Analytics write path | closed | L | `analytics.events_raw` is partitioned by month on server time: `20261213140000_analytics_schema.sql:40-56` | Revisit at 10k |

## 4. hosting-alternatives §6 rows with a security or privacy claim

| ID | Row | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| S6-1 | C-08, C-09, PRV-07 (EU residency) | Function regions, Bedrock profiles, SCPs, subprocessors | partial | **H** | All three `vercel.json` pin `fra1` (`apps/web`, `apps/admin`, `services/grader`). Code uses only `eu.` profiles (`models.ts:16-18`); `ops/aws/scp-bedrock-eu-only.json` and `scp-region-lock.json` deny non-EU profiles and regions. AWS is not set up, so no SCP is applied (*dashboard*). Open subprocessor items are in §8 | Set up AWS (D-02); close §8 |
| S6-2 | FR-AUTH-04, FR-ADM-04, PRV-05 (GDPR export and erasure) | Export delivery, expiry, erasure coverage, ledger | open | **H** | Export and Auth log gaps; F-01, F-03.<br>The erasure ledger job needs AWS and `AUDIT_BUCKET`; `apps/web/app/api/internal/jobs/jobs.ts:60,97`.<br>Web has neither; *dashboard*.<br>The ledger write is fail-closed, so erasure cannot finalise on hosted; README §11.4 | Close F-01 and F-03; set up AWS (D-02) |
| S6-3 | FR-ADM-02, NFR-07 (admin MFA and audit) | TOTP, `aal2`, append-only log, nightly Object Lock copy | partial | **H** | MFA and `aal2` are enforced; G2 row.<br>`qm_admin` has no UPDATE, DELETE or TRUNCATE on `admin.audit_log`; `psql has_table_privilege`.<br>The nightly copy needs `AWS_ROLE_ARN`, `AWS_REGION` and `AUDIT_BUCKET`; `apps/admin/app/api/internal/jobs/audit-export/job.ts:21-22`.<br>`qmath-admin` has none of them; *dashboard*.<br>No trust policy for dev admin, only prod admin; `ops/aws/vercel-oidc-trust-prod-admin.json` | A-07 |
| S6-4 | FR-ADM-06 (flags and maintenance) | `client.json` caching | dup of F-13 | L | See F-13 | See F-13 |
| S6-5 | FR-ANL-01..03, PRV-01..04 (analytics, consent, pseudonyms) | Retention schedule tests, PostHog | partial | M | `supabase/tests/retention/schedule.test.sql` passes in `db:test`. PostHog has no code (grep `posthog` in `apps`, `packages`: none) and no retention row (F-16) | F-16 |
| S6-6 | FR-AI-01..05 (AI cap and quotas) | Cap enforced before each Bedrock call | partial | M | The cap is reserved against quotas and spend pools before the call (`packages/modules/src/tutor/stream/handler.ts:125`). The one-active-stream check is check-then-reserve (`handler.ts:95-99`), so one user can run two parallel streams; the cap is not affected. Never run against Bedrock (F-15) | F-15; move the active-stream check into the reservation transaction |
| S6-7 | NFR-06, NFR-08 (TLS, least privilege, WAF, segmentation) | Headers, CSP, RLS, Firewall | partial | **H** | HSTS, `nosniff`, `frame-ancestors 'none'`, COOP: `packages/server/src/next/security.ts:56-67`. CSP is report-only on both projects (SE-07). WAF and rate limits: G3. Least privilege and segmentation: C-05, A-04, A-05 | Close G3, SE-07, C-05, A-04, A-05 |
| S6-8 | C-07, NFR-12 (backups, 99.5 %) | — | dup of R2 | **H** | See R2 | See R2 |

The other §6 rows (C-01, C-02, C-03, C-04, C-05, C-06, NFR-04, NFR-05, FR-AUTH-01..03, FR-ADM-03, FR-ADM-05, FR-ADM-07, FR-LRN, FR-EXM, FR-ADP, FR-GAM, FR-PLN, NFR-03, NFR-09, NFR-10, NFR-11) make no security or privacy claim and are out of this review. C-02 was spot-checked: billing uses Stripe hosted Checkout and Portal (`packages/modules/src/billing/stripe/index.ts:141,157`) and stores no card data (grep `card_number|cvc`: none).

## 5. Code, migrations and RLS

| ID | Area | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| C-01 | RLS on every table | Event trigger and the backstop test | closed | — | `20261211094307_platform_schemas.sql:41-57` enables RLS on every new table in a module schema; `supabase/tests/isolation/schemas.test.sql:141-147` asserts none is missing. `pnpm run db:test`: 54 files, 1093 tests, PASS | Nothing |
| C-02 | Data API closed | `anon`, `authenticated`, `service_role` on module schemas | closed | — | `schemas.test.sql:54-57` (no grants) and `:132-137` (an anonymous read fails with 42501); passes | Nothing |
| C-03 | No `BYPASSRLS` | Role flags | closed | — | `psql`: 0 `qm_*` roles with `rolbypassrls`. The `qm_*` roles are `NOLOGIN` (`20261211094307_platform_schemas.sql:25`); the apps connect through separate login roles | Nothing |
| C-04 | `USING (true)` policies | Every policy with `true` in module schemas (`pg_policies`) | closed | L | Only the outbox INSERT per module, content CMS tables (`20261211150000_content_schema.sql:173-176`, `20261212203000_content_questions.sql:20`) and `exams.question_bank` and `exams.templates` reads (`20261212204000_exams_schema.sql:212-214`). None holds personal data. `question_bank` read includes answer keys and premium stems at the database level; the API strips them | Nothing |
| C-05 | Every module database URL is full-power for its module | Can a module role set `qm.actor` and `request.jwt.claims` itself | partial (by design) | **H** | Every module opts system work in with `set_config('qm.actor', 'system', true)` and student requests with `request.jwt.claims`: `20261211160000_profile_schema.sql:1-3`, `20261212204000_exams_schema.sql:207-209`, `20261212220000_platform_event_tables_system_only.sql:49-50`. `psql` as `qm_admin` in a rolled-back transaction: both settings succeed with any value. So each of the 10 student URLs in `qmath-web` reads and writes every student row of its module. RLS stops application bugs, not a holder of the URL | PO accepts, or funds narrower login roles (D-18). Record it in the DPIA threat model |
| C-06 | Identity source | `qm:uid` only, fail-closed hook | closed | — | `profile.access_token_hook` in `20261211140000_platform_auth.sql:40` and `20261217120000_profile_user_created.sql:4-19` (raises on a missing user); policies match `auth.jwt() ->> 'qm:uid'` in 17 migrations | Confirm the hook is enabled on hosted dev (§11) |
| C-07 | Open redirect after sign-in | `/auth/callback` target | closed | — | `packages/authz/src/session.ts:96` passes `next` through `safeNextPath` | Nothing |
| C-08 | Body limits | Limits in `@qmath/server` and the Stripe webhook | closed | — | `packages/server/src/http.ts:62` (16 KB, 64 KB analytics, 2 MB CMS); Stripe webhook 256 KB: `packages/modules/src/billing/stripe-webhook/index.ts:20,37` | Nothing |
| C-09 | Internal routes | Consumer, job and grader auth | closed | — | Constant-time compare `packages/server/src/compare.ts:1-7`; grader `services/grader/api/grade.py:188-189` (`hmac.compare_digest`) | Nothing |
| C-10 | Supply chain in CI | gitleaks, OSV-Scanner, Semgrep | closed | — | `.github/workflows/ci.yml:207-224`, `:226-251`, `:275-285`; Semgrep rules for account IDs, non-EU regions, non-`eu.` profiles (`.semgrep.yml:2,20,38`) | Nothing |
| C-11 | Lessons render with backends down | — | dup of G1 | L–M | See G1 | See G1 |
| C-12 | Assurance before launch | STRIDE pass, external pen test, DPIA (README §11.6, §11.7, ADR-0037) | open | **H** | No STRIDE, pen-test or DPIA document under `docs/` (find `*dpia*`, `*stride*`: none) | Fund the pen test (D-13); DPO signs the DPIA |
| C-13 | Storage bucket privacy | Bucket flags and policies | closed | — | Only `content-published` and `client-config` are public, and they hold non-personal files; there is no `anon` or `authenticated` policy on `storage.objects`: `20261214100000_platform_storage_buckets.sql:1-15` | Nothing |

## 6. Admin isolation

| ID | Area | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| A-01 | Separate planes | Vercel projects and middleware | closed | — | `apps/admin/vercel.json` and `apps/web/vercel.json`; `apps/admin/middleware.ts` uses `plane: 'admin'`. Custom domains come later (`platform-setup.md:16`) | Check the separate domains when they exist |
| A-02 | Admin check order | Student token cannot pass | closed | — | `packages/authz/src/admin.ts:42-62`: roles from `admin.admins` only, then `aal2`, then role, then step-up | Nothing |
| A-03 | TOTP enrolment gate | Who may enrol a factor on the admin plane | closed | — | `requireStepUpPending` lets only an account with an `admin.admins` row that still needs `aal2` reach enrolment (`apps/admin/components/console/require-admin.ts:40-44`). A newly inserted admin row can therefore enrol its own TOTP; see A-05 | Nothing on its own |
| A-04 | Admin IP allowlist | Code and documented Firewall rule | open | M | Not in code; not in `platform-setup.md`; RB-03 assumes it (`rb-03-deploy-rollback.md:62`) | Configure and record it (G2) |
| A-05 | Admin database URL in the student plane | Which project holds `ADMIN_DATABASE_URL`, and what it allows | open | **H** | `qmath-web` holds `ADMIN_DATABASE_URL` so the admin consumer can run there; `platform-setup.md:101` and *dashboard*.<br>The holder can set `qm.actor = system` and read `admin.admins`; C-05 and `20261211170000_admin_schema.sql:299-301`.<br>The holder can then set claims with an existing admin-super's `qm:uid` and `aal: aal2`, which `admin.is_admin` accepts, and insert a row in `admin.admins` for an account they control; `admin_schema.sql:55-69,312-313`.<br>That account enrols TOTP on the admin plane (A-03), and no IP allowlist stops it (A-04).<br>This is worse than the other 10 URLs: the planted row survives a password rotation, reaches the admin plane, and controls platform flags and maintenance; `admin_schema.sql:322-327`.<br>The admin consumer's handlers write no admin business tables, only its queue, `processed_events` and `tombstones`; `packages/modules/src/admin/events/handlers.ts:18-36` | D-01 |
| A-06 | Audit log is append-only and fail-closed | Grants and sweeper | closed | — | No UPDATE, DELETE or TRUNCATE for `qm_admin` (`psql`); a missing outcome is written as UNKNOWN by the sweeper (`packages/modules/src/admin/api/with-admin.ts:157`) | Nothing |
| A-07 | Nightly Object Lock audit copy | Job inputs and hosted variables | open | **H** | `audit-export/job.ts:21-22` needs AWS and `AUDIT_BUCKET`; `qmath-admin` has none; no AWS account (*dashboard*). No dev-admin OIDC trust in `ops/aws/` (only `vercel-oidc-trust-prod-admin.json`) | Set up AWS (D-02), add the variables, see one green `audit-export` run |
| A-08 | Admin consumer on hosted dev | Queue processing | open (under investigation) | M | *Dashboard:* the admin consumer fails its database connection; queue metrics skip admin. Effect: `config.deployed`, `user.erasure.finalized` and AI spend events wait in `admin_events` | Fix together with D-01 |

## 7. Secrets handling

| ID | Area | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| SE-01 | Secrets in git history | `gitleaks detect --redact` over 525 commits (repo config `.gitleaks.toml` is picked up) | partial | L | 3 × `qmath-aws-account-id`, a non-placeholder 12-digit ID from the old AWS design; `docs/operations/org-bootstrap.md`, commit `0c4b038d`.<br>Not on main; only the stale branch `origin/docs/org-bootstrap-runbook` holds it; `git merge-base --is-ancestor`.<br>The repository is private; `gh repo view`.<br>2 × `generic-api-key`, synthetic test fixtures; the deleted `packages/shared-lambda/test/*.test.ts`, commit `b0678658` | Maintainer deletes the stale branch (task T-01). The fixtures need nothing |
| SE-02 | No `service_role` in request paths | Code and hosted variables | closed | — | grep `service_role` in `apps`, `packages`, `services`: comments only; Storage uses the Storage S3 key. *Dashboard:* no service-role variable | Nothing |
| SE-03 | No long-lived AWS keys | Policies and workflows | closed in repo | L | `ops/aws/scp-no-long-lived-keys.json`; OIDC trusts in `ops/aws/vercel-oidc-trust-*.json` and `github-*-trust.json`; workflows use `role-to-assume` (`ci.yml:196-198`, `db-backup.yml:45-47`). Not applied, AWS is not set up | Verify after D-02 |
| SE-04 | AWS account ID only in `ops/aws/` | Code and policies on main | closed | — | Trust policies use `<BEDROCK_ACCOUNT_ID>` placeholders; Semgrep `qmath-hardcoded-aws-account-id` | Nothing |
| SE-05 | Log and Sentry redaction | Redaction rules | partial | L | `packages/server/src/obs/redact.ts:4-35` redacts a deny-list of keys plus email, JWT, bearer and token patterns. `factory/agents/security.md` asks for an allow-list. `sendDefaultPii: false` (`sentry.ts:34`) | Accept, or move structured log fields to an allow-list |
| SE-06 | Missing hosted secrets | Variables the code reads vs *dashboard* | open | M | `qmath-web` lacks `SUPABASE_S3_*`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CONTENT_PREMIUM_READ_TOKEN`, `CONTENT_ENTITLEMENT_KEYS`, `NOTIFICATIONS_UNSUBSCRIBE_SECRET`, `RESEND_API_KEY`, `SENTRY_DSN`, `AWS_ROLE_ARN`, `AUDIT_BUCKET`. The readers fail closed (for example `packages/modules/src/content/privacy/export.ts:34`), so this is a readiness gap, not a leak | Fill platform-setup §2 before launch |
| SE-07 | CSP enforced | `QMATH_CSP_REPORT_ONLY` | open | M | *Dashboard:* `true` on both projects, so the header is `content-security-policy-report-only` (`security.ts:52-53`) | Review reports, then set `false` in prod (D-12) |
| SE-08 | Storage S3 key (`SUPABASE_S3_*`) | Who reads it, what it reaches, rotation | open | M | The Storage S3 key bypasses Storage RLS and reaches every bucket, including `gdpr-exports` and `exam-artifacts` (C-13). Web reads it (`apps/web/app/api/internal/jobs/jobs.ts`, exports, exam artifacts, tutor packs). Admin code also reads it for CMS asset uploads and `client.json` (`packages/modules/src/content/admin/assets.ts`, `packages/modules/src/admin/client-config/index.ts`). Not set on either project yet (*dashboard*). RB-04 (`runbooks/README.md:64-76`) has no step for this key or for the database login passwords | Hold it only in the projects that need it; add a rotation step for it and for the login role passwords to RB-04 |
| SE-09 | GitHub secrets and the `prod` environment | Secrets the workflows use; environment protection (ADR-0048) | not verified (dashboard) | M | Workflows use `VERCEL_TOKEN`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `DEV_DATABASE_URL`, `PROD_DATABASE_URL`, `OPS_GITHUB_TOKEN`, `VERCEL_AUTOMATION_BYPASS_SECRET` and the backup passphrases (grep `secrets.` in `.github/workflows/`). Their scope and the `prod` environment's reviewers and branch rule are dashboard settings (§11) | Maintainer confirms that the tokens are scoped to environments and that `prod` needs the maintainer's approval on `main` only |

## 8. EU residency of every subprocessor (README §11.6)

| ID | Subprocessor | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| EU-01 | Vercel | Function region, CDN content, log retention | partial | L | `fra1` in all three `vercel.json`. Public CDN content is non-personal (C-13). Log retention and drains are "to confirm" (`docs/operations/retention.md:40-41`) | Confirm log retention in the dashboard |
| EU-02 | Supabase (DB, Auth, Storage) | Region, Auth mailer | partial | M | *Dashboard:* `eu-central-1` (ADR-0050). No custom SMTP is set or documented (grep `smtp` in `docs/operations`, `supabase/config.toml`: none), so Auth emails go through Supabase's built-in mailer, which is rate-limited and not meant for production. It may deliver only to team members, which would block real sign-ups; this is not verified (§11). Log retention "to confirm" (`retention.md:42`) | Check the mailer's limits; set custom SMTP through Resend EU before launch (D-10) |
| EU-03 | AWS (Bedrock, backup, audit) | Policies in repo, applied state | open | **H** | `scp-bedrock-eu-only.json` and `scp-region-lock.json` limit Bedrock to `eu.` profiles and six EU regions; invocation logging off (`bedrock-account-setup.md:10`). Nothing is applied: no AWS account (*dashboard*) | D-02 |
| EU-04 | Anthropic via Bedrock | Subprocessor status | open | M | README §11.6 says "Anthropic is not a subprocessor when reached through Bedrock (confirm)" | DPO confirms in the DPIA (D-11) |
| EU-05 | Stripe | Entity and setup | open | L | Not set up (`platform-setup.md:16`, "Later") | Create the account under Stripe Payments Europe |
| EU-06 | Resend | API host and region | open | M | Code calls `https://api.resend.com/emails` (`packages/modules/src/notifications/dispatcher/resend.ts:50`); the EU region depends on the sending domain's region. Not set up | Create the domain in the EU region; DPO checks the DPA (D-10) |
| EU-07 | Sentry | EU-only DSN | partial | L | Code accepts only `*.ingest.de.sentry.io` DSNs (`packages/server/src/obs/sentry.ts:5,117`). Not set up | Set up in the EU region; confirm retention (F-16) |
| EU-08 | PostHog | Code and retention | partial | M | No PostHog code exists yet, so no data flows. README §11.5 has no retention row (F-16) | F-16 |
| EU-09 | Google, Microsoft, Apple | Social sign-in | closed (not in use) | — | Not configured (`platform-setup.md:16`, PLT-05 later) | Review when PLT-05 ships |
| EU-10 | GitHub | Personal data in CI | closed | — | CI and e2e use synthetic data (`ci.yml:162-167`); the backup workflow moves dumps without reading them | Nothing |

## 9. Round 4 findings

| ID | Finding | What I checked | Result | Risk | Evidence | To close |
|---|---|---|---|---|---|---|
| F-01 | GDPR export has no delivery or 7-day expiry; files are never deleted; copies survive erasure | XCT-01 e2e and retention gaps | open | **H** | Nothing zips the parts, sets READY or emits `user.export.ready`; `tests/e2e/gdpr/choreography.spec.ts:120-121` (`test.fail`).<br>`signExportUrl` answers 503; `apps/web/app/api/profile/v1/profile-api.ts:28`.<br>Export parts outlive erasure; `choreography.spec.ts:238-239` (`test.fail`).<br>Nothing sets `expires_at` or deletes objects; `docs/operations/retention.md:56` (gap 2) | Build assembly, signed download, 7-day expiry and deletion on erasure (D-05) |
| F-02 | Inactivity: `last_active_at` never written; no inactivity job | Writes to the column | open | M | Only the default in `20261211160000_profile_schema.sql:22`; grep finds reads only (`profile/admin/index.ts:129`, `profile/privacy/index.ts:22`); `retention.md:55` (gap 1) | Write activity first, then add the job (D-07) |
| F-03 | `auth.audit_log_entries` keeps the email after erasure | XCT-01 e2e | open | **H** | `choreography.spec.ts:216-217` (`test.fail`: no foreign key to `auth.users`, rows survive) | Purge the user's rows in the erasure job, or the DPO accepts a short Auth log retention (D-06) |
| F-04 | Dead-letter alert not wired; `notifications_email_dlq` deletes after 14 days | Alert job and DLQ purge | open | M | `docs/operations/alerts.md:29` (the check behind `dead-letter-depth` does not exist; Sentry not set up); `20261214130000_notifications_dispatcher.sql:31` (`interval '14 days'`) | Wire the alert with Sentry; keep the email DLQ at least 30 days (D-08) |
| F-05 | Admin is not subscribed to `content.published`, so CMS publish audit outcomes end as UNKNOWN | Subscriptions vs contract | open | M | Contract: `events.md:89,159`. Built: `20261211101103_platform_events.sql:90-91` has no `content.published` for `admin_events`; `platform.subscriptions` on the local DB at main confirms | Add the subscription and the admin handler |
| F-06 | `x-correlation-id` accepts a leading `_`, `.` or `-`, which the event contract rejects, so the route answers 500 | Both patterns | open | L | `packages/server/src/http.ts:19` `/^[A-Za-z0-9._-]{8,64}$/` vs `packages/contracts/src/events/primitives.ts:8` `/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/` | Require an alphanumeric first character in `http.ts` |
| F-07 | Premium exam stems visible in `GET /api/exams/v1/exams/{attemptId}` | Tier checks per handler | open | L | `startExam` checks premium (`packages/modules/src/exams/api/handlers.ts:184`). `getExam` (`:225-240`) only re-reads the caller's own attempt, with no tier check, so a student who downgrades keeps the stems of exams they already started | Check the entitlement in `getExam`, or accept |
| F-08 | CMS cannot write multiple-choice options | CMS schema and contract | open | L | `packages/modules/src/content/admin/http.ts:48-59` (strict object, no `options`); `packages/contracts/openapi/admin.yaml:1242-1250` | Contract change (`/v1` addition), then the schema |
| F-09 | `listCharges` shows failed charges as refundable; `refund.issued` can be emitted twice | Charge mapping and refund path | open | M (charges), L (refund event) | `billing/stripe/index.ts:77-84` drops the charge status, and `billing/admin/index.ts:133-140` sets `refunded` from amounts only, so a failed charge looks refundable. The refund runs inside `ctx.idempotent(..., { stripe: true })` (`billing/admin/index.ts:228`; `packages/server/src/idempotency.ts:78-96`). A duplicate `refund.issued` needs the outbox commit to succeed, the completion write to fail, and a retry after the 300 s lease | Map `status` in `chargeOf`; write the event once per `refundId` |
| F-10 | Deferred exercises can stick; `durationSec` is 0 for exercise attempts | Drain and event fields | open | L | A deferred row is only updated by the drain (`exams/symbolic/drain.ts:142-144`); after five reads the message dead-letters and nothing resets the row (`drain.ts:43-49`). `exercise.attempted` sends `durationSec: 0` (`exams-repo.ts:124`). `exam.graded` measures it (`exams/autosubmit/submit.ts:25`) | Sweep old `GRADING_DEFERRED` rows; measure exercise duration (needs a contract change) |
| F-11 | DB integration suite flakes under file parallelism | Config and publisher lock | open | L | `packages/modules/vitest.integration.config.ts` sets no `fileParallelism`; the publisher takes one global advisory lock (`content/publisher/index.ts:19`) | Run integration files serially |
| F-12 | Local sign-up: `/auth/callback` redirects to `localhost` while cookies are on `127.0.0.1` | e2e | open | L | `apps/web/app/auth/callback/route.ts:9-11`; `tests/e2e/journeys/student.spec.ts:63-64` (`test.fail`). Local dev only | Use `APP_BASE_URL` for the redirect origin |
| F-13 | `client.json` has `s-maxage=60` and no `max-age`, so browsers may cache the maintenance state heuristically | Upload headers | open | L | `packages/modules/src/admin/client-config/index.ts:23,82` | Add `max-age=0` (or `no-cache`) |
| F-14 | Content could not create exam templates; duration limits disagree | Contract vs table | open (in progress) | L | Fix in progress on `feat/cms-exam-templates` (not reviewed here). Contract `admin.yaml:1371` allows 28800 s; `20261212204000_exams_schema.sql:101` checks at most 14400 s | Align the two in that branch |
| F-15 | Tutor and Bedrock untested end to end | QA-01 suite | open | M | `tests/e2e/journeys/student.spec.ts:76-77` (`test.skip`: no Bedrock). The risk is cost and readiness, not data or privilege | After D-02, run the tutor journey and the cap against dev Bedrock (D-14) |
| F-16 | PostHog and Sentry retention unconfirmed | Retention page | open | M | `retention.md:45-46` (Sentry "to confirm"; PostHog "gap 3") | DPO sets both at 30 days or records the value (D-09) |

## 10. High-risk rows open

13 rows rated **H** are open or partial: G3, R2, S6-1, S6-2, S6-3, S6-7, C-05, C-12, A-05, A-07, EU-03, F-01, F-03. They are 8 distinct issues:

1. Admin database URL in the student plane (A-05). D-01.
2. Every module database URL is full-power for its module (C-05). D-18.
3. AWS not set up: no SCPs, audit copy or erasure ledger (S6-1, EU-03, A-07, S6-3, part of S6-2). D-02.
4. No working backup (R2). D-02 and Supabase Pro for prod.
5. GDPR export incomplete (F-01, S6-2). D-05.
6. Auth audit log keeps the email after erasure (F-03). D-06.
7. No edge rate limits or WAF rules (G3, S6-7). D-04.
8. No pen test, STRIDE pass or DPIA (C-12). D-13.

## 11. What I could not verify

- Any hosted setting beyond the facts listed in §1: Supabase Auth settings (TOTP on, the access-token hook enabled, redirect URLs), Vercel Firewall rules, Spend Management, log retention, preview-environment scoping of the database URLs.
- Whether Supabase's built-in mailer delivers to addresses outside the team (EU-02).
- GitHub: the scope of `VERCEL_TOKEN`, `SUPABASE_ACCESS_TOKEN` and the other workflow secrets, and the `prod` environment's protection rules (SE-09, ADR-0048).
- Why the admin consumer fails on hosted dev (A-08).
- Stripe, Resend, Sentry and PostHog settings: none exists yet.
- The DPAs and SCCs of each subprocessor; that is a DPO task.
- The `feat/cms-exam-templates` branch (F-14).
- I did not run the escalation in A-05 end to end. I proved each step separately: the settable settings (C-05) and the policies that trust them.

## 12. Decisions needed from the PO

| ID | Decision | Open rows | Accept or fund | Blocks launch | Recommendation |
|---|---|---|---|---|---|
| D-01 | Remove `ADMIN_DATABASE_URL` from `qmath-web` | A-05, A-08 | Fund (small change) | yes | Point the admin consumer call (`platform_events.sql:238-269`) at `qmath-admin`, or give the web consumer its own login role with only its queue, `processed_events` and `tombstones`. Then rotate the admin login role's password and update `qmath-admin`. Check `admin.admins` and `admin.audit_log` for rows nobody expects |
| D-02 | Set up the AWS account (Bedrock, off-site backup bucket, audit bucket, OIDC trusts) | R2, S6-1, S6-2, S6-3, A-07, EU-03, SE-03, F-15 | Fund (inside the USD 300/month vendor budget) | yes | Do it now. It blocks backups, the audit copy, erasure finalisation and the tutor. Add a dev-admin OIDC trust |
| D-03 | G2: keep admins on the student auth instance | G2, A-04 | Accept, or fund a second Supabase project (+ USD 10/month) | yes, until the allowlist exists | Accept for launch, on the condition that the admin IP allowlist is configured and recorded. Revisit at 10k |
| D-04 | G3: no managed WAF rule set | G3, S6-7 | Accept | yes, until the rules exist | Accept, on the condition that Firewall rate limits exist and are recorded before launch. Revisit Vercel managed rulesets at 10k |
| D-05 | Finish the GDPR export (assembly, signed URL, 7-day expiry, deletion on erasure) | F-01, S6-2 | Fund | yes | Art. 15 has no "later". The admin export route (`apps/admin/app/api/admin/v1/users/[userId]/exports`) uses the same pipeline, so it is no fallback |
| D-06 | Auth audit log keeps the email after erasure | F-03 | Fund a purge, or accept with a short log retention | yes | Fund the purge in the erasure job; ask the DPO about the Supabase Auth log retention |
| D-07 | Inactivity erasure not built | F-02 | Accept for launch with a dated task | no | Accept: the first erasure is due 24 months after sign-up. Build the activity write first, within 6 months |
| D-08 | Dead-letter alert and the 14-day email DLQ purge | F-04 | Fund Sentry setup; decide the DLQ retention | no | Wire the alert before launch; keep the email DLQ 30 days, like the outbox |
| D-09 | PostHog and Sentry retention | F-16, EU-07, EU-08 | DPO decides | no | 30 days for both, recorded in README §11.5 through a new ADR if it changes the schedule |
| D-10 | Email path for Auth and notifications | EU-02, EU-06 | Fund (Resend plan) | yes | Resend in its EU region as custom SMTP for Supabase Auth too; DPO checks the Resend DPA |
| D-11 | Anthropic's status behind Bedrock | EU-04 | DPO decides | yes (DPIA gate) | Record it in the DPIA before launch |
| D-12 | Enforce CSP | SE-07 | Accept a date | no | Enforce in prod at launch after one week of clean reports on dev |
| D-13 | External pen test, STRIDE pass and DPIA (README §11.7, ADR-0037) | C-12 | Fund | yes | Fund one pen test of identity flows and the admin app before launch; it is already a launch gate |
| D-14 | Tutor launch gate | F-15, S6-6 | Accept or delay the tutor | no, if the tutor launches disabled | Run the tutor journey and the spend cap against dev Bedrock first. If that cannot happen before launch, launch with the tutor disabled by flag |
| D-15 | No vendor SLA below Supabase Team and Vercel Enterprise | R7 | Accept | no | Accept; the SRS already calls 99.5 % best effort |
| D-18 | Module database URLs are full-power for their module | C-05, S6-7 | Accept, or fund narrower login roles | yes, until decided | Accept for launch and record it in the DPIA: the URLs are secrets in Vercel only, rotated by RB-04 (SE-08). Fund narrower login roles for jobs and consumers if the pen test finds a server-side injection path |

### Tasks (no decision)

- **T-01:** the maintainer deletes the stale branch `origin/docs/org-bootstrap-runbook` (SE-01).
- **T-02:** fix the medium bugs before launch: CMS publish audit (F-05) and failed charges shown as refundable (F-09).

## 13. Close-out (2026-12-22)

Checked against `main` at `35df879`, in the code and not only in PR titles. "Row n.n" is a row of the [launch checklist](../operations/launch-checklist.md), which tracks the work from here on.

- **Fixed:** the change is on `main`.
- **Accepted:** the PO accepted the risk. The decisions are in [`security/dpia.md`](security/dpia.md) §7.
- **Tracked:** still open. The named checklist row must be done before launch.
- **Not fixed:** still open and with no launch row. None of these is rated H.

### 13.1 High rows

| ID | Status | Evidence or checklist row |
|---|---|---|
| G3, S6-7 | Accepted (D-04) on a condition; **tracked** | The Firewall rate limits do not exist yet: row 1.6. S6-7 also needs SE-07 (row 1.11), A-04 (row 1.7), C-05 and A-05 |
| R2 (and S6-8) | **Tracked** | No off-site dump exists: rows 2.1, 2.2, 2.4 and 2.5 |
| S6-1, EU-03 | **Tracked** | AWS is not set up, so no SCP is applied: row 2.1. The subprocessor items are in §13.2 |
| S6-2 | Code fixed; **tracked** | F-01 and F-03 are fixed. Export and erasure still have to run on dev: rows 1.9 and 1.10 |
| S6-3, A-07 | **Tracked** | No audit copy runs: rows 2.1 and 2.3. `ops/aws/` still has no trust policy for the dev admin app, only for prod admin |
| C-05 | Accepted (D-18); **tracked** | The DPO still has to sign: row 1.2 |
| C-12 | Pen test accepted (D-13, ADR-0051, #278); STRIDE pass done (#280); **tracked** | The DPIA is a draft: row 3.4. The STRIDE findings: row 1.4 |
| A-05 | Code fixed (#266); **tracked** | Web connects as `qm_admin_consumer`, which has no rights on `admin.admins` (`20261225100000_admin_consumer_role.sql`). Until the hosted steps are done, `qmath-web` may still hold the old URL: row 1.1 |
| F-01 | Fixed (#268); **tracked** | `profile/gdpr-orchestrator/exports.ts` zips the parts, sets `READY` and `expires_at`, emits `user.export.ready` and deletes after 7 days. Erasure deletes the user's exports. `choreography.spec.ts` has no `test.fail` left. Run on dev: row 1.9 |
| F-03 | Fixed (#267); **tracked** | `profile.purge_auth_audit_log` runs in the finalisation transaction (`20261225120000_profile_auth_audit_purge.sql`). Run on dev: row 1.10 |

### 13.2 Other open rows of §2 to §8

| ID | Status | Evidence or checklist row |
|---|---|---|
| G1 | **Not fixed** (gap accepted in ADR-0043) | A premium lesson still calls `GET /api/content/v1/access` when the entitlement cookie is missing (`apps/web/features/lessons/bundles.ts`). Free lessons are not affected. Decide before billing launches |
| G2, A-04 | Accepted (D-03) on a condition; **tracked** | Row 1.7 |
| R4 | **Tracked** | Row 2.12 |
| R7 | Accepted (D-15) | The uptime monitor: row 2.10 |
| S6-5, EU-08 | **Tracked** | No PostHog code exists, so no data flows. Retention: F-16 |
| S6-6 | **Not fixed** | The one-active-stream check is still check-then-reserve (`tutor/stream/handler.ts`, marked `shortcut:`). The tutor is off at launch. Fix before the tutor launches |
| A-08 | Code changed (#266); **tracked** | The consumer has its own login role. Not confirmed on dev: row 1.1 |
| SE-01 | **Tracked** | The branch still exists: row 3.9 |
| SE-05 | **Not fixed** | `packages/server/src/obs/redact.ts` is still a deny-list. L; the PO has not accepted it |
| SE-06 | **Tracked** | Row 2.11 |
| SE-07 | **Tracked** (D-12) | Row 1.11 |
| SE-08 | Fixed (#279) | RB-04 has the steps for the Storage S3 key and the login passwords |
| SE-09 | **Tracked** | Checked with `gh`: no `prod` environment, no branch protection on `main`, and the `dev` environment accepts any branch: row 2.14. The deploy secrets are scoped to `dev`; none is set for the whole repository |
| EU-01 | **Tracked** | Vercel log retention is still "to confirm" in `retention.md`, and the privacy page needs the value: row 3.5 |
| EU-02, EU-06 | **Tracked** (D-10) | Row 2.8. Supabase log retention is a DPO question: row 3.4 |
| EU-04 | **Tracked** (D-11) | DPO question 1 in the DPIA. It may stay open while the tutor is off: row 3.4 |
| EU-05 | Not needed at launch | Billing is off. Create the account before billing launches |
| EU-07 | **Tracked** | Row 2.9 |

### 13.3 Findings F-02 and F-04 to F-16

F-01 and F-03 are in §13.1.

| ID | Status | Evidence or checklist row |
|---|---|---|
| F-02 | **Not fixed**; accepted for launch (D-07) | Still no write to `last_active_at` and no job. Tasks PRF-03a and PRF-03b, due within 6 months of launch: row 3.8 |
| F-04 | Fixed (#277); **tracked** | The `queue-metrics` job sends `dead-letter-depth` to Sentry (`apps/web/app/api/internal/jobs/internal.ts`). The notification dead letters are kept 30 days (`20261226101000_notifications_dlq_retention.sql`). It sends nothing until Sentry exists: row 2.9 |
| F-05 | Fixed (#276) | `admin_events` subscribes to `content.published`, and `admin.complete_publish_job` writes the outcome (`20261226100000_admin_publish_completion.sql`) |
| F-06 | Fixed (#265) | `CORRELATION_PATTERN` in `packages/server/src/http.ts` needs a letter or digit first |
| F-07 | Fixed (#265) | `getExam` answers `TIER_REQUIRED` for a finished attempt with premium questions. A running attempt keeps its questions, by user decision |
| F-08 | Fixed (#284) | `options` is in `admin.yaml`, the CMS schema and form, and the exams question bank |
| F-09 | Charges fixed (#265); refund event **not fixed** (L) | Failed charges are not listed and cannot be refunded. `refund.issued` is still written without a check on `refundId` (`billing/admin/index.ts`), so the rare retry in §9 can still emit it twice. Billing is off at launch. Fix before billing launches |
| F-10 | Stuck exercises fixed (#283); duration **not fixed** (L) | Deferred exercise checks become `NOT_GRADED` after 7 days. `exercise.attempted` still sends `durationSec: 0` (`exams/repo/exams-repo.ts`), which needs a contract change. **Related gap:** an exam item in `PENDING_SYMBOLIC` whose message dead-letters has no such expiry, so that exam stays partly graded unless someone re-drives the queue (RB-07) before the dead letter is purged after 14 days |
| F-11 | Fixed (#265) | `fileParallelism: false` in `vitest.integration.config.ts` |
| F-12 | Fixed (#258) | `/auth/callback` redirects with a relative `Location`. The `test.fail` in `student.spec.ts` is gone |
| F-13 | Fixed (#265) | `client.json` is published with `public, max-age=0, s-maxage=60` |
| F-14 | Fixed (#262) | The CMS creates exam templates and refuses more than 14400 s, like the table. The contract keeps 28800 as its maximum and documents the lower server limit, by maintainer decision |
| F-15 | **Tracked** (D-14) | Never run against Bedrock. The tutor stays off at launch: row 2.15. Run it before the tutor launches |
| F-16 | **Tracked** (D-09) | The PO accepted 30 days. The DPO still has to confirm: row 3.4 |

Tasks: **T-01** is open (row 3.9). **T-02** is done for F-05 and for the charges in F-09.
