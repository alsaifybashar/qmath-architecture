# Qmath — SRS Traceability Matrix

Each SRS requirement has a stable ID (the SRS itself is unnumbered; IDs are assigned here from its bullets). The "Component(s)" column describes the **Vercel + Supabase design v2.0** ([`README.md`](README.md), [ADR-0043](adr/ADR-0043-managed-platform-vercel-supabase.md)). Gaps G1–G3 are explained in [`hosting-alternatives.md`](hosting-alternatives.md) §6. The AWS v1.1 matrix is at tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/traceability.md). Source: `SRS.md`.

Status: **✔** met, **◐** met with a documented compromise.

## Business & constraints (C)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| C-01 | B2C at launch; future university licences, teacher accounts, institutional SSO, multi-tenancy without redesign | `tenant_id` on every user-scoped row with RLS, `qm:roles`/`qm:tenant` claims from the access-token hook, `adaptive.class_id` reserved for teacher views, Supabase SAML SSO for institutions (README §4.3, §5.1, §5.6) | ✔ |
| C-02 | Freemium + paid tier (SEK 100–200/mo); subscription lifecycle; Stripe; no card data stored | Billing module: Stripe hosted Checkout/Portal, signed webhook → `billing_stripe` queue → processor, `subscription.changed` (outbox), per-module entitlement copies, HMAC entitlement cookie for premium lessons, AI tier quotas (README §5.10, §5.2) | ✔ |
| C-03 | Desktop-first responsive web app; no native/PWA at launch | Next.js apps `apps/web` and `apps/admin` on Vercel (README §9) | ✔ |
| C-04 | English + Swedish UI and content; i18n built in | en/sv message bundles, per-locale CMS versions and bundles `/content/v1/{locale}/`, profile locale, bilingual email templates and problem messages (README §5.2, §5.8) | ✔ |
| C-05 | <1k students yr1, ~10k yr3, growth beyond without redesign | Vercel functions scale automatically; Supabase compute sizes up to 16XL and read replicas; per-route firewall limits; dynamic AI cap; modules can be split out later (README §8) | ◐ (G1) |
| C-06 | Budget USD 200–300/month at launch incl. AI; minimize idle/per-user cost | ≈ USD 198 at 1k (platform ≈ 91.5 + AI ≈ 106.5), idle ≈ 71, each less 10 with dev on Free (ADR-0053); dynamic AI cap at its full USD 120; Vercel Spend Management, Supabase spend cap, AWS Budgets on Bedrock (hosting-alternatives §7, README §13.2, §15) | ✔ |
| C-07 | 99.5% availability, daily backups, recovery within one working day | Supabase daily backups (7 d), nightly off-site `pg_dump` to S3 eu-north-1 (35 d), PITR from ≈ 10k, RB-01 restore with erasure-ledger replay, quarterly drill, uptime checks, SLOs; no vendor SLA below Supabase Team / Vercel Enterprise (README §12, §13.1) | ◐ |
| C-08 | Single region eu-central-1; EU-only AI inference fallback | Supabase `eu-central-1`, Vercel functions `fra1` (ADR-0050); Bedrock `eu.` profiles only, `scp-bedrock-eu-only` and the runtime role policy (README §2, `ops/aws/`) | ✔ |
| C-09 | Student data stored/processed in eu-central-1; off-site backups and the audit copy (admin audit log and erasure ledger) may be in another EU region | Postgres, Auth and Storage in Supabase `eu-central-1`; functions in `fra1` (ADR-0050); off-site and audit buckets in S3 eu-north-1; only static non-personal assets are cached globally (README §2, §11.6) | ✔ |

