# STRIDE threat model, free launch

- **Date:** 2026-12-21. **Reviewed commit:** `8704b26` (origin/main, after round 5: D-01 #266, D-05 #268, D-06 #267, NTF-04a #269, the small fixes #265 and the restore fix #272).
- **Launch scope:** the free launch. The tutor and billing modules are off (maintenance on in prod), so Bedrock and Stripe are not called. Their rows below are kept for the launch that turns them on.
- **Why this exists:** README §11.7 and ADR-0037 ask for a STRIDE pass before launch. The external pen test is not done before launch (D-13, ADR-0051); this pass, the security review behind it and the Vercel Firewall rules are its compensating controls.
- **Method:** read-only review of the code paths named per boundary; §1a maps each module to its rows, so the pass also serves as the per-module STRIDE pass of README §11.7 (ADR-0051). No hosted service was called and no code was changed. Findings already in [`prelaunch-review.md`](../prelaunch-review.md) are cited by their row ID and not repeated. New findings are in §9.
- **Residual risk** is the risk that stays at launch with the listed controls in place: **H** (must not launch with it unless the PO accepts it in writing), **M** (fix before or soon after launch), **L** (track).

STRIDE letters: **S** spoofing, **T** tampering, **R** repudiation, **I** information disclosure, **D** denial of service, **E** elevation of privilege.

## 1. Trust boundaries

| ID | Boundary | Who is on the other side |
|---|---|---|
| TB-1 | Student browser → `qmath-web` (pages, server actions, `/api/{module}/v1/*`) | Anyone on the internet |
| TB-2 | Supabase Auth → Postgres (`profile.access_token_hook`) and the issued JWT → every route | Supabase Auth; anyone holding a token |
| TB-3 | Admin browser → `qmath-admin` (`/api/admin/v1/*`, the console) | Admins, and anyone who reaches the admin origin |
| TB-4 | `pg_cron`/`pg_net` → `/api/internal/consumers/*` and `/api/internal/jobs/*`; Vercel Cron → admin jobs | Anyone who can reach the internal routes |
| TB-5 | `qmath-web` → `qmath-grader` (SymPy) | Student answer text, through the exams module |
| TB-6 | Apps → Supabase Storage (Storage S3 key, signed URLs, premium reader token) | Holders of the key or of a URL |
| TB-7 | Module → module through the event bus (`<module>.outbox` → `pgmq` → consumer) | Every other module's code and database role |
| TB-8 | Apps → Postgres through the module login roles (`qm_<module>_login`) | Holders of a `<MODULE>_DATABASE_URL` |
| TB-9 | Third-party webhooks (Resend; Stripe when billing is on) → `qmath-web` | The provider, or anyone who forges its call |

## 1a. Module map

README §11.7 and traceability G-2 ask for a STRIDE pass per module. This pass is per trust boundary; every module's threats sit in the rows below. Rows that apply to every module: ID-01, ID-02, ID-07 (N-01), DB-01..DB-04, EV-01..EV-05, ED-01, ED-02.

| Module | Rows specific to the module | Not reviewed in this pass |
|---|---|---|
| profile | ID-03, ID-06, ID-08..ID-11 (sign-in, MFA, erasure); ST-02, ST-03 (exports); IN-01 (`gdpr-*` jobs) | — |
| content | ST-04 (premium), ST-05 (CMS uploads), ST-02; IN-01 (`content-publish`) | — |
| exams | GR-01..GR-04 (grader); ST-01, ST-02 (`exam-artifacts`); IN-01 (exam jobs) | — |
| tutor | ID-04 (entitlements); IN-01 (consumer) | The Bedrock call path and the AI cap: the tutor is off at launch (D-14) |
| analytics | ED-01 (beacon rate limit); N-01 (beacon); ID-04 | — |
| adaptive | N-01 (practice sets, dismiss); IN-01 (`adaptive-reconcile`) | — |
| planner | N-01 (items, iCal feed); IN-01 (reminder and digest jobs) | The iCal feed token (`/planner/v1/ical/{file}`) |
| notifications | WH-01 (Resend webhook); N-01 (inbox); IN-01 | The one-click unsubscribe HMAC token |
| gamification | N-01 (city placements); IN-01 (consumer) | — |
| billing | WH-02 (Stripe webhook); ID-04 (entitlements) | The Checkout and Portal paths: billing is off at launch |
| admin | AD-01..AD-08; IN-05 (Vercel Cron); AD-03 (admin consumer in web) | — |

## 2. TB-1 and TB-2: identity (sign-up, sign-in, MFA, `qm:uid`)

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| ID-01 | S | Forged or altered access token | Signature against the project JWKS, `iss`, `aud = authenticated`, `exp`, `role = authenticated`; ES256/RS256 only | `packages/authz/src/claims.ts:12-25` | L |
| ID-02 | S, E | Caller picks its own user ID (IDOR) | User ID only from `qm:uid` (ULID), never `sub`, the path or the body; policies match `auth.jwt() ->> 'qm:uid'` | `packages/authz/src/student.ts:28-41`; prelaunch C-06 | L |
| ID-03 | S, E | Token issued without `qm:uid`, or with a `qm:uid` the user chose | The hook is `security definer`, reads or creates the mapping, raises on any error, so no token is issued; only `supabase_auth_admin` may execute it | `supabase/migrations/20261211140000_platform_auth.sql:40-69`; `20261217120000_profile_user_created.sql:19` | L in code. The hook must be enabled on `qmath-prod` (launch checklist) |
| ID-04 | E | Tier or role claims trusted for access | `qm:tier` and `qm:roles` are fixed hints from the hook; entitlements are checked server-side; admin roles come from `admin.admins` | `platform_auth.sql:60-62`; `packages/authz/src/admin.ts:48-57` | L |
| ID-05 | I | Session token stolen by script in the page | Session cookies are `httpOnly`, `secure`, `SameSite=Lax`; there is no browser Supabase client. CSP is report-only until D-12 | `packages/authz/src/session.ts:35`; prelaunch SE-07 | M until CSP is enforced (D-12) |
| ID-06 | T | Open redirect after sign-in | `next` passes through `safeNextPath` | `packages/authz/src/session.ts:82-96`; prelaunch C-07 | L |
| ID-07 | T | Cross-site request with the student's session cookie | `SameSite=Lax` cookies; Next.js server actions check `Origin`. Student API routes accept the cookie with no `Origin` check, and the body parser ignores `content-type` | `apps/web/app/api/*/api.ts` (`accessToken`, for example `planner/api.ts:21-22`); `packages/server/src/http.ts:50-60,90-92` | **M**, new finding N-01 |
| ID-08 | S, D | Password guessing, TOTP guessing, sign-up and reset-mail abuse | Supabase Auth rate limits; password length 12 in the server action; email confirmation and TOTP in `config.toml`. Sign-in, sign-up, reset and MFA run as server actions on Vercel, so Supabase Auth sees Vercel's egress IPs, not the student's | `apps/web/features/account/actions.ts:25,38-43`; `supabase/config.toml:28-41` (local only) | **M**, new finding N-02; G3 |
| ID-09 | R | A student denies a consent or a deletion request | `profile.consent_log` is append-only; the DSR tracker records requests | README §5.1, §11.3 | L |
| ID-10 | E | A destructive self-service action with a stolen, older session | Export and erasure need a sign-in or MFA within 5 min (`requireRecentAuth`); erasure has a 7-day grace | `packages/authz/src/student.ts:43-48`; README §11.4 | L |
| ID-11 | I | Suspended or erasure-pending user keeps access | Erasure bans the auth user and revokes sessions; an access token already issued stays valid until it expires (1 h) | README §5.1, §11.4; `config.toml:28` | L |

## 3. TB-3: admin plane

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| AD-01 | E | A student token reaches an admin route | Order: valid `qm:uid`, then an `admin.admins` row (else 403), then `aal2`, then role, then step-up; roles never come from the token | `packages/authz/src/admin.ts:42-62`; prelaunch A-02 | L |
| AD-02 | S | Admin password phished; attacker signs in | TOTP is mandatory (`aal2`); step-up within 10 min for refunds, exports, erasure, suspend, flags and maintenance; the IP allowlist on `qmath-admin` (condition of D-03) | `admin.ts:56-60`; `apps/admin/middleware.ts` has no IP check, so the allowlist is a Vercel Firewall rule | M until the allowlist exists and is recorded (A-04, D-03) |
| AD-03 | E | Holder of a database URL plants an `admin.admins` row | D-01: web connects as `qm_admin_consumer`, which matches no admin policy and cannot run `admin.is_admin`; `ADMIN_DATABASE_URL` exists only in `qmath-admin` | `supabase/migrations/20261225100000_admin_consumer_role.sql:1-38`; `apps/web/app/api/internal/consumers/admin/consumer.ts:14-15`; `platform-setup.md` §1 step 7 | L once the D-01 rollout steps 3–5 are done on the hosted projects (launch checklist) |
| AD-04 | T | Cross-site request with the admin cookie | A cookie-authenticated state change needs an `Origin` in `ADMIN_APP_ORIGINS`; with none configured, every such request is refused | `packages/modules/src/admin/api/with-admin.ts:104-108` | L |
| AD-05 | R | An admin denies an action, or edits the log | Intent and outcome rows, fail-closed (`503 AUDIT_UNAVAILABLE`); INSERT-only grants; hash chain; nightly Object Lock copy | prelaunch A-06; `apps/admin/app/api/internal/jobs/audit-export/job.ts:21-24` | M until the AWS audit bucket exists and one `audit-export` run is green (A-07) |
| AD-06 | S | Spoofed client IP in the audit row | `x-vercel-forwarded-for`, then `x-real-ip`, then the first `x-forwarded-for` entry; Vercel sets the first two | `packages/modules/src/admin/domain/audit.ts:61-63` | L |
| AD-07 | E | A new admin row enrols its own TOTP | Only an account with a row that still needs `aal2` reaches enrolment | `apps/admin/components/console/require-admin.ts:40-44`; prelaunch A-03 | L (with AD-03 closed) |
| AD-08 | I | Admin reads student PII without trace | `pii.view` and `account.search` are audited | README §11.2 | L |

## 4. TB-4: internal consumer and job routes

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| IN-01 | S | Anyone calls `/api/internal/consumers/{module}` or `/api/internal/jobs/{job}` | Bearer `v1.<ts>.<HMAC-SHA256(CONSUMER_SECRET, "<name>.<ts>")>`, ±60 s, constant-time compare, current and previous secret; an empty secret never matches; an unknown job answers 401 | `packages/events/src/token.ts:24-39`; `apps/web/app/api/internal/jobs/internal.ts:52-62` | L |
| IN-02 | S | A token for one consumer opens another | The HMAC binds the module or job name. Jobs and consumers share one secret; no job name equals a module name today | `token.ts:9-11`; job names in `apps/web/app/api/internal/jobs/jobs.ts:111-172` | L. Keep job names distinct from module names |
| IN-03 | T | Captured token replayed | Valid for 60 s; a replay only triggers another idempotent drain | `token.ts:5,22` | L |
| IN-04 | I | `CONSUMER_SECRET` leaks from the database | The secret stays in Supabase Vault; `pg_net` queues only the short-lived token | `supabase/migrations/20261211101103_platform_events.sql:240-283` | L. Rotation: RB-04 |
| IN-05 | S | Anyone calls the admin Vercel Cron routes | `Authorization: Bearer $CRON_SECRET`, constant-time compare | `apps/admin/app/api/internal/jobs/cost-snapshot/job.ts:26`; `audit-export/job.ts:24`; `packages/server/src/compare.ts` | L |
| IN-06 | D | Flood of internal calls | Invalid tokens are refused before any database read; each drain reads at most 10 messages | `internal.ts:60`; `packages/events/src/drain.ts:13,113` | L (G3 covers the edge) |

## 5. TB-5: grader

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| GR-01 | S | Anyone calls the public `qmath-grader` URL | `Authorization: Bearer $GRADER_SECRET`, `hmac.compare_digest`; an empty secret refuses everything | `services/grader/api/grade.py:186-190` | L |
| GR-02 | E | Code execution through SymPy `parse_expr` (it uses `eval`) | A tokenizer admits only numbers, whitelisted names, single-letter symbols and operators before `parse_expr`; no builtins in the globals | `grade.py:41-76` | L |
| GR-03 | D | Expression bombs (`9^9^9^9`) | 2 KB per field, 16 KB body, a forked child with a 1 GB address-space limit, killed after 2 s, graded `UNDETERMINED` | `grade.py:25-28,133-166,192` | L |
| GR-04 | T | Grader answer altered in transit | HTTPS between Vercel projects; the verdict is applied only by the exams module | README §5.3 | L |

## 6. TB-6: Storage, the Storage S3 key and signed URLs

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| ST-01 | I | A student reads another student's export or exam artifacts through the Storage API | Only `content-published` and `client-config` are public and hold no personal data; no `anon` or `authenticated` policy on `storage.objects` | `supabase/migrations/20261214100000_platform_storage_buckets.sql:1-15`; prelaunch C-13 | L |
| ST-02 | I, T | The Storage S3 key leaks; it bypasses Storage RLS and reaches every bucket, `gdpr-exports` and `exam-artifacts` included | Server-side only, never in a request path for users; held as Vercel variables. Rotation steps are not written yet | `apps/web/app/api/internal/jobs/jobs.ts:51-58`; `packages/modules/src/content/admin/assets.ts:18-22`; prelaunch SE-08 | M until RB-04 covers the key and it sits only in the projects that need it (SE-08) |
| ST-03 | I | A download link is forwarded or logged | Export download URL lives 15 min (or less, to the 7-day expiry); the email carries no link | `packages/modules/src/profile/api/handlers.ts:21,173-174`; README §11.4 | L |
| ST-04 | I | Premium lessons read without an entitlement | Private `content-premium` bucket, read with a JWT for `qm_content_premium_reader` (audience `qm-content-premium`, no `/api` route accepts it), after the HMAC entitlement cookie | `platform-setup.md` §1 step 10; `apps/web/middleware.ts:18-24` | L. Free launch sells no premium; the token rotates yearly |
| ST-05 | T | A CMS upload replaces a public lesson | Uploads only through admin CMS routes (role, `aal2`, audit) | `packages/modules/src/content/admin/assets.ts`; README §5.2 | L |

## 7. TB-7 and TB-8: event bus and database roles

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| EV-01 | S | A module publishes an event as another module | Outbox `source` must equal `qmath.<schema>`; a trigger refuses a detail-type the module does not produce; consumers check `source` against the contract | `platform_events.sql:122-138,155-160`; `packages/events/src/drain.ts:79-91` | L |
| EV-02 | T | A module writes into another module's queue | Each role has select, update and delete on its own queue only, and insert on its own archive and dead-letter queue | `platform_events.sql:107-115` | L |
| EV-03 | T | Duplicate, reordered or replayed events change state twice | Idempotent on `meta.eventId` (`processed_events`), tombstone check, version guards; replays carry `replay-name` and skip external side effects | `packages/events/src/drain.ts:168-183`; events.md §2 | L |
| EV-04 | D | A poison message blocks a queue | After 5 reads it moves to `<queue>_dlq`. The dead-letter alert is not wired yet | `platform_events.sql:204-209`; prelaunch F-04 | M until the DLQ alert exists (F-04, D-08) |
| EV-05 | I | Personal data travels in events | Events carry IDs only; contract schemas are checked | README §2; events.md | L |
| DB-01 | E | Holder of a module URL acts as any student of that module, or as `system` | RLS stops application bugs, not a URL holder: every module role may set `qm.actor` and `request.jwt.claims` | prelaunch C-05 | **Accepted** (D-18): secrets in Vercel only, rotated through RB-04; recorded in the DPIA |
| DB-02 | E | A module reads another module's schema | Per-module NOLOGIN roles, no `BYPASSRLS`, no cross-schema grants; tested | prelaunch C-01..C-03 | L |
| DB-03 | I | Database traffic read in transit | `createModuleDb` pins Supabase's root CA and checks the host; Enforce SSL on the project | `packages/modules/src/db.ts:24-25`; `platform-setup.md` §1 step 7 | L |
| DB-04 | I | Preview deployments run branch code with production secrets | Today Preview and Production both point at `qmath-dev` (synthetic data) | `platform-setup.md` §2 step 6 | **M**, new finding N-04 |

## 8. TB-9 and the edge

| ID | STRIDE | Threat | Existing control | Evidence | Residual |
|---|---|---|---|---|---|
| WH-01 | S | Forged Resend bounce or complaint | Svix signature (HMAC over id, timestamp and raw body), ±5 min, provider event ID recorded once | `packages/modules/src/notifications/email-feedback/webhook.ts:10,22-35,76-94` | L |
| WH-02 | S | Forged Stripe webhook | Stripe SDK signature check, 256 KB limit. Billing is off at launch | prelaunch C-08; ADR-0044 | L (not reachable while billing is in maintenance) |
| ED-01 | D | Request floods, scraping, credential stuffing | Vercel Firewall rate limits (condition of D-04); body limits; the analytics budget per instance | `packages/server/src/http.ts:63`; `packages/modules/src/analytics/ingest/rate-limit.ts:17-24`; prelaunch G3 | M until the Firewall rules exist and are recorded (G3, D-04) |
| ED-02 | I | Internals leak in errors or logs | problem+json without internals; log and Sentry redaction (deny-list); `sendDefaultPii: false` | `packages/server/src/obs/redact.ts:5-43`; prelaunch SE-05 | L |
| ED-03 | T | Clickjacking, MIME sniffing, downgrade | `x-frame-options: DENY` is the working anti-framing control: `frame-ancestors 'none'` sits in the CSP, which is report-only until D-12. HSTS, `nosniff`, COOP | `packages/server/src/next/security.ts:56-67` (`x-frame-options` at :62) | L |

## 9. New findings

Rated M or H and not already a row in `prelaunch-review.md`. None is rated H.

| ID | Risk | Finding | Evidence | To close |
|---|---|---|---|---|
| N-01 | M | **Student API routes accept the session cookie without an `Origin` check.** Only `SameSite=Lax` stops a cross-site write. The JSON parser ignores `content-type`, so a page on the *same site* can send a cookie-authenticated `POST` with a `text/plain` body as a CORS "simple request", with no preflight. `PUT`, `PATCH` and `DELETE` always need a preflight, and no CORS configuration allows one, so they are not exposed. Once custom domains exist, any `*.qmath.<tld>` host (marketing site, status page, a taken-over subdomain) is same-site. Exposed: the `POST` routes without a mandatory `Idempotency-Key` (api.md §2.5; that header would force a preflight): `POST /profile/v1/me/exports`, planner `POST /items`, `/items/{id}/complete` and `/ical-feed`, `POST /gamification/v1/city/placements`, notifications `POST /inbox/{id}/read` and `/inbox/read-all`, adaptive `POST /practice-sets` and `/recommendations/{id}/dismiss`, `POST /exams/v1/exercises/{id}/attempts`, and the analytics beacon `POST /analytics/v1/events`. The admin plane already checks `Origin` (AD-04). On `*.vercel.app` there is no exposure: it is on the Public Suffix List | `apps/web/app/api/planner/api.ts:21-22` (same pattern in every `apps/web/app/api/*/api.ts`); `packages/server/src/http.ts:50-60,90-92`; `with-admin.ts:104-108` for the admin check | Before custom domains go live: refuse a cookie-authenticated `POST` whose `Origin` is not `APP_BASE_URL`, in the shared student route wrapper, as `with-admin.ts` does. Or require `content-type: application/json` on bodies |
| N-02 | M | **Auth abuse limits see Vercel's IPs, not the student's.** Sign-in, sign-up, password reset and TOTP verification are server actions that call Supabase Auth from the function. Supabase Auth's per-IP limits then count every student behind a few Vercel egress addresses: an attacker who stays under them guesses freely, and one who trips them locks everyone out. G3's list ("sign-in, tutor, analytics beacon, exports and webhooks") does not name sign-up, reset or MFA, and a rule on `/auth/v1/*` would not help, because that path is on Supabase's host, not Vercel's | `apps/web/features/account/actions.ts:38-43` (server-side `signInWithPassword`); `apps/web/features/account/session.ts:35` forwards client IP headers only to module routes, not to Supabase Auth | Vercel Firewall rate-limit rules per client IP on `POST` to `/{locale}/sign-in`, `/{locale}/sign-in/mfa`, `/{locale}/sign-up` and the password-reset page, recorded in platform-setup. Check the hosted Supabase Auth rate limits and set them for server-side calls. Consider CAPTCHA on sign-up (Supabase supports it) |
| N-03 | M | **The prod smoke check calls the admin app from GitHub's runners**, which the admin IP allowlist (D-03 condition) will refuse. A refused smoke check fails the prod job, and the job then rolls production back automatically, on every release | `.github/workflows/deploy.yml` "Smoke checks on production" (`smoke "$ADMIN_URL" $ADMIN_PATHS`) and the rollback step after it | **Resolved 2026-12-21 (user):** the prod smoke checks only `qmath-web`; the admin call and `PROD_ADMIN_URL` are removed from the prod job (`docs/launch-checklist` branch). After each prod release the maintainer signs in to the admin console from an allowlisted IP and opens the health view (launch checklist row 1.8). The dev job keeps its admin smoke: dev has no allowlist |
| N-04 | M | **Preview deployments get Preview-scoped secrets and run any branch's code.** Today Preview and Production both point at `qmath-dev`. If any `qmath-prod` value (database URLs, `CONSUMER_SECRET`, the Storage S3 key, `CONTENT_PREMIUM_READ_TOKEN`) is ever set for Preview, every pushed branch can read production data. Prelaunch §11 lists this as not verified, with no row | `docs/operations/platform-setup.md` §2 step 6 ("Set the environment variables for Production and Preview") | When `qmath-prod` exists: set every prod value for Production only; keep Preview on `qmath-dev`. Record the scoping in platform-setup and check it in the launch checklist |

Lower findings, for the record:

- **L:** RB-06 and the launch decision speak of a `tutor.enabled` flag. No module reads such a flag: the code switches the tutor and billing off with per-module maintenance (`QMATH_MAINTENANCE` or `PUT /admin/v1/maintenance/{module}`, RB-02). The launch checklist uses maintenance.
- **L:** jobs and consumers share `CONSUMER_SECRET` and one HMAC format, so a job named after a module would accept that consumer's token (IN-02).
- **L:** an access token stays valid for up to 1 h after a ban (ID-11).

## 10. Accepted risks

| Decision | Risk | Condition | Recorded |
|---|---|---|---|
| D-03 | Admins share the student Supabase Auth instance (G2) | The admin IP allowlist exists on `qmath-admin` and is recorded in platform-setup | [dpia.md](dpia.md) §7 |
| D-04 | No managed WAF rule set (G3) | Vercel Firewall rate-limit rules exist and are recorded | dpia.md §7 |
| D-13 | No external pen test before launch (C-12) | This STRIDE pass, the security review, the Firewall rules; revisit trigger in ADR-0051 | ADR-0051; dpia.md §7 |
| D-18 | Module database URLs are full-power for their module (C-05, DB-01) | Secrets in Vercel only; rotated through RB-04 | dpia.md §7 |