## Functional — Authentication & administration (FR-AUTH / FR-ADM)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| FR-AUTH-01 | Email/password sign-up with verified email | Supabase Auth email provider with confirmation, minimum password length 12; access-token hook creates the `identity_map` row and `qm:uid` fail-closed (README §5.1) | ✔ |
| FR-AUTH-02 | Google, Microsoft, Apple sign-in | Supabase Auth providers Google, Azure (Microsoft personal accounts), Apple; identity linking only on verified email (README §5.1) | ✔ |
| FR-AUTH-03 | Optional TOTP MFA, password reset | Supabase Auth TOTP MFA (optional for students), password reset email, refresh-token rotation, SSR session cookies (README §5.1, §9) | ✔ |
| FR-AUTH-04 | Self-service account deletion | `DELETE /profile/v1/me` with recent re-authentication, auth user banned and sessions revoked, 7-day grace, `user.deleted` fan-out, fail-closed erasure ledger in the Object Lock bucket, auth user deleted last (README §11.4) | ✔ |
| FR-ADM-01 | Separate admin app/domain, not reachable via student auth | Separate Vercel project and domain `admin.qmath.<tld>`, Firewall IP allowlist, admin role in `admin.admins` plus `aal2`; admins share the Supabase Auth instance (README §5.11) | ◐ (G2) |
| FR-ADM-02 | Admin MFA mandatory (TOTP or passkey/hardware key), authorization, audit logging | Mandatory TOTP and `aal2` for every admin route, role matrix, 10-min step-up, fail-closed INSERT-only `admin.audit_log` with nightly Object Lock copy; passkeys not native in Supabase Auth today (README §5.11, §11.2) | ◐ |
| FR-ADM-03 | Search/view/suspend/manage accounts, subscriptions, refunds | Admin routes → profile and billing admin interfaces; suspend bans the auth user and revokes sessions; Stripe refunds and cancellations (README §5.11, api.md §4.11) | ✔ |
| FR-ADM-04 | GDPR export & erasure from admin | Admin export/erasure routes with step-up and two-person approval (requester after 24 h while there is one admin, ADR-0048), profile orchestrator, erasure ledger, `gdpr-exports` bucket; long operations return `202 {jobId}` (README §11.4) | ✔ |
| FR-ADM-05 | System health & cost monitoring in admin | Admin health view (uptime, dead-letter depth, breaker states, availability figure) and cost view (daily Vercel, Supabase and AWS snapshot, live AI spend vs cap) (README §13.2) | ✔ |
| FR-ADM-06 | Feature flags & per-module maintenance mode without redeploy | `admin.flags` and `admin.maintenance` tables, `config.deployed` into each module's `maintenance_state` copy, 30 s server cache, `503 MAINTENANCE` middleware in `@qmath/server`, `/api/config/client.json` for the UI (README §4.5) | ✔ |
| FR-ADM-07 | Bilingual CMS: courses, lessons, visualizations, exam questions; Markdown, LaTeX, widgets; draft/review/published; versioning | Content module: versioned items per locale, draft/review/approved/published with reviewer ≠ author (except while there is one active admin, ADR-0054), signed uploads to `content-assets`, asynchronous publisher via the `content_publish` queue (`202 {jobId}`), `@qmath/render` sanitiser, widget registry (README §5.2) | ✔ |

## Functional — Learning & AI tutor (FR-LRN / FR-AI)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| FR-LRN-01 | Structured authored courses (not AI-generated) as source of truth | CMS-authored content published as immutable JSON bundles, served from the Vercel CDN (ADR-0012 intent); the student's own notes and bookmarks in `content.lesson_notes`, marks in books in `content.book_annotations` and `content.book_positions` (ADR-0067, README §5.2) | ✔ |
| FR-LRN-02 | Browser-side interactive graphs/3D/animations; no server-side viz compute | Widget bundles (KaTeX, three.js/D3) in the Next.js app; no server-side visualisation compute (README §9) | ✔ |
| FR-AI-01 | Contextual AI tutor (Claude via Bedrock, EU) using active lesson/exercise; LaTeX output | Streaming route handler (SSE), Bedrock Claude through `eu.` profiles via Vercel OIDC, lesson context packs, pipeline pre-flight → guardrail → reserve → route, golden set in CI, weekly sampled evaluation, `promptVersion`, KaTeX rendering (README §5.4, api.md §5) | ✔ |
| FR-AI-02 | Daily/monthly AI quotas per tier | `tutor.usage_counters` reserved in one transaction, tier quotas in `tutor.ai_limits`, per-user spend soft caps, tier projection from `subscription.changed` (README §5.4) | ✔ |
| FR-AI-03 | Route simple questions to cheaper models | Heuristic router plus Nova Micro classifier, routes R1/R2 Haiku 5.5, R3 Sonnet 5.5, prompt-cache toggles (ADR-0014, ADR-0035) | ✔ |
| FR-AI-04 | Global monthly AI spending cap | Dynamic cap (≤ USD 120) = Σ pool rows in `tutor.spend_pools`, monthly recompute, per-pool and global ladders, AWS Budgets backstop, `ai.spend.threshold.crossed` (README §5.4) | ✔ |
| FR-AI-05 | Store tutor Q&A for learning-difficulty insights, subject to privacy/retention | Scrubbed Q&A in `tutor.messages` (180 d), text-free `tutor.question.answered` → adaptive and analytics, invocation logging off in prod (README §5.4) | ✔ |

## Functional — Adaptive learning & analytics (FR-ADP / FR-ANL)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| FR-ADP-01 | Student profile: strengths, weaknesses, habits, interactions, time, achievements, scores, attempts | Adaptive schema (mastery, exam summaries, habits) fed by events; analytics curated tables for interactions (README §5.6, §5.5) | ✔ |
| FR-ADP-02 | Adaptive learning paths, questions, exam practice, recommendations | Adaptive engine recommendations, review dates per topic, `POST /adaptive/v1/practice-sets` → exams, `profile.mastery.updated` (README §5.6) | ✔ |
| FR-ADP-03 | Smart dashboard: progress, strengths/weaknesses, habits, "study next" | `/dashboard` shows the island, a card for each active course and the insights: "study next", strengths and weaknesses per topic, progress and habits (ADR-0063, ADR-0068; `/island` keeps them until LRN-102), from `GET /adaptive/v1/dashboard` (the precomputed `dashboard_summary`, mastery and the reviews due today), `GET /adaptive/v1/insights` and `GET /planner/v1/habits`; exam readiness on `/exams` from `GET /adaptive/v1/mastery` and the planner's exam date (README §5.6, §5.9) | ✔ |
| FR-ANL-01 | Async independent tracking pipeline; failures can't interrupt learning | Analytics route with fire-and-forget client, consent check, pseudonym swap, insert into `analytics.events_raw`; failures drop events only (README §5.5) | ✔ |
| FR-ANL-02 | Non-essential tracking requires consent | Consent ledger in profile, `user.consent.changed` → analytics consent cache; non-consented categories dropped; PostHog only with consent (README §5.5, §11.3) | ✔ |
| FR-ANL-03 | Product owners analyze consented interaction data | Curated and aggregate tables through a read-only `analyst` role; PostHog EU Cloud for consented UX funnels (README §5.5) | ✔ |

## Functional — Exams (FR-EXM)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| FR-EXM-01 | Timed practice exams, auto-submitted | Server deadline per attempt, `exam-autosubmit` job every minute, lazy submit on read, conditional `ACTIVE → SUBMITTED` (README §5.3) | ✔ |
| FR-EXM-02 | Randomized questions & numeric parameters | Question-bank projection from `content.published`, seeded PRNG parameters stored per attempt (README §5.3) | ✔ |
| FR-EXM-03 | Auto-grade MC, T/F, numeric (tolerance+units), symbolic (SymPy equivalence) | In-process MC/TF/numeric grading; Python SymPy function on Vercel, synchronous for single exercises within the timeout budget (`GRADING_DEFERRED` on timeout), asynchronous through the `exams_symbolic` queue on exam submit (`PARTIAL`) (README §5.3) | ✔ |
| FR-EXM-04 | AI grading of step-by-step/free-text with step feedback; counts against AI quota | `ai.grading.requested` → `tutor_ai_grading` queue → Bedrock Haiku → Sonnet, quota-counted, `ai.grading.completed` with `promptVersion`; final answer checked in code first, AI only for wrong or uncheckable answers; AI grades final, no human review; `NOT_GRADED` with the solution when the AI cannot grade (README §5.3, §5.4, ADR-0047) | ✔ |
| FR-EXM-05 | Exam results feed student profile | `exam.graded` (outbox) → adaptive, gamification, planner, analytics; AI grades count toward pass/fail and mastery when they arrive (README §5.3, ADR-0047) | ✔ |

## Functional — Planning & gamification (FR-PLN / FR-GAM)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| FR-PLN-01 | Study planner: deadlines, exam dates, to-dos | Planner routes and `planner.items` (README §5.7) | ✔ |
| FR-PLN-02 | Email (SES) and in-app reminders | `planner.reminders` + `planner-reminders` job → `planner.reminder.due` → notifications (Resend email, in-app inbox); the SRS names SES as an example (README §5.7, §5.8) | ✔ |
| FR-PLN-03 | iCal feed for Google/Outlook/Apple | `GET /api/planner/v1/ical/{token}.ics` (hashed token), CDN cache 15 min, firewall rate limit (README §5.7) | ✔ |
| FR-PLN-04 | Habit chains & progress indicators | `planner.habit_days` and `streaks` from learning events, `study.streak.updated`, `GET /planner/v1/habits` (README §5.7) | ✔ |
| FR-GAM-01 | City-building gamification driven by study events | Weekly islands instead of one city (ADR-0059). Gamification schema with an idempotent ledger (one row per credited thing) consuming learning events, `GET /gamification/v1/island`, `achievement.unlocked`, `city.level.changed` (README §5.9) | ✔ |

## Data collection & privacy (PRV)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| PRV-01 | Purpose-limited collection; opt-in consent banner; withdrawal any time | Consent banner + `PUT /profile/v1/me/consent`, append-only `profile.consent_log`, `user.consent.changed`; client telemetry limited to essential technical data without PII; **DPIA + DPO sign-off is a launch gate** (README §11.3) | ✔ |
| PRV-02 | Consented device/browser signals; skip unsupported | Analytics `deviceSignals` category gated by consent, client skips unsupported signals, Permissions-Policy header (README §11.3) | ✔ |
| PRV-03 | Pseudonymized analytics, IDs separated from PII | `qmathUserId` as the only internal key (the Supabase auth user ID only in `profile.identity_map`); `analytics.pseudonyms` readable only by the analytics role; pseudonym swap on ingest (README §4.3, §11.3) | ✔ |
| PRV-04 | Retention periods; aggregate then delete raw events | Retention schedule enforced by the nightly `retention-sweep`, daily partitions for raw events (30 d), curated 24 months, aggregates k ≥ 10, erasure ledger ≈ 100 d (README §11.5) | ✔ |
| PRV-05 | Student data access, export, erasure | Export/erasure choreography (`user.export.requested`, `user.deleted`, `gdpr.*`), privacy participant per module, `gdpr-exports` bucket, erasure ledger in the Object Lock bucket written before the auth user is deleted, ledger replay before any restore cut-over, breach runbook RB-09 (README §11.4) | ✔ |
| PRV-06 | Card data only at payment provider | Stripe hosted Checkout/Portal (SAQ-A), billing stores Stripe IDs only, restricted key in Vercel environment variables (README §5.10) | ✔ |
| PRV-07 | EU residency for storage, processing and AI inference | Supabase `eu-central-1`, Vercel `fra1` (ADR-0050), Bedrock `eu.` profiles only (SCP and role policy in `ops/aws/`), invocation logging off; EU cross-region inference and CDN caching of static assets recorded in the DPIA (README §2, §11.6) | ✔ |

## Non-functional (NFR)
| ID | Requirement | Component(s) | Status |
|---|---|---|---|
| NFR-01 | Independently deployable modules: auth, content, tutor, exams, analytics, planner, notifications, admin | Modular monolith: one schema and Postgres role per module, exported module interfaces, per-consumer queues, per-module maintenance flags. Modules are **not** deployed independently; the student and admin apps deploy separately (ADR-0043) | ◐ (G1) |
| NFR-02 | Failure isolation (tutor outage ≠ lessons/exams outage) | Static lessons and premium cookie checked at the edge, async AI and symbolic grading, per-consumer queues and dead-letter queues, circuit breakers, UI degradation via `client.json` (README §12.4) | ✔ |
| NFR-03 | Well-defined APIs + async events; future teacher dashboards, licences, languages, native apps | `contracts/api.md` (OpenAPI per module), `contracts/events.md` (outbox + `pgmq`), tenant-ready keys and claims | ✔ |
| NFR-04 | Serverless / pay-per-use; minimal idle cost | Vercel functions (pay per use), Supabase Pro with small fixed compute; idle ≈ USD 71/month, less 10 with dev on Free (README §15, ADR-0053) | ✔ |
| NFR-05 | Independent scaling per module | Functions scale per route; one shared database scales by compute size and replicas; per-consumer queue concurrency; Bedrock TPM sized per route (README §8) | ◐ (G1) |
| NFR-06 | HTTPS, encryption at rest/in transit, least-privilege IAM, managed secrets, WAF, rate limiting | TLS everywhere, encryption at rest by Supabase and S3, RLS and per-module Postgres roles, OIDC-federated AWS role, secrets in Vercel environment variables, Vercel Firewall custom rules and rate limits, STRIDE per module and a penetration test (README §11.1) | ◐ (G3) |
| NFR-07 | Mandatory admin MFA + admin audit logs | Mandatory TOTP and `aal2` for admins, fail-closed INSERT-only audit log with nightly Object Lock copy, quarterly access review (README §5.11, §11.2) | ✔ |
| NFR-08 | Network segmentation where applicable, cost-aware | Separate student and admin apps and domains, admin IP allowlist, per-module database roles and RLS; no private networking by decision (managed platforms) | ✔ |
| NFR-09 | Observability: errors, latency, uptime, AWS cost, AI tokens; dashboards and alarms | Sentry (EU), Vercel and Supabase metrics, uptime checks, fixed-cardinality counters in Postgres, AI token and cost counters, SLOs, alerts with runbook IDs, spend limits on every vendor (README §13) | ✔ |
| NFR-10 | Maintainability; maintenance tooling only for authorized devs/admins with MFA | Maintenance plan (README §14.4), runbook catalogue RB-01..RB-11 and PB-01..PB-05 ([`../operations/runbooks/README.md`](../operations/runbooks/README.md)), MFA on Vercel, Supabase, AWS and GitHub, break-glass rules, docs and ADRs | ✔ |
| NFR-11 | IaC (CDK), automated CI/CD, separate dev and prod | SQL migrations, `supabase/config.toml` and `vercel.json` in git (not CDK, by ADR-0043), GitHub Actions CI, migrations and promotion in a manual prod release (ADR-0052), separate dev and prod projects (README §14) | ◐ |
| NFR-12 | Daily backups, recovery process within one working day | Supabase daily backups, nightly off-site dump, PITR from ≈ 10k, RB-01 with erasure-ledger replay, quarterly restore drill, RTO target 2–4 h (README §12) | ✔ |

## Decisions → requirements

| Source | Component / decision | Requirements |
|---|---|---|
| ADR-0043 | Modular monolith on Vercel + Supabase in Stockholm; Claude through Bedrock EU | C-05, C-06, C-08, C-09, NFR-01, NFR-04, NFR-05, NFR-11 |
| ADR-0050 | Supabase in `eu-central-1` (Frankfurt), Vercel functions in `fra1`; the AWS account stays in `eu-north-1` | C-07, C-08, C-09, PRV-07 |
| ADR-0013 | Consent-gated, pseudonymous analytics | FR-ANL-01..03, PRV-01..04 |
| ADR-0014, ADR-0015, ADR-0035 | Model portfolio, quotas, spend cap, AI accounting | FR-AI-01..04, C-06, PRV-07 |
| ADR-0016, ADR-0036 | Tutor context packs, guardrails, evaluation | FR-AI-01, FR-AI-05, FR-EXM-04 |
| ADR-0047 | Final answer checked first, AI grades final, no human review, step-by-step solutions required | FR-EXM-03, FR-EXM-04, FR-EXM-05, FR-ADM-07 |
| ADR-0064 | Answer rules, feedback on typical errors, visual formula editor | FR-EXM-03, FR-LRN-01, FR-LRN-02, FR-ADM-07 |
| ADR-0028 | `qm:uid` from the profile identity map only, fail-closed | FR-AUTH-01/02, PRV-03, PRV-05, NFR-06 |
| ADR-0010, ADR-0012, ADR-0017–ADR-0019, ADR-0029, ADR-0032, ADR-0037, ADR-0040 (intent kept) | Outbox, static lessons, timed exams, audit, GDPR flows, erasure ledger, timeout budgets, incident response, readiness | FR-EXM-01..05, FR-ADM-02, FR-ADM-04, PRV-04, PRV-05, NFR-02, NFR-07, NFR-09, NFR-10, NFR-12 |
| hosting-alternatives.md §7 | Verified prices, 1k/10k/idle totals | C-06, C-05 |

## Open launch gates

Launch is blocked until each gate is closed and recorded in the readiness review.

| # | Gate | Owner | Source | Traces to |
|---|---|---|---|---|
| G-1 | **DPIA completed and DPO sign-off** on README §16 Q8–Q15, including DPAs with Vercel, Supabase, Resend, Sentry and PostHog | PO + DPO | ADR-0037 | PRV-01..07 |
| G-2 | **Assurance without a pre-launch penetration test**: the STRIDE pass ([`security/stride.md`](security/stride.md), per trust boundary with a module map) with every new M or H finding fixed or accepted, and the other compensating controls of ADR-0051. The external test (identity flows, access-token hook, admin app) comes before billing or the tutor launches, or at 1,000 registered students | Platform owner | ADR-0051 (supersedes the pre-launch test in ADR-0037) | NFR-06, NFR-07 |
| G-3 | **Readiness review** signed: roster named, alerts fired end to end, RB-01/02/03/06 and break-glass rehearsed, Bedrock quotas granted, exam-deadline load test (10× peak) passed | Platform owner, PO sponsor | ADR-0040 | NFR-09, NFR-10, NFR-05, C-07 |
| G-4 | Removed: AI grades are final, no calibration gate | — | ADR-0047 | — |
| G-5 | Removed: no human review, no grader role | — | ADR-0047 | — |
| G-6 | **Platform baseline**: Supabase prod project in `eu-central-1`, spend limits set on Vercel, Supabase and AWS, first dynamic AI cap published | Platform owner | ADR-0043, ADR-0050 | C-06, C-09 |

## Coverage check

All 62 requirement IDs in this matrix (C-01..09, FR-AUTH-01..04, FR-ADM-01..07, FR-LRN-01..02, FR-AI-01..05, FR-ADP-01..03, FR-ANL-01..03, FR-EXM-01..05, FR-PLN-01..04, FR-GAM-01, PRV-01..07, NFR-01..12) map to at least one component. Eight rows carry a documented compromise (◐): C-05, C-07, FR-ADM-01, FR-ADM-02, NFR-01, NFR-05, NFR-06 and NFR-11. Re-run this check whenever an ADR adds or removes a component.
