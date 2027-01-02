# Qmath — Architecture (Vercel + Supabase)

> Status: **design v2.0** (2026-12-06), from [ADR-0043](adr/ADR-0043-managed-platform-vercel-supabase.md). It replaces the AWS design v1.1, which is kept at git tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/README.md).
> Requirements: [`../../SRS.md`](../../SRS.md). Traceability: [`traceability.md`](traceability.md). Contracts: [`contracts/api.md`](contracts/api.md), [`contracts/events.md`](contracts/events.md). Options and cost: [`hosting-alternatives.md`](hosting-alternatives.md).
> Where this document and an ADR disagree, the ADR with the higher number wins.

---

## 1. Purpose and how to read this

This is the starting point for developers and agents who build and operate Qmath, a bilingual (en/sv) web platform for university mathematics. It describes the platform, the 11 modules, and the cross-cutting rules for data, events, identity, AI, privacy, resilience, observability and delivery.

1. Read §2 (principles) and §3 (system overview).
2. Go to **your module's section in §5**: responsibilities, schema, routes, jobs, events, failure behaviour and SRS IDs.
3. Use [`contracts/api.md`](contracts/api.md) and [`contracts/events.md`](contracts/events.md) as the normative interfaces. CI checks them.
4. Before you change a decision, read the ADR and supersede it with a new one ([`adr/README.md`](adr/README.md)).

**In scope:** Vercel, Supabase, the single AWS account used for Bedrock and off-site storage, and the external integrations: Stripe, Google/Microsoft/Apple sign-in, email (Resend), Sentry, PostHog EU and GitHub Actions.
**Out of scope:** UI design, native apps and PWA (C-03).

The domain placeholder is `qmath.<tld>`.

---

## 2. Principles

1. **EU only (C-08, C-09, PRV-07).** Data is stored and processed in the EU: Supabase `eu-central-1` and Vercel functions in `fra1` (ADR-0050); the off-site backup and audit buckets are in S3 `eu-north-1`. Claude is called only through Bedrock `eu.` inference profiles. Static, non-personal assets may be cached on Vercel's global CDN.
2. **A modular monolith with hard module boundaries (NFR-01, NFR-03).** One codebase, 11 modules. A module owns one Postgres schema and writes only to it. Other modules use its exported TypeScript interface (synchronous reads and admin commands) or consume its events (asynchronous). No module reads another module's tables.
3. **Failures stay inside the module (NFR-02).** Lessons are static and render with every backend down. The tutor and Bedrock are never on the path of lessons or exams. Each consumer has its own queue and dead-letter queue, and each module has its own maintenance flag.
4. **Events carry IDs, not personal data.** Every event goes through the producing module's outbox. Analytics uses pseudonyms. Every privacy-relevant store has a retention period and an erasure handler.
5. **Cost is a design input (C-06).** AI spend has a hard, real-time cap. Fixed fees stay small (§15).
6. **Boring and documented (NFR-10).** One database (Postgres), one language family (TypeScript, plus Python only for SymPy), one deploy path (Git → Vercel, migrations through the Supabase CLI), one CI system (GitHub Actions).

---

## 3. System overview

```mermaid
flowchart LR
  S[Student browser] -->|HTTPS| WEB[Vercel project qmath-web<br/>app.qmath.tld, functions fra1]
  A[Admin browser] -->|HTTPS + IP allowlist| ADM[Vercel project qmath-admin<br/>admin.qmath.tld, functions fra1]
  WEB -->|static lessons, catalogue| CDN[(Vercel CDN cache)]
  WEB -->|SQL + RLS| DB[(Supabase Postgres<br/>eu-central-1)]
  ADM -->|server role, MFA aal2| DB
  WEB -->|sign-in| AU[Supabase Auth]
  ADM -->|sign-in + TOTP| AU
  WEB -->|tutor stream, AI grading| BR[AWS Bedrock<br/>eu. Claude profiles]
  WEB -->|symbolic grading| PY[Vercel Python function<br/>SymPy grader]
  DB -->|pg_cron + pgmq| JOBS[Outbox dispatch, queues,<br/>scheduled jobs]
  JOBS -->|consumer routes| WEB
  WEB --> MAIL[Resend email EU]
  ST[Stripe] -->|webhook| WEB
  DB -->|nightly dump| OFF[(S3 eu-north-1<br/>off-site + Object Lock)]
```

### 3.1 Request paths

```
Student browser ──HTTPS──► Vercel qmath-web (app.qmath.<tld>, Vercel Firewall)
   ├─ /*                          → Next.js pages (SSR/static), apps/web
   ├─ /content/v1/{locale}/...    → static lesson bundles, immutable, cached on the CDN (§5.2)
   ├─ /content/v1/premium/...     → same, behind an HMAC-signed entitlement cookie checked in middleware
   ├─ /api/{module}/v1/*          → Next.js route handlers (functions in fra1)
   └─ /api/tutor/v1/.../messages  → streaming route handler (SSE)
Student browser ──OAuth2 PKCE──► Supabase Auth (email, Google, Microsoft, Apple; optional TOTP)

Admin browser ──HTTPS──► Vercel qmath-admin (admin.qmath.<tld>, Firewall IP allowlist)
   ├─ /*                  → Next.js admin UI, apps/admin
   └─ /api/admin/v1/*     → route handlers: role check + aal2 + audit → module admin interfaces

Module code ──INSERT outbox (same transaction)──► pg_cron dispatcher ──► pgmq queue {consumer}_events ──► consumer route
Tutor module only ──ConverseStream / Converse──► Bedrock eu.* inference profiles (Vercel OIDC → AWS role)
Stripe ──webhook──► app.qmath.<tld>/api/billing/v1/webhooks/stripe (signature)
```

### 3.2 Repository layout

```
apps/web/                 student app (Next.js): pages, /api/{module}/v1 route handlers, consumer routes
apps/admin/               admin app (Next.js): admin UI, /api/admin/v1 route handlers
packages/modules/         the 11 modules: packages/modules/src/<module>/ (domain logic, repositories, public interface)
packages/server/          @qmath/server: problem+json, correlation IDs, pagination, idempotency, maintenance, ULIDs
packages/authz/           @qmath/authz: claim checks, roles, step-up
packages/contracts/       OpenAPI per module, event schemas (zod), generated types
services/grader/          Python SymPy grader, deployed as a Vercel Python function
supabase/                 config.toml, migrations/ (SQL, one folder prefix per module), seed.sql, tests/ (pgTAP)
ops/aws/                  IAM and SCP policies for the Bedrock account (bedrock-account-setup.md)
docs/                     architecture, ADRs, contracts, operations (runbooks)
backlog/, factory/        the agent backlog and harness
```

A module's code lives in `packages/modules/src/<module>/` so both apps can import its public interface. Apps contain only routing, rendering and request middleware.

### 3.3 Environments

| | local | dev | prod |
|---|---|---|---|
| Database and auth | `supabase start` (Docker) | Supabase project `qmath-dev` in its own Free organization (ADR-0053), synthetic data only | Supabase project `qmath-prod` (Small at launch), `eu-central-1` |
| Apps | `pnpm dev` | Vercel projects `qmath-*`: a preview per PR (not on `agent/*` and `loop/*`, ADR-0057) and a deployment of `main`, all against `qmath-dev` | Vercel projects `qmath-*-prod`, built only by a release (§14.1) |
| Domains | localhost | `*.vercel.app` previews, `app.dev.qmath.<tld>` | `app.qmath.<tld>`, `admin.qmath.<tld>` |
| Bedrock | mocked; optional dev role | dev role, Budgets cap USD 15/month | prod role, dynamic AI cap (§5.4) |
| Stripe | test mode | test mode | live, restricted key |
| Email | captured locally (Inbucket) | Resend test domain | Resend, `mail.qmath.<tld>` |
| Backups | none | none from Supabase (Free); nightly off-site dump | daily (7 d) + nightly off-site dump; PITR from about 10k students |

---

## 4. Platform building blocks

### 4.1 Components

| Concern | Choice |
|---|---|
| Web and API | Next.js (TypeScript strict, ESM) on Vercel Pro. Two projects: `qmath-web`, `qmath-admin` (dev); production has its own, `qmath-web-prod` and `qmath-admin-prod` (ADR-0052). Functions pinned to `fra1`. Default function timeout 30 s, tutor stream 120 s |
| Database | Supabase Postgres, one schema per module (§4.3). Row-Level Security on every table that a user-scoped client can reach |
| Auth | Supabase Auth: email with verification, Google, Microsoft (Azure provider), Apple, optional TOTP MFA (required for admins). Custom access-token hook adds `qm:uid` (§10) |
| Files | Supabase Storage: `content-assets` (CMS uploads), `content-published` (lesson bundles), `content-premium` (premium lesson bundles, private), `exam-artifacts` (AI-graded answers), `gdpr-exports`. Private buckets use signed URLs, except `content-premium`, which the premium route reads with a token for a role scoped to that bucket |
| Events and jobs | Per-module outbox table, `pgmq` queues, `pg_cron` schedules, `pg_net` to call consumer routes (§4.4, §7) |
| AI | AWS Bedrock `eu.` profiles (Haiku 5.5, Sonnet 5.5, Nova Micro router). Credentials through Vercel OIDC federation to an IAM role, no long-lived keys ([operations](../operations/bedrock-account-setup.md)) |
| Symbolic grading | Python 3.13 SymPy function on Vercel (`services/grader`), `fra1` |
| Email | Resend (EU), bilingual templates, one-click unsubscribe |
| Payments | Stripe Checkout and Customer Portal (hosted) |
| Observability | Sentry (EU data region), Vercel and Supabase metrics, uptime checks, PostHog EU for consented UX analytics (§13) |
| Delivery | GitHub Actions CI, Vercel Git integration, Supabase CLI migrations (§14) |

### 4.2 API layer

- Student routes are `/api/{module}/v1/...` route handlers in `apps/web`; admin routes are `/api/admin/v1/...` in `apps/admin` (ADR-0025). Breaking changes get `/v2`, served in parallel for at least one release.
- Every handler is wrapped by `@qmath/server` middleware: correlation ID (`x-correlation-id`), problem+json errors, body-size limit, maintenance check (`503 MAINTENANCE`), `Idempotency-Key` handling. Handlers never compress a body: Next.js drops their `content-encoding` header, and Vercel compresses JSON itself.
- Authentication is the Supabase JWT (`Authorization: Bearer` or the Supabase SSR session cookie). `@qmath/authz` reads `qm:uid`, roles and `aal`; `userId` never comes from the path or body.
- Timeouts follow ADR-0032 in intent: route budget > Σ(downstream timeout × attempts) + 1 s. Student routes finish within 10 s, admin routes within 25 s; longer operations return `202 {jobId}`.

### 4.3 Data layer

- **One schema per module**: `profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`, `admin`, plus `platform` (subscriptions, dispatcher, migrations bookkeeping).
- Each module's tables are owned by a per-module Postgres role. App code connects with that module's role, so cross-schema access fails at the database, not only in review.
- **Keys:** ULID primary keys (`text`, generated in code). Every user-scoped row carries `user_id` (the `qmathUserId`) and `tenant_id` (`'b2c'` at launch, C-01).
- **RLS:** user-scoped tables have policies on `user_id = (auth.jwt() ->> 'qm:uid')`. Server code that acts for the system uses the module role, never the Supabase `service_role` key in request paths.
- **Migrations:** plain SQL in `supabase/migrations/`, named `<timestamp>_<module>_<change>.sql`. Expand → backfill → contract, idempotent. A destructive statement (`DROP`, `TRUNCATE`, column type change) needs the `destructive-migration` label and the maintainer's explicit approval (ADR-0048), or the development loop's conditions in ADR-0056.
- **Retention:** TTL-like columns (`expires_at`) purged by the nightly `retention-sweep` job (§11.5).
- **Pseudonyms:** `analytics.pseudonyms(user_id → pseudo_id)` is readable only by the analytics module role (§11.3).

### 4.4 Event backbone

- Every event is a row in the producing module's `<module>.outbox` table, holding the full envelope ([`contracts/events.md`](contracts/events.md) §1). For the six critical events (ADR-0010) the row is written in the same transaction as the state change.
- The `platform.dispatch_outbox()` function runs every 10 s (`pg_cron`). It copies new outbox rows into one `pgmq` queue per subscribed consumer (`{module}_events`), using the subscription table `platform.subscriptions` (events.md §3), and sets `published_at`.
- Each consumer module has a route `POST /api/internal/consumers/{module}` (protected by a shared secret) that `pg_cron` calls through `pg_net` every 30 s, and that drains its queues in batches of 10: first `{module}_config` (`config.deployed` only), always, then `{module}_events` unless the module is in maintenance (ADR-0046). A message read more than 5 times moves to the queue's dead-letter queue (`{module}_events_dlq`, `{module}_config_dlq`).
- Consumers are idempotent on `meta.eventId` (`<module>.processed_events`, kept 7 d), apply version guards, drop events for tombstoned users and skip external side effects on replays.
- Outbox rows are kept 30 days. Replay re-enqueues rows to chosen consumers with a `replay-name` marker (RB-07).

### 4.5 Configuration and flags

- **Feature flags and maintenance:** `admin.flags` and `admin.maintenance` tables, written only by admin routes. Modules never read them: admin emits `config.deployed` and each module with student routes keeps its own `<module>.maintenance_state` copy, which its server code caches for 30 s. The UI reads `/api/config/client.json` (cached 60 s), so a flag or maintenance change needs no redeploy (FR-ADM-06).
- **AI limits:** `tutor.ai_limits` (tier quotas, pool caps, price table), versioned; the admin AI-cap route writes a new version (§5.4).
- **Secrets:** Vercel environment variables per environment (Stripe keys, cookie-signing key, consumer secret, Resend key, Supabase keys). The Supabase `service_role` key is used only by migrations and break-glass runbooks.

---

## 5. Modules

Every module follows one pattern: a schema with its tables, route handlers under `/api/{module}/v1`, an exported interface (`packages/modules/src/<module>/index.ts`) with read functions and, where the admin plane needs them, admin commands, outbox events, a queue consumer, jobs, and a privacy participant (export and erasure handlers).

### 5.1 Profile / auth

- **Responsibilities:** student identity on Supabase Auth (email with verified address and minimum length 12, Google, Apple, Microsoft personal accounts; optional TOTP MFA; password reset); the internal user ID; profile, locale, timezone, theme; the consent ledger; GDPR export and erasure orchestration with the erasure ledger (ADR-0019, ADR-0026, ADR-0028, ADR-0029).
- **Identity:** `profile.identity_map(auth_user_id → user_id)` is the only place that handles the Supabase auth user ID. The custom access-token hook `profile.access_token_hook` reads it and adds `qm:uid`, `qm:tenant`, `qm:roles` and `qm:tier` (UI hint only). If no mapping exists, the hook creates it (ULID) idempotently, with the `users` row; its locale is the sign-up page's when the user metadata says exactly `en`, else `sv`. At every sign-in and token refresh (hourly while signed in) it also moves `users.last_active_at` forward, at most once per UTC day; a failed activity write never blocks the token. **On any error the hook fails and no token is issued** (ADR-0028 intent).
- **Tables:** `identity_map`, `users`, `consent_log` (append-only), `dsr` (export and erasure trackers), `outbox`, `processed_events`, `tombstones`.
- **Routes:** `/api/profile/v1/me`, `/me/consent`, `/me/exports`, `/me/erasure/{id}`, `/health` (api.md §4.1). Sign-up, sign-in, MFA and password reset use Supabase Auth directly.
- **Events.** Out: `user.created`, `user.updated`, `user.consent.changed`, `user.suspended`/`user.reinstated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.erasure.finalized`, `user.export.requested`, `user.export.ready`, `user.inactivity.warned`. In: `subscription.changed`, `gdpr.erasure.completed`, `gdpr.export.part.ready`.
- **Jobs:** `gdpr-tracker-check` hourly; `erasure-execute` hourly (fires erasures whose 7-day grace has ended); `profile-inactivity` daily (warns accounts inactive for 24 months and, 30 days later, starts their erasure; suspended accounts are never erased by it, and neither are accounts on a paid plan; one failing account does not stop the others).
- **Failure behaviour:** if Postgres is down, sign-in and token refresh fail (accepted: no student feature works without it); lessons still render. If Supabase Auth is down, existing sessions continue until token expiry (1 h). API routes then answer `503 DEPENDENCY_UNAVAILABLE` within seconds, the student is not signed out, and lessons and the library still render.
- **SRS:** FR-AUTH-01..04, PRV-01, PRV-05, C-01, C-04, C-09.

### 5.2 Content / CMS

- **Responsibilities:** bilingual, versioned CMS (courses, lessons, visualisations, exercises, exam questions, exam templates; each locale moves draft → review → approved → published; reviewer ≠ author, except while there is one active admin, ADR-0054); publishing to static bundles; tutor context packs and grading packs (answer key and step-by-step solution; every question must have both in both locales before it can be published, ADR-0047; when a student sees the solution of an exercise: §5.3); lesson progress; premium entitlement (ADR-0012).
- **Delivery layout:**
  ```
  /content/v1/{locale}/catalog.json                                 (short TTL, stale-while-revalidate, stale-if-error)
  /content/v1/{locale}/search.json                                  (same)
  /content/v1/{locale}/courses/{courseId}/outline.json              (same)
  /content/v1/{locale}/courses/{courseId}/formulas.json             (same)
  /content/v1/{locale}/courses/{courseId}/{contentHash}/...json     (immutable)
  /content/v1/premium/{locale}/courses/{courseId}/{contentHash}/... (immutable, entitlement cookie)
  /media/{sha256}.{ext}                                             (immutable)
  ```
  Bundles are written to the Supabase Storage bucket `content-published` (premium ones to the private bucket `content-premium`, which the route reads with a token for the role `qm_content_premium_reader`, scoped to that bucket) and served by the Next.js route `/content/v1/[...path]` with `Cache-Control: public, max-age=31536000, immutable` (hashed paths) or `s-maxage=300, stale-while-revalidate, stale-if-error=86400` (catalogue, search file, outlines and formula sheets), so the Vercel CDN keeps serving lessons during a Supabase outage.
- **Premium:** `GET /api/content/v1/access` checks the content module's entitlement copy and sets an HMAC-signed cookie (tier, expiry 24 h). Edge middleware verifies the signature without a database call, so premium lessons keep working while backends are down.
- **Rendering:** Markdown and LaTeX are pre-rendered (KaTeX) at publish time. Widgets come from a registry with JSON-Schema-validated parameters; authors cannot supply script. `@qmath/render` rejects raw HTML, `javascript:` URLs and KaTeX `\href`. Visualisation compute runs in the browser (FR-LRN-02).
- **Publishing:** the admin publish route enqueues `{jobId}` on `pgmq` queue `content_publish` and returns `202`. The publisher builds the bundle, the outlines, the search files and the catalogue (when a lesson, exercise or exam question is published or unpublished), the formula sheets (when a lesson is), writes `catalog.json` last, purges the changed paths from the Vercel cache, validates that each tutor pack is ≤ 3,000 tokens, and emits `content.published` (outbox).
- **Tables:** `courses`, `topics`, `items`, `item_versions`, `questions`, `exam_templates` (ADR-0045), `publish_jobs`, `progress`, `lesson_notes`, `book_annotations`, `book_positions`, `entitlements`, `outbox`, `processed_events`, `tombstones`.
- **Events.** Out: `content.published` (outbox), `content.unpublished`, `lesson.completed`. In: `subscription.changed`, `user.deleted`, `user.export.requested`.
- **Search:** the course page filters `search.json` in the browser, so search works with every backend down. The file is public: of a published lesson, free or premium, it holds the IDs, title, premium flag, topic names (its own and those of its live exercises) and `#` headings, never other lesson text. Without the file the page hides the search. The practice, review, island and exam pages find the lessons of a topic in the same file, by course and topic name, and premium ones only while billing is on. Without the file these pages show no links to lessons.
- **Headings of a lesson:** `@qmath/render` gives each heading of a lesson body an ID made from its Markdown (`headingId`, prefix `h-`; a repeated heading gets `~2`, `~3`, an underlined one `~u`, because the search lists only `#` headings). The search makes its links to a heading with the same function, so `search.json` holds no IDs. Changing the function breaks links that students have saved. A lesson with at least three headings lists them above the text. Exercises, solutions, the formula sheet and the CMS preview get no IDs, because several of these texts can share a page.
- **Random numbers in exercises:** content lists such an exercise with `randomNumbers: true` and an empty stem, and never gives a student the text with `{{a}}`. The text with the student's numbers comes from exams (§5.3).
- **Hints:** a question can have up to three, in both languages (`content.questions.hints`). Content gives them with the exercise, for the student to open one at a time before answering. Neither the grading pack nor exams has them, so a timed exam cannot send them. They hold no random numbers, and opening one costs nothing and is not recorded.
- **Difficulty (LRN-57):** an exercise has an optional level, `easy`, `medium` or `hard`, in `content.questions.difficulty`, saved with each version, the same in both languages. Without one it counts as `medium`; nothing is migrated. `content.published` carries it for an exercise and never for an exam question. Student routes, bundles and the grading pack do not have it: students never see a level. Adaptive stores it from the event (LRN-60).
- **Topics that build on others:** `topics.builds_on` holds the IDs of at most 10 earlier topics of the same course, never the topic itself. The database checks only that; the course and that there is no cycle are checked where the links are written: when an author saves a topic, or imports a course file with a list of topics (api.md §4.11). Both lock the course, so two saves cannot close a cycle together. Like topic names, links have no review and no version: they count at once. Adaptive reads them for "Study next" (§5.6) and ends on a cycle too.
- **Topics and books** (ADR-0067 point 11): `topics.book_sections` holds at most five `{bookId, sectionId, title}`, set in the topic form of the CMS. They have no review and no version, and `catalog.json` carries them. So that they count at once, the save also puts `{catalog: true}` on `content_publish`, and the publisher writes the search files and the catalogues again (one that keeps failing dead-letters like a job; the next publish writes the same files). The server checks the form of the IDs only. The CMS searches the books in files that the admin build takes from `apps/web/public/content/books`, and marks a section that is no longer there. A lesson, practice on a topic and "My mistakes" show the links below the work (a lesson below the note), once their own content is there, and read only static files: the catalogue, for a lesson also the search file, and `index.json` and `book.json` of the book. The links show at once, with the titles from the catalogue, and nothing waits for the files of the book. When `book.json` does not list a section, or does not load, its link goes away. No page of a running exam has such a link.
- **Topics to practise:** each topic in `catalog.json` says whether it has an exercise that every student can open (`hasExercises`). The file is public, so a topic with only premium exercises looks like one without any.
- **Formula sheet:** an author marks a definition or law in a lesson with a `:::formula Title` block, which `@qmath/render` shows as a titled box. `formulas.json` holds these blocks of the course's published free lessons, in outline order, and no other lesson text. The file is public, so of premium lessons it says only that they have formulas (`premiumFormulas`). The page `/courses/{courseId}/formulas` reads this one file, so it opens and prints with every backend down. The outline carries `formulas: true` when a published lesson has a formula, and only then does the course page link to the sheet. On the same page students can test themselves, from the same file: each formula appears only after they ask for it, they judge their own answer, and nothing is sent or stored.
- **Library:** `/library`, `/library/{bookId}` and `/library/{bookId}/{sectionId}` read open textbooks from the static files under `/content/books/` in the browser and call no module API to show a book (ADR-0067, `docs/plans/library/format.md`). `index.json` names the edition of each book in use. The page draws the formulas with KaTeX and shows author, licence, source and changes on every page of a book.
- **Marks in books (LIB-05, api.md §4.2):** once the text of a section is shown, the page of a signed-in student loads the marks and the bookmark of that section, and saves the section for "Continue reading" on `/library`. A visitor's page asks for nothing. A failure leaves the book readable. The browser draws the marks over the text with the CSS Custom Highlight API and does not change the text; without that API the list of marks beside the text still works. A mark counts characters inside blocks (`data-block`), with a formula as one. In a newer edition of a book only its quote counts: when the quote is gone or stands in several places, the mark stays in the lists with a note that the text has changed. A mark or comment that the server did not take stays on the page, marked as not saved, and in `sessionStorage` (§11.5); the page of another section tells how many wait and links to `/notes`. `/notes` lists the marks of all books below the notes of the lessons.
- **Questions in a lesson:** a `:::question Text` block in a lesson holds its answer, which `@qmath/render` puts in a native `<details>` element that the student opens. It follows the same rule as a formula block and works with every backend down; nothing is sent, stored or counted. A block with a heading, a widget, a formula or another question inside stays text, so the search file and the formula sheet never hold a question or its answer. The lesson bundle does, and everyone can read that of a free lesson ([page for authors](../operations/authoring-questions-in-lessons.md)). Only a lesson has them: in an exercise, an exam question, a widget or a tutor answer the block stays text. `questionBlocks` lists the questions of a lesson, with the HTML that the lesson shows.
- **Questions from earlier lessons:** below its exercises a lesson shows up to three questions, one at random from each of the nearest lessons before it in the outline, at most five lessons back and never a premium one. The page reads the static files of those lessons one after the other, once its own text is shown, and gives each 5 s. No API is asked, and nothing is sent, stored or counted. The section is an extra: a file that fails is skipped, and nothing on the page waits for it. While the student sees the end of the lesson it is not added, so that it never moves "Mark as done"; it comes once the end is below the window.
- **Notes and bookmarks:** `lesson_notes` holds one private note (plain text, at most 4,000 characters) and one bookmark per student and lesson; the student sees all of them on `/notes`. The text goes only to its student, through the API and the data export: never into an event, a log, an error or a stored idempotent response, and it is always shown as text, never as Markdown or HTML. A save names the version that it was written on, so an older tab or device gets `409` and the student chooses between the two texts. The page also names the student that it was made for, so a tab left open after another student signed in gets `401` and neither reads nor changes that student's notes (api.md §4.2). A note stays the student's when its lesson is unpublished or premium; the page then shows no more of the lesson than its title, and no title while the lesson is not live in that language. Writes and the erasure of a student take turns (`content.lock_notes`), and a write after the erasure is refused, so none leaves a row behind; the nightly purge also deletes what an erased student still has, for a rollback to an app version without notes. The lesson page is static. Once its own text is shown, a section below the end of the lesson asks `GET /api/profile/v1/me` who is signed in (the session cookie is HttpOnly, so the browser cannot read it) and then loads the note; a visitor (`401`) sees nothing there, and a failure stays in that section. Text that is not saved waits in `sessionStorage` (§11.5).
- **Marks in books** (ADR-0067): `book_annotations` holds a student's highlights, each with a colour, the marked text (at most 500 characters) and an optional comment (at most 4,000), and one bookmark per section; `book_positions` holds the last section read in each book. They follow the rules of the notes: the quote and the comment go only to their student and never into an event, a log, an error or a stored idempotent response, a page of another student gets `401`, and saves and the erasure take turns through the same `content.lock_notes`. Only the comment has a version. A page sends a new colour or a new comment, never both, so two devices do not undo each other's change; a comment that the student has not seen is neither overwritten nor deleted with its mark. The page makes the ID of a mark, and it is unique per student: the ID of another student's mark answers as if it did not exist. A student has at most 2,000 marks in a book, 20,000 in all books, and a reading position in 200 books. The books are static files that the server does not know, so it checks IDs for form and length only (api.md §4.2).
- **Failure behaviour:** lessons render from the CDN with every backend down. A finished lesson that cannot be saved is retried, then queued in `localStorage` and sent when the student next opens a course or lesson. The entry holds only the lesson ID, seconds, `qmathUserId` and time; it is deleted once sent or refused, on sign-out and account deletion, and at the next course or lesson page when it is another student's or older than 7 days. Fully offline, nothing is queued and the page asks the student to try again. When a publish job finally fails, the publisher writes the outlines and formula sheets of its course, the search files and the catalogues again from the database, so none of them keeps a lesson or topic that never went live. The outline and formula sheet of a course without a live lesson still hold its ID and title, but the catalogue does not list the course. If that fails too, for example because Storage is down, the error goes to Sentry and the file waits for the next job that writes it (an outline or formula sheet: the next lesson job of the course). Between a failed attempt and its retry, these files can briefly show content that is not live yet. The job shows as failed; the `content_publish` dead-letter queue alarms.
- **SRS:** FR-ADM-07, FR-LRN-01, FR-LRN-02, C-02, C-04, NFR-02.

### 5.3 Exams

- **Responsibilities:** practice exercises and timed exams; randomised selection and numeric parameters (seeded PRNG, seed stored on the attempt); auto-grading; auto-submit; results for the profile (ADR-0017, ADR-0032).
- **Grading** (ADR-0047): the final answer is checked first, in code. MC, true/false and numeric (tolerance and units) are checked in process. Symbolic answers go to the SymPy grader: synchronously for single exercise checks (grader 4 s < client 5 s < route 10 s; on timeout `GRADING_DEFERRED` and the item is queued), asynchronously through the `exams_symbolic` queue for exams. A correct final answer gets full marks with no AI call. Only answers whose final answer is wrong or cannot be checked in code go to AI grading through `ai.grading.requested`.
- **Answer rules and typical errors** (ADR-0064): a symbolic question may have an `answerRule`, which says when an answer equals the key: `antiderivative` with a variable (any constant, but not none), `matrix` (cell by cell) or `basis` (the same space). An mc, numeric or symbolic question may have 1 to 5 `typicalErrors`: wrong answers, each with a text in both languages, which the student gets as `feedback` in place of "Not correct.". The grader compares both for a symbolic question; mc and numeric answers are compared in process, a number within the tolerance and in the unit of the question. Nothing says or stores which error it was. Content checks both (`content/domain/answer-rule.ts`) and refuses to publish a faulty one; with random numbers only `antiderivative` is allowed. They are as secret as the key: a student sees only `grid`, the size of a matrix or basis answer. Authors write both in the form of the console and in a course file, which run the same checks before a save and also refuse a formula that the grader cannot read (LRN-72).
- **Random numbers:** a numeric or symbolic question may define variables (`content.questions.variables`: name, min, max, step, excluded values). The stem and solution hold `{{expression}}`, and the answer key is an expression in the variables, read by content's own parser, never `eval`. Content checks every combination, with exact fractions, and refuses to publish a definition when a text or key is undefined, a text may not show all that the author wrote (below), the stem rounds a number or does not decide the key, or an exact answer has more than six decimals and the tolerance does not cover it. In these questions the ordinary text of the stem, solution, options and rubric holds no Markdown: no `*`, `_`, backtick, `~~`, `[`, backslash (except `\$`), character code such as `&ast;` or address in `<...>`, no line that starts as a list, heading or quote, and no rule, table or code block. Maths stands between `$` signs, without `%` comments, `\phantom` or new commands. Markdown would hide such a sign, and with it a part of the question. Exams draws the values from the attempt's seed at the start. Every new attempt, with or without random numbers, keeps its questions (text, options, key, solution, tolerance, units, rubric, answer rule, typical errors) in `attempt_items.params`; every later read and grade uses that copy, also after a republish. An exercise attempt keeps its question the same way in `exercise_attempts.params`, for its solution, its history and a late grade; topics, lesson and premium still come from `question_bank`. An attempt from before this copy existed gets one of its fixed question when the first version with variables arrives. The definition and the key never reach the student. Authors write the numbers in the CMS form or in a course file, at most 10 such questions in a file, exercises and exam questions together ([guide](../operations/authoring-random-numbers.md)): every save and import runs the same check, and the form shows example draws without saving.
- **Random numbers in an exercise:** `GET /v1/exercise-draws` returns the question with the numbers of the student's next draw and stores nothing. The numbers follow from the student, the exercise, the version of the question and the number of the draw, so a reload shows the same ones. The next draw comes after an attempt with the newest one; a draw with the same text as before is skipped, with its number, at most four in a row. So a draw always means the same numbers, also when attempts in other tabs finish in between. An answer names its draw (`version.number`). The server accepts the next draw, or one that the student already has an attempt with: that is graded against the question which that attempt kept, also after a new version, because the student looks for the mistake in the same numbers (ADR-0058). Any other draw is `409` with the present question. An attempt with random numbers always comes back with its own text. Only the first attempt moves the mastery, whatever its numbers (ADR-0055). The page waits up to 5 s for the student's last attempt, so that its numbers do not change on screen, and shows a result or a stored answer only beside the numbers it belongs to. When exams is down, only the exercises with random numbers say so and offer to try again; the lesson and the other exercises stay. Known limit: a practice or review set keeps its results on the device in the language of the answer, so after a change of language an answered exercise shows its question, feedback and solution in the first one. A new answer brings the feedback and solution in the new language, but the question changes only after a reload or with new numbers.
- **Typed formulas** (ADR-0064): before the browser saves or checks a symbolic answer, it turns pasted LaTeX, `√2`, `sin^2(x)` and `x⁴` into the text that the grader reads (`toGraderText` in `apps/web/features/exams/typed-maths.ts`). The preview draws that same text, and it is what the server stores and the 2 KB limit counts. A text that can be read in two ways is sent as typed, and the grader refuses it.
- **Visual editor (LRN-75, ADR-0064):** beside a symbolic field, and for the box in use of a matrix, a button opens MathLive (pinned, a chunk of its own). No page loads it before the student chooses it; the choice stays on the device (`qm:visual-editor`), and the text field is the default. Its LaTeX goes through `toGraderText` into the same draft that a student types, so autosave, preview and grading do not know which of the two was used. An empty place in a formula is `□` in the draft and is never sent. A draft that the editor cannot show, or a library that does not load, leaves the text field with a short message. The editor uses the site's own KaTeX fonts, no sounds and no speech, and asks no other host. A screen reader hears the help, the fault and the reading from the page; MathLive's own announcements, which are in English only, are switched off. So the text field stays the better way for screen readers. Known limit: an exponent, a denominator and a root stay open until the right arrow or a space, so `e^(2x)+C` typed without one is e^(2x+C), as the formula on the screen shows.
- **Timed flow:** `POST /v1/exams` creates the attempt `{status: ACTIVE, deadline}` and emits `exam.started`. The `exam-autosubmit` job runs every minute and submits every attempt past `deadline + 15 s`; a `GET` on an expired attempt submits it lazily; manual submit and auto-submit run the same conditional update `ACTIVE → SUBMITTED`. Answer saves after the grace period return `409 EXAM_CLOSED`.
- **Practice exam (LRN-62):** beside "Start exam", `POST /v1/exams` with `mode: adaptive` starts the same timed attempt as practice on the student's weak topics. Exams call adaptive's exported `createWeakTopics` (adaptive's own role, mastery below 0.4 in the template's course) once at the start, outside the transaction, with a 1.5 s timeout. The questions of those topics come first in the seeded draw, then the rest; the seed and the stored questions work as for a normal exam. When the read fails, is late or is not wired, the normal draw is used and the response carries `weakTopicsUnavailable: true`, which the attempt page says. The normal exam (`timed`) stays random and the same for all. A practice attempt is listed in the history as practice, has `passed` null, and sends `exam.submitted` but never `exam.graded`, so it never counts in an exam result, a pass mark, an attempt number or mastery.
- **Exam page:** links to the questions stand below the clock, each with its state: answered, unanswered or answer not saved. The states follow the same rules as the question before submitting, so an answer that waits for the connection counts as answered; the status beside the clock says that it is on the device only. When the time is up and the last retries have ended, it counts as not saved, and the status says for how many answers the server did not confirm the save. A link moves the view and the focus without a new address, so Back leaves the exam as before. Cancelling the submit moves to the first question that is not answered or not saved. At 5 minutes and at 1 minute the clock says so, and a screen reader hears each once, unless the exam was opened with less time left. Nothing of this is stored.
- **Time and hints of an exercise answer:** the browser measures the seconds from the first sight of the question to the send (only while the page is visible) and counts the hints that the student opened. `AttemptSubmission` carries them as optional `durationSec` (0 to 3600) and `hintsUsed` (0 to 3); the route clamps both and a missing one is 0. The seconds count from the first time the exercise is on screen and only while the tab is visible (idle time with the tab open counts, up to the 3600 cap), and the hints are those opened since the last accepted answer. An exam answer refuses both as unknown fields. They are stored on `exercise_attempts`, come out in `exercise.attempted` and in the data export, and neither changes the grade: `durationSec` never changes mastery, and `hintsUsed` lowers the evidence of a fully right first attempt (§5.6).
- **Answer history for other modules (LRN-64, ADR-0063):** exams exports `createAnswerHistory` (`@qmath/modules/exams/answer-history`, on exams' own role). `answers(userId)` returns the student's newest 1,000 exercise answers that are `GRADED` or `UNDETERMINED`: exercise, topics, time of the answer, status, right or wrong, seconds, hints, `attemptNo` and `canOpen` (published, and not premium without access). `attemptNo` counts every attempt at the exercise before the cut, as in `exercise.attempted`, so a repeat never looks like a first try. `openMistakes(userId)` returns every exercise on the student's `/mistakes` with its topics, by the same SQL condition and without the cut. The answer text, the score and the feedback stay in exams. A failed read throws, and the caller decides what to show without it.
- **Result page:** besides "Show solutions", a student can go through the mistakes one at a time: the unreadable answers and the graded ones with less than full points. Both use the same load of `/review`, and a solution comes into the page only when the student asks for it. While grading goes on, an update that fails for a lost connection or a server error (5xx) keeps the result on the page and says so; a 4xx replaces the page with the reason. When grading is complete, the page links to practice on the course (§5.6). The result does not name the course, so the page finds it through the first page of `GET /exams` and `/exam-templates`. There is no link when the course is not found (an older exam, or one that is no longer on offer), when the catalogue in this language lists no exercise for it (it counts only free ones), when adaptive is not available, or when one of the calls fails.
- **AI grades are final (ADR-0047):** there is no human review, no review queue and no provisional state. AI scores count toward `passed` and mastery when they arrive. Exams copies the per-step feedback into its own rows and returns it on the result, the review and the exercise attempt. The feedback is erased with the user and left out of the GDPR export. AI grading is retried first (errors: 5 queue reads, then parked; no budget: parked; up to 7 daily re-drives, §5.4), and `exam.graded` stays non-final meanwhile. An answer the AI still cannot grade becomes `NOT_GRADED`; in an exam it is left out of `score` and `maxScore`, and an attempt left with `maxScore` 0 is not passed. Students can read the step-by-step solution after every exercise attempt (below) and on the exam review. `UNDETERMINED` means the answer could not be parsed and scores 0.
- **Solution of an exercise (ADR-0058):** every attempt returns it, and the lesson, practice and review pages decide when it comes into the page. It opens with the result after a right answer, after `NOT_GRADED`, and for a question with two choices. After any other answer the student first sees the result, a hint to look for the mistake, and the button "Show the solution"; checking again is a new attempt. While an answer is being graded, the page says instead that the student can open the solution while waiting. An open solution stays when a late grade or a change in another tab arrives, until the student checks another answer. A grade that arrives late as right opens it. Whether the student opened it is not stored, so a reload closes one that the student opened; one that opens with the result is open again. Nothing about this is tracked or changes what counts.
- **My mistakes:** `GET /v1/mistakes` lists the exercises whose newest graded attempt of the student was wrong, from `exercise_attempts`; nothing is copied. An attempt without a verdict (waiting, or `NOT_GRADED`) takes no exercise off the list. The page groups them by topic, starts each without its old result, and one with random numbers with the numbers of the wrong attempt. An exercise answered right stays on screen until the page is loaded again.
- **SymPy grader:** whitelisted tokenizer, never `sympify`/`eval` on raw input, input ≤ 2 KB, 2 s per request; a parse failure returns `UNDETERMINED`. It can compare by a rule (`antiderivative`, `matrix`, `basis`) and name the typical error that a wrong answer equals (ADR-0064, `services/grader/README.md`); exams sends either only when the question has it.
- **Tables:** `question_bank` (projection of published questions; answer keys never public), `templates`, `attempts`, `attempt_items`, `exercise_attempts`, `outbox`, `processed_events`, `tombstones`. AI-graded answers are stored in `exam-artifacts`.
- **Events.** Out: `exercise.attempted`, `exam.started`, `exam.submitted`, `ai.grading.requested`, `exam.graded` (outbox; `final=true` when no item is pending). In: `ai.grading.completed`, `content.published`, `content.unpublished`, `subscription.changed`, `user.deleted`, `user.export.requested`.
- **Failure behaviour:** exams never read content tables or call the tutor synchronously. A tutor or Bedrock outage leaves AI items in `GRADING_AI`/`PENDING_AI` while auto-graded scores return immediately. A grader backlog at a deadline only delays symbolic items (`PARTIAL`). The server deadline is authoritative; answers autosave locally. An exam draft is stored under its attempt, which the server opens only for its student. The unsent answer to a single exercise is stored under the `qmathUserId` of its student, which the browser only compares, with the time of its typing: the newest typing wins between tabs. When each entry leaves the device: §11.5. The practice and review pages and the dashboard take the ID from the session. A lesson page is static: it asks `GET /api/profile/v1/me`, only when the lesson has exercises, and nothing waits for it. After a failure it asks twice more by itself, and again while the student types, one request at a time and 3, 6, 12 … up to 60 s apart, because a class can share the rate limit of one address (§8). An answer counts for the student who was signed in when the request left: only text typed after that is stored as theirs, and only older entries of others are removed. Until then no stored answer is shown, removed or changed. Lost at a reload is what was typed (a) when the page is left before the first answer, (b) when requests failed and the student stopped typing before the next one left, (c) before the page was left for another tab or window while the student was not known, until the field is emptied.
- **SRS:** FR-EXM-01..05, FR-ADP-02, NFR-02.

### 5.4 Tutor / AI

- **Responsibilities:** the contextual streaming tutor, AI grading, model routing, quotas and the global spend cap, the Bedrock circuit breaker, the Q&A log. **Only the tutor module calls Bedrock** (ADR-0015).
- **Transport:** `POST /api/tutor/v1/conversations/{id}/messages` is a streaming route handler (SSE, `: ping` every 15 s, function timeout 120 s). Wire format: [`contracts/api.md`](contracts/api.md) §5.
- **Pipeline** (ADR-0035): pre-flight (exam lock, tier, counters, pool, breaker) → optional input guardrail (Bedrock `ApplyGuardrail`, or the local scrub for email, phone, IBAN and personnummer) → **reserve** in one transaction (`SELECT … FOR UPDATE` on the user's daily and monthly counters and the tier pool row; conflicts are retried 3 times, then `503 TUTOR_BUSY`) → route → assemble context (system prompt and lesson pack with prompt caching) → `ConverseStream` → settle the actual cost, store the scrubbed Q&A with `promptVersion` (180 d), emit `tutor.question.answered` (no text).
- **Routing:** R1 Haiku 5.5 (thinking off), R2 Haiku 5.5 (adaptive thinking), R3 Sonnet 5.5; the ambiguous band goes to a Nova Micro classifier; off-topic questions get a canned reply. Fallbacks stay in the EU.
- **Quotas and cap** (ADR-0015, ADR-0030, ADR-0035):

  | | Free | Paid |
  |---|---|---|
  | Questions per day / month | 10 / 100 | 60 / 1,000 |
  | Deep (R3) per day / month | 1 / 10 | 15 / 50 |
  | AI-graded answers per month | 10 | 200 |
  | Per-user monthly spend soft cap (then Haiku only) | USD 0.30 | USD 1.50 |
  | Spend pool | USD 40 | rest of the cap |

  - **Dynamic cap**, recomputed monthly by `ai-cap-recompute`: `cap = min(40 + 0.55 × paid subscribers, 120, 300 − dev AI − 1.1 × trailing-30-day non-AI cost)`. The pool caps always sum to the global cap.
  - **Global ladder** on Σ pools: 70 % alert; 85 % R3 off for free users; 95 % free tutor paused, paid Haiku only; 100 % hard cut-off, AI grading parked as `PENDING_AI`.
  - **Per-pool ladder:** 85 % of a pool moves that tier's R3 to Haiku; 100 % gives that tier Haiku-R1 only.
  - **Backstop:** AWS Budgets on Bedrock at 1.1 × the cap in the Bedrock account.
- **AI grading:** `ai.grading.requested` → queue `tutor_ai_grading` → consumer: reserve quota, grade with Haiku 5.5 (structured JSON output) against the answer key and the step-by-step solution, step by step; escalate to Sonnet 5.5 when Haiku's confidence is below 0.7, and Sonnet's grade stands when the two differ by more than 20 %; answers or packs over 12,000 characters go straight to Sonnet; when Sonnet is unavailable (ladder or breaker), Haiku's grade stands. No Opus and no Nova fallback for grading. The grade is final (ADR-0047); emits `ai.grading.completed` with `promptVersion`. A request still failing after 5 reads (Bedrock error, open breaker) and one without budget (cap cut-off or the student's grading quota) is parked as `PENDING_AI` and re-driven daily, at most 7 times (extra re-drives on `ai.cap.changed` do not count); then it is reported as `FAILED` or `QUOTA_EXCEEDED` and exams marks the items `NOT_GRADED` (ADR-0047). Target P95 < 2 h at exam deadlines.
- **Evaluation** (ADR-0036): golden set per course run in CI on prompt or model changes (`ai-golden-set` job); weekly ~1 % production sample scored by an LLM judge.
- **Tables:** `conversations`, `messages` (scrubbed, TTL 180 d), `usage_counters`, `spend_pools`, `ai_limits`, `exam_locks`, `tier_projection`, `breakers`, `outbox`, `processed_events`, `tombstones`.
- **Events.** Out: `tutor.question.answered`, `tutor.feedback.given`, `ai.grading.completed`, `ai.quota.exceeded`, `ai.spend.threshold.crossed`, `ai.circuit.changed`, `ai.cap.changed`. In: `ai.grading.requested`, `exam.started`, `exam.submitted`, `subscription.changed`, `content.published`, `user.suspended`, `user.reinstated`, `user.deleted`, `user.export.requested`.
- **Failure behaviour:** AI accounting fails closed (no counters → `503`). The UI hides the tutor panel when `client.json` says `tutor.available=false`. Lessons and exams are unaffected (NFR-02).
- **SRS:** FR-AI-01..05, FR-EXM-04, PRV-07, C-08, NFR-02.

### 5.5 Analytics

- **Responsibilities:** a consent-gated, pseudonymised tracking pipeline independent of learning flows; product-analytics tables; retention (ADR-0013).
- **Flow:** the client batches events every 15–30 s and on `visibilitychange` and sends `POST /api/analytics/v1/events` (≤ 50 events, ≤ 64 KB) with `fetch(keepalive)`, retrying once. The route checks consent (cached 60 s), drops non-consented categories, maps `qmathUserId → pseudoId` (created on first use), strips identifiers and inserts into `analytics.events_raw` (partitioned by day). Learning events from other modules arrive through the `analytics_events` queue and get the same pseudonym swap.
- **Storage:** `events_raw` kept 30 days; curated tables (`daily_activity`, `ux_funnel`, `tutor_topics`) by `pseudo_id`, kept 24 months; anonymous aggregates (k ≥ 10) kept indefinitely. The nightly `analytics-daily-aggregate` job builds curated and aggregate tables.
- **Product analysis (FR-ANL-03):** a read-only `analyst` role sees only the curated and aggregate views. UX funnels and session behaviour go to PostHog EU Cloud, only with analytics consent.
- **Events.** Out: none. In: `user.consent.changed`, `user.deleted`, `user.export.requested`, plus the learning events in events.md §3.
- **Failure behaviour:** fire-and-forget clients; an insert failure drops events and counts them. Learning is never blocked (FR-ANL-01).
- **SRS:** FR-ANL-01..03, PRV-01..04, FR-ADP-01.

### 5.6 Adaptive

- **Responsibilities:** learner model (per-skill mastery with Bayesian knowledge tracing, exam summaries, study habits, tutor difficulty signals), recommendations, practice sets, the dashboard read model.
- **Practice (ADR-0055, ADR-0058):** a practice set is free for every student and is solved as single exercises through exams, each with its solution after every attempt, on request after a wrong answer (§5.3). Exercises the student has not attempted come first, and a weak topic recommends only those. Only a first attempt is evidence for mastery, and a fully right answer counts for 1, 0.8, 0.6 or 0.4 of a right answer after 0, 1, 2 or 3 or more hints; a wrong answer and part credit are scored as before and the time never counts (LRN-59). In a set on a course (`focus: weak`), the new exercises start with those whose topics all have a `mastery` row: one per topic in turn, the weakest topic first, where an exercise belongs to its weakest topic. Then come the others; a finished lesson does not count as a met topic when it has no topics, as one made in the CMS or by import. Within both, the exercises follow the course: by the place of their lesson in the outline, then by their position in the lesson. Inside one topic the level of the exercise comes before its position (LRN-60): adaptive stores the `difficulty` of each exercise from `content.published` (`topic_items.difficulty`, null counts as medium) and prefers the level that fits the topic's mastery, easy below 0.4, medium from 0.4 to 0.7, hard above 0.7, then the levels nearest to it. After two wrong first answers in a row on a topic (`mastery.misses`, back to 0 by a right first answer; only first exercise attempts count, not repeats or exams, and an event older than the stored one leaves it unchanged) the level is easy whatever the mastery. The topic order stays the first key, and a topic the student has not met has no level. The student never sees the level of a single exercise; the insights show right first tries per level (ADR-0063). Adaptive reads this order from content for each such set (`content/course-plan`, on content's own role), so an exercise added later to an early chapter comes in its chapter. Exercises that content does not name, such as those offline with their lesson, come last, by ID. When the read fails or takes longer than 1.5 s, the set follows the IDs, which is the order in which the exercises were created, and the error goes to Sentry. Known limit: a lesson that an author moves counts here at once, but in the outline only with the next published lesson of the course. A set on one topic puts the new exercises that also cover a weaker topic last, so that a set on an earlier topic (see "Study next") does not start with the harder one that builds on it. When a set of 10 or more cannot hold all new exercises, its last fifth is taken at random from further on, because adaptive does not know which ones the student can open (premium, language, offline with the lesson). The page asks for 50 and shows up to 5 that it can open. Known limits: what counts is the share of the new exercises that the student can open. When it is small, say a tenth, sets are short or empty: "New set" draws again after a short one, and a reload after an empty one; and a set stays empty when none of the new exercises can be opened and they fill all 50 places, although there are repeats. In both, the repeats start with the exercises that went wrong, the longest ago first, and end with those that did not. `attempted_exercises` holds the time of the last wrong answer (less than half of the points) and of the last right one, from every `exercise.attempted` and as of the answer, not the grade. An exercise needs a repeat until a right answer on a later date than the last wrong one (Europe/Stockholm). Exercises answered only before these times were stored come between the two groups. `focus: mixed`, which no page uses, takes half by mastery and half at random. In a new set the page puts the exercises answered in the previous set on this device last, so a mistake of a moment ago does not lead the next set, and those left unanswered after the others that are new, or after the other repeats. The browser keeps the last set of each course and topic in `localStorage`, with the results, feedback and solutions, until a new set replaces it. Each stored set, the review too, carries the `qmathUserId` of the student, which the page only compares. Stored sets are deleted on sign-out, when the form for deleting the account is sent, and when a page with exercises (lesson, practice, review) or the dashboard is loaded for another student on the device (§11.5). A page that was loaded before that student signed in writes over none of their sets.
- **Review:** `practice_days` holds the dates on which a student answered exercises on a topic (Europe/Stockholm), and whether the date failed: an exercise, or the topic's part of an exam, gave less than half of its points. An exam topic with a wrong answer but half of the points or more therefore counts as right. After a failed date the topic returns the next day. Otherwise it returns after up to 7 days by mastery plus the days between the first and the last right date since the last failed one, at most 60 days. Repeats count too. The dashboard counts the due topics with an exercise that content lets the student open (Dashboard page, below). Its link opens `/practice/review`: one mixed set of up to 5 exercises, one for each of the longest due topics, and a second one for a topic when fewer than 5 are due. The set and its results stay on the device for that date (Europe/Stockholm); at the next visit to the dashboard or the review page on a later date, only the exercise IDs are kept. The summary says that a topic returns tomorrow only when an exercise on it gave less than half of its points. On that device, the dashboard leaves out the topics that the review has an answer for, before the events arrive. The mastery itself never falls with time. Known limit: an exam counts from its grade, because `exam.graded` has no time of the answers. The grade is late when an answer waits for AI grading or, with the grader down, for symbolic grading (up to about 7 days).
- **Study next:** the card stands behind "Statistics, topics and habits" on the dashboard; the course cards show each course's next lesson. Adaptive recommends only exercises. The weakest topic comes first, but after each weak topic that it builds on, directly or through others (`builds_on`, §5.2); such an earlier topic gets the reason `EARLIER_TOPIC`, and the card says that another hard topic builds on it. The topics between may have any mastery, and a topic never practised is not weak. When the earlier topic has no new exercise left, the later one leads. Each topic's exercise is chosen by the same level rule as in a practice set; after two misses in a row on a weak topic, when some exercise of the topic has a level and no new easy one is left, the reason is `LESSON_FIRST` ("Read the lesson again, then practise this topic") and the exercise is the nearest level; `EARLIER_TOPIC` wins when both apply. The consumer reads the links from content (`content/course-plan`, on content's own role) once a call, before the transaction of the first message, and the nightly job once a run; adaptive keeps no copy. A changed link therefore counts at the student's next learning event or the next night. When the read fails or takes longer than 1.5 s, the topics are ranked without links and the error goes to Sentry. The next lesson is decided in one place: without a recommendation that opens, the card takes the first unfinished lesson of the static outline that the student can open. Lessons that adaptive recommended before stay until the student's next activity or the nightly job ranks again, or until their snooze ends. Adaptive does not know languages, and an exercise goes offline with its lesson without an event. The card therefore shows the first recommendation that opens in the student's language. A lesson recommended before must be in the static outline of its course. An exercise opens practice on its topic, so it is passed over when the catalogue does not list the course, or when the catalogue has `hasExercises: false` for the topic and `GET /content/v1/exercises` does not return the exercise. An exercise with the reason `EARLIER_TOPIC` or `LESSON_FIRST` is always checked with content, whatever the catalogue says: with only repeats left to open, mastery would not change and the card would stay on that topic. When it does not open, the next recommendation that opens leads, also when the topic has another new exercise that would, because adaptive names one for each topic. A recommendation whose check fails or takes longer than 2.5 s is shown unchecked. When none opens, or when the first is known not to open and the others cannot be read, the next step comes from the static content; after "Remind me tomorrow" the card shows the next other recommendation that opens, or the next lesson when there is none. When `/dashboard` takes longer than 3.5 s after the client config has settled, the card looks for that next step meanwhile. It looks for at most 2.5 s and then shows the course list. Once the card shows something, only the student changes it. A weak topic with `hasExercises: false` has no practice link, unless `/recommendations` names an exercise there that the student can open.
- **Exam readiness:** at the top of `/exams`, below a running attempt, whose clock is ticking, and outside the module gate, so it stays while exams is in maintenance. It shows the days left and the first topic, and folds the others. The browser joins the nearest exam date ahead (planner), `/mastery` and the topics in the static catalogue into days left and a list of topics: needs practice, not started or strong. A topic without a free live exercise in the student's language (`hasExercises: false` in the catalogue) says that there are no exercises yet, has no practice link and comes last, unless `/recommendations` names an exercise there that the student can open. Weak topics (mastery below 0.4) come first. Among them lead the ones that `/recommendations` names with a new exercise the student can open, in the order of `/recommendations`, so that both start with the same topic. The list waits at most 1.5 s for that. It gives no grade prediction. The card asks for the course of an exam date without one and stores it with `PATCH /planner/v1/items/{itemId}`. Known limits: a catalogue written before `hasExercises` existed links every topic until the next publish; a premium student sees "no exercises yet" on a topic with only premium exercises, unless `/recommendations` names one, because the public catalogue counts only free ones; a saved draft that changes the topics of a live exercise moves `hasExercises` at the next publish of a lesson, exercise or exam question, so until that draft is itself published a topic can lose its link or link to an empty practice page; `premium` on a question takes effect when it is saved, but `hasExercises` follows only at the next publish; `/recommendations` holds at most 10 items over all courses, and leaves out snoozed ones, so a weak topic it does not name is listed without that promise.
- **Exam results (LRN-61):** `/dashboard` adds `examResults` (the last 10 final results, oldest first: Stockholm date, score share, passed) and `examTopics` (at most 3 topics that lost most points over them, from `exam_summaries.per_topic`; exams graded before that column count only in the chart). Both are absent until the student has a final result, and the card on the dashboard is left out when adaptive fails. It offers a link to practise, no grade or rank.
- **Insights (LRN-65, ADR-0063):** `GET /v1/insights` finds patterns in the student's own exercise answers and counts them, on request; nothing is stored. The answers and the open mistakes come from exams' exported `createAnswerHistory` (§5.3), whose open mistakes follow the same SQL condition as `GET /exams/v1/mistakes`; both are read side by side, called with the user of the token only and a 1.5 s timeout; the level comes from `topic_items`. When exams fails or is late, the error goes to Sentry without the user, and the response has `answersAvailable: false` with the mastery, the review dates and the topics due. The rules are pure functions in `engine/insights.ts`; their limits come from a simulation (`docs/plans/insights/report.md`) and change only with a new run. A topic without a `reviewOn` and without answers was never practised: its mastery of 0.3 is only the starting value, so it is not weak. Known limits: an exam does not count as practice in the "after a break" pattern, only exercise answers do; and a mistake in a lesson that is offline counts, but is not on the page `/mistakes`, as only content knows that. Exercises that the student cannot open (unpublished, or premium without access) are left out of the mistakes, but their answers stay in the patterns and counts.
- **Routes:** `/api/adaptive/v1/dashboard`, `/recommendations`, `/recommendations/{id}/dismiss`, `/mastery`, `/insights`, `/practice-sets`.
- **Tables:** `mastery`, `practice_days`, `attempted_exercises`, `exam_summaries`, `habits`, `recommendations`, `dashboard_summary`, plus a nullable `class_id` reserved for future teacher views (C-01).
- **Events.** In: `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `tutor.question.answered`, `achievement.unlocked`, `study.streak.updated`, `content.published`, `content.unpublished`, `subscription.changed`, `user.deleted`, `user.export.requested`. Out: `profile.mastery.updated`, `recommendation.updated`.
- **Dashboard page (ADR-0068):** `/dashboard` shows, from the top: the living island of the week with the level and a link to `/island` (§5.9), one card for each started and unfinished course (the course used last first, at most four, then a link to all courses), and the insights. A card has the lessons done, the next lesson, the strong topics (from `/mastery`, left out when adaptive cannot say) and "Continue"; with one active course its path of lessons stands open beside it. The cards come from the static content and the student's progress from content, and wait for neither gamification, adaptive nor planner; the 3D scene loads after them. With gamification down or switched off there is no island, and the cards stand at the top. The insights are the key numbers and one finding, and the rest behind one closed "Statistics, topics and habits" (ADR-0069). The key numbers are the streak with the study days of the last 30 as dots (both from planner's habits; without them adaptive's count alone), the XP of today against today's goal (from the island's answer; a goal changed during the week is named as the one from the next island), and right first tries. They show together once each answer is there or has failed; that takes 15 s at most (5 s for the client config, 10 s for a request). One without a value is left out. The streak, the study days and the goal stay out until the next visit when they failed, so that the row does not change while it is read; right first tries can still come later in the same visit, when the insights are read again. The goal shows only when the island is of today, and not with an island that may be another student's. The streak is planner's `currentStreak`, because adaptive's keeps its last value after the streak has ended. Its line says whether today counts, and that one missed day is fine; the line is left out when the answer is from an earlier day, or when the island has XP for maths today that planner does not know yet. A streak of 0 is an invitation to start one. "Statistics, topics and habits" holds the next step, the other findings, the reviews and mistakes, then the topics (weakest first, each with the student's own numbers and one action), right on the first try (counts per level, and a chart once a level has 40 answers), focus time and mastery over eight weeks, exam results, study habits and a link to the progress page. These parts come from `/insights` (§5.6), adaptive's dashboard, gamification's progress and planner's habits; gamification's progress is read only when the part is opened. Each part is left out alone when its data fails, and one line says so; a planner that is switched off leaves out the streak without that line. Below 10 first tries only what the student unlocks, the link and the results of graded exams show; when the insights or the answers cannot be read, that limit does not hold. Reviews are counted without the topics reviewed today on this device, and without those that have no exercise the student can open. The search stops at 5 topics and then says "5 or more". Below 10 first tries the reviews and mistakes are links without a number. The next step is adaptive's recommendation, or the next lesson of the static content when that fails or takes more than 3.5 s after the client config has settled. "Remind me tomorrow" puts it off. When the insights fail, their card says so and offers to try again.
- **Failure behaviour:** each part of a page that needs adaptive says so or is left out (§5.9); recommendations are eventually consistent; a nightly reconciliation rebuilds the summary.
- **SRS:** FR-ADP-01..03, FR-EXM-05, FR-AI-05, NFR-03.

### 5.7 Planner

- **Responsibilities:** tasks, deadlines and exam dates; email and in-app reminders; the iCal feed; habit chains and streaks.
- **Reminders:** stored in `planner.reminders` with `due_at` (computed in the student's timezone). The `planner-reminders` job runs every minute and emits `planner.reminder.due` for due rows. Jobs `planner-daily-digest` (06:30) and `streak-at-risk` (19:00) run in Europe/Stockholm time.
- **Streak:** the number of study days in a run. One missed day does not end the run, two in a row do (ADR-0059). `streak-at-risk` therefore warns on the day after a missed day.
- **Course of an exam date:** the form offers the courses of the static catalogue that have topics, optionally, so that exam readiness (§5.6) need not ask. A saved course can be changed but not cleared, and an edit sends the course only when the student changed it, so a course that is not listed stays. Without the catalogue the form saves as usual, without the field.
- **Study plan:** an open exam date ahead with a course offers a plan of the course's unfinished lessons (static outline and lesson progress) over the weekdays that the student chooses, from tomorrow to the day before the exam. Premium lessons that the student cannot open are left out, and the page says how many; when access cannot be checked they stay in the plan with a note. The browser makes the plan; nothing is stored until the student saves it. Each session is then an ordinary `studySession` item, created with its own `Idempotency-Key`, so a retry adds only the missing ones. Before each save and retry the browser reads the exam date and the course's sessions again; when the exam has changed, the course has an open session that the student has not seen as it is now, or a session would be in the past, it saves nothing more and shows the new plan. It reads the exam once more after the last save, and deletes no old session when the exam has changed. A lock of the browser (`navigator.locks`, one for each course) lets one tab save at a time: a second tab says that it waits, then reads the planner again and shows the sessions of the first. It waits for at most a minute, or until the browser refuses the waiting, then saves nothing and asks the student to close the other tab or try again. The browser frees the lock when the first tab is done or closed. When the planner cannot be read as a whole, the plan stops. Two devices that save in the same second, two tabs of a browser without this lock, or a request that the server finishes after its tab stopped waiting for the answer can still double sessions, which the next plan then lists. Open sessions ahead in the same course are listed and, if the student agrees, deleted after every new one is saved. The list names the sessions that a plan on this page saved in the last half hour and those after the exam. When progress cannot be read, the student can plan all lessons.
- **Long lists:** `GET /v1/items` returns at most 500 items, the earliest first. The browser reads on from the last time of a full answer; when it cannot read everything, the planner page shows what it has and says that the list is not complete.
- **iCal:** `GET /api/planner/v1/ical/{token}.ics`, 256-bit token stored as SHA-256, revocable, `Referrer-Policy: no-referrer`, cached 15 min on the CDN, path redacted from logs.
- **Erasure:** a row in `reminder_pauses` pauses a student's reminders, digest and streak warning for the newest open erasure request. `erasure_cancellations` keeps each cancellation, so that its request, or an older one, changes nothing when it arrives later: the events may come in any order. The nightly purge also ends a pause whose request is cancelled.
- **Tables:** `items`, `reminders`, `habit_days`, `streaks`, `ical_tokens`, `reminder_pauses`, `erasure_cancellations`.
- **Events.** In: `lesson.completed`, `exercise.attempted`, `exam.graded`, `user.updated`, `profile.mastery.updated`, `user.deletion.requested`, `user.deletion.cancelled`, `user.deleted`, `user.export.requested`. Out: `planner.item.completed`, `planner.reminder.due`, `study.streak.updated`, `study.streak.at-risk`.
- **Failure behaviour:** reminders are best effort; a missed minute is caught by the next run; the digest is a second path.
- **SRS:** FR-PLN-01..04.

### 5.8 Notifications

- **Responsibilities:** in-app inbox and email through Resend (DKIM, custom return path `mail.qmath.<tld>`, DMARC); bilingual templates; preferences; RFC 8058 one-click unsubscribe (HMAC-signed token); bounce and complaint suppression from Resend webhooks.
- **Routes:** `/api/notifications/v1/inbox`, `/inbox/unread-count`, `/inbox/{id}/read`, `/inbox/read-all`, `/preferences`, `/unsubscribe`.
- **Erasure:** a student gets one email when an erasure is requested and one when it is cancelled; both are account messages, sent whatever the preferences. The events may come in any order, so `erasure_events` keeps the ID and time of each for 35 days, also from a replay. Just before it sends, the email sender drops the email of a request that is cancelled or older than another erasure event, and the email of a cancellation while a newer request is open.
- **Tables:** `inbox` (90 d), `preferences`, `suppressions` (hashed addresses), `erasure_events` (35 d).
- **Events in:** as listed in events.md §3. **Out:** none. External sends are skipped for replayed events.
- **Failure behaviour:** never on a learning path; an email provider outage is absorbed by the queue.
- **SRS:** FR-PLN-02, PRV-05.

### 5.9 Gamification

- **Responsibilities:** weekly study islands driven by study events, focus sessions, the daily goal, and attainable achievements (ADR-0059); no pay-to-win, no leaderboard at launch. The student app no longer has the older city: `/city` redirects to `/island`. Its tables are still filled and its routes still answer until the contract step of ADR-0059.
- **Island:** one row per student and week (Monday to Sunday, Europe/Stockholm), created with the first XP. The day comes from `meta.occurredAt`. `level = min(7, 1 + floor(xp / xpPerLevel))`, where `xp_per_level` is the daily goal at that moment. The biome follows from the week and the student, so six weeks show all six.
- **Page:** `/island` (`apps/web/features/island`) is only the game (ADR-0059, ADR-0068); the learning insights are on the dashboard (§5.6). The living island fills the first screen, with the level and the steps back to earlier levels, and what the next level adds. Where the page is at least 52rem wide the daily goal and the focus timer lie on glass over it. Where it is narrower, also through large text, they are cards below, side by side where they fit, and once a clock has run the timer is one compact row above the island. The wheel zooms the scene only with Ctrl or Cmd, so the page always scrolls past it. Below are a folded list of this week's landmarks, with links to practise (it opens by itself when the scene breaks), and "How far you have come" (`journey/`): the XP of all time from `/points`, the six newest finished islands as pictures linking to their reviews, the achievements from `/achievements`, and links to the map and the progress page. Each of these parts is left out alone when its data fails. A new student sees a line of encouragement instead of zeros. A week that waits for its review is pointed out beside the next level. When the island cannot be read, the page still links to the review and the mistakes, and `/exams` always does. `layout.ts` turns the island into a list of objects, the same for the same input; `scene.ts` draws it with `three`, which loads on demand on the pages with an island only. The camera is orthographic. `pixel-art.ts` draws at a third of the resolution (half on phones), in flat steps of light, and puts a line one pixel wide round every object. Shapes with the same glow are merged, so an island stays far under 150 draw calls. Without WebGL the list of landmarks has the same content.
- **Shell, dashboard and practice:** `features/island/focus/store.ts` holds one copy of `GET /island` for the page, the shell and the dashboard, so they ask once. The shell asks on every page load and when the tab is shown again. The clock counts to `endsAt`, corrected by the `date` header when the device clock is off by more than 5 s. On its return to a tab the browser also asks who is signed in, with gamification off or in maintenance too, and clears the copy for another student or none. It does not ask on a page load, because a class can share the rate limit of `/api/profile/*` (§8): the dashboard and the exercises already know the student, and otherwise it asks once when a session has given its result. Left open: on a page where the student is not known yet, the island and clock of the first student stay after a change of student until `GET /island` answers. When the time is up, the browser asks for the island until the server has settled the session; it never ends the session itself. The shell reads the island when an answer is sent and, when it is right, at most three times more in 35 s. It shows by how much the XP of the island went up, without focus time and planner items; a lesson finished just before can be in it. The dashboard shows the scene of the week without drag or wheel; `/island` and the review of a week show it with them. All are `features/island/hero`, with a still picture until `three` has loaded and without WebGL; the button that pauses the movement is remembered in the browser (`qm-island-paused`). All of it is absent while gamification is down or off, and the dock also while it is slow.
- **Finished islands:** `/island/review/{weekStart}` and `/island/map` (`apps/web/features/island/archive`). The review has three steps: the island (with the living scene and the steps back through its levels), what the student did, and up to three weak topics from `GET /api/adaptive/v1/mastery` with links to practice, or to a lesson when the topic has no exercises. Opening the last step marks the week as reviewed. The map reads `GET /v1/islands` a page at a time as the student moves to older weeks. It uses one WebGL context, builds only the islands in view, merges each into one mesh for each material and draws only while the map moves, so any number of islands stays under 200 draw calls. The list beside the map has the same weeks.
- **XP:** the ledger is the source: one row per credited thing, with its day and topics. An event with several topics counts its XP once for the island and for each of its topics. Completed planner items and focus sessions share a daily cap of half a goal. An advisory lock per student serialises consumer, focus routes and cap.
- **Focus sessions:** fixed length, at most one open per student (partial unique index). The end is settled at the next `GET /island` or start; the XP counts for the day on which the time was up.
- **Progress page:** `/island/progress` (`features/island/progress`) shows `/progress` as a heatmap of 53 weeks, a table, this month and bars by topic, how a student earns XP, the strength of each topic from adaptive's `/mastery`, and the achievements. Each part shows without the others.
- **Study map (ADR-0070, ADR-0072):** at the right of the course, or above the lessons on a narrow screen, the course page shows how many others are studying the course now (`features/study-map`), over a 3D scene of Campus Valla drawn with `@deck.gl` 10 from one static file. The course, lesson and practice pages report with `PUT /presence` on opening and every 5 minutes while the tab is visible; "now" is the last 10 minutes. The server hides every number below 10 and rounds the others down to 5. The map grows over the lessons under a resting mouse, on a click and with its button. Only for a student who turned on the switch on the account page does it look up the university, from the IP address and a list of ranges in the code (`domain/campus.ts`); the address is never stored or logged. The walks of the dots are invented. `GAMIFICATION_STUDY_MAP` turns all of it on; it stays unset in production until the DPO has signed.
- **Routes:** `/api/gamification/v1/island`, `/islands`, `/islands/{weekStart}`, `/islands/{weekStart}/review`, `/goal`, `/focus-sessions`, `/focus-sessions/{id}/end`, `/presence`, `/presence/sharing`, `/progress`, `/achievements`, `/points`; deprecated: `/city`, `/city/placements`.
- **Tables:** `islands`, `focus_sessions`, `goals`, `presence` (one row per student, deleted within two hours), `campus_sharing`, `achievements`, `ledger` (one row per credited thing, unique, so XP is awarded once), and `cities` and `placements` until the contract step.
- **Events.** In: `user.created`, `lesson.completed`, `exercise.attempted`, `exam.graded`, `planner.item.completed`, `study.streak.updated`, `profile.mastery.updated`, `user.deleted`, `user.export.requested`. Out: `achievement.unlocked`, `city.level.changed` (the level of the island of this week, once per rise, also from a focus session). Notifications subscribes to level 7 only.
- **Rebuild:** `gamification.rebuild_islands()` sets the XP of each island to the sum of its ledger rows and never lowers one. The migration of the switch ran it once. The database owner runs it again after a release in which the older app still wrote ledger rows after that migration.
- **Failure behaviour:** optional UI; the island collapses to a placeholder; events catch up from the queue. Lessons, practice and exams never wait for it.
- **SRS:** FR-GAM-01, FR-PLN-04.

### 5.10 Billing

- **Responsibilities:** Stripe Checkout and Customer Portal (hosted, PCI scope SAQ-A, no card data reaches Qmath, PRV-06); entitlements; webhook processing; refunds through admin; reconciliation.
- **Webhook:** `POST /api/billing/v1/webhooks/stripe` verifies `Stripe-Signature` on the raw body (300 s tolerance), inserts the event ID into `billing.stripe_events` (unique, dedup) and enqueues it on `billing_stripe`, then returns `200` within 1 s. The consumer re-fetches the subscription, applies a version guard on `stripeEventCreated`, writes the subscription and the outbox row, and emits `subscription.changed`, `payment.failed` or `refund.issued`.
- **Jobs:** `stripe-reconcile` daily 04:00. Plans are published as `/config/plans.{locale}.json` on every price change.
- **Erasure:** the events may come in any order, so `user.deletion.requested` cancels in Stripe only what is older than the request (`subscriptions.stripe_created_at`, Stripe's own time; a row without it counts as older), and nothing when the request is in `erasure_cancellations`. `user.deletion.cancelled` is kept there for 35 days, also from a replay.
- **Tables:** `customers`, `subscriptions`, `stripe_events`, `invoices` (minimised, 7 years, `customer_ref` after erasure), `erasure_cancellations`.
- **Failure behaviour:** Stripe calls use 3 s × 2 attempts behind a breaker; on Stripe outage the API returns `503 BILLING_UNAVAILABLE` and entitlements keep working from Postgres; Stripe retries webhooks for 3 days and reconciliation catches the rest.
- **SRS:** C-02, PRV-06, FR-ADM-03.

### 5.11 Admin

- **Responsibilities:** the separate admin app and domain: account search, view, suspend and reinstate; subscriptions and refunds; GDPR export and erasure on a user's behalf (two-person rule for erasure; while there is one admin, the requester may approve after 24 h, ADR-0048); the CMS UI; feature flags and maintenance; health and cost views; the AI cap; dead-letter re-drive and event replay; the audit log.
- **Identity** (gap G2, hosting-alternatives §6): admins sign in to the same Supabase Auth instance as students, are invited only, and must enrol TOTP. Access needs a row in `admin.admins` with one or more roles (`admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor`) **and** a session at `aal2`. Step-up for refunds, exports, erasure, suspend and flag or maintenance changes needs an MFA verification in the last 10 min. The admin app is reachable only from allowlisted IPs (Vercel Firewall).
- **Request path:** role and step-up check → write the **intent** audit row (fail closed: `503 AUDIT_UNAVAILABLE`) → call the module's admin interface → write the **outcome** row. Long operations return `202 {jobId}`; a 5-minute sweeper writes `outcome: UNKNOWN` for intents with no outcome.
- **Audit:** `admin.audit_log` is INSERT-only for the admin role (no UPDATE or DELETE grants) and hash-chained (`prev_hash`). A nightly job copies new rows to the Object Lock bucket in the Bedrock account (2 years, §11.2).
- **Tables:** `admins`, `audit_log`, `flags`, `maintenance`, `jobs`, `cost_snapshots`.
- **Events.** Out: `config.deployed`. In: `ai.spend.threshold.crossed`, `ai.circuit.changed`, `user.erasure.finalized`, `content.published` (completes CMS publish jobs, ADR-0045).
- **SRS:** FR-ADM-01..07, NFR-07, NFR-10, FR-AI-04.

---

## 6. Key cross-module sequences

1. **Learning loop:** `lesson.completed` and `exercise.attempted` fan out to adaptive, planner (habit days), gamification and analytics.
2. **Exam with AI:** §5.3 and §5.4. Results show `gradingStatus: PARTIAL | GRADING_AI | COMPLETE`; AI grades are final (ADR-0047).
3. **Tier change:** Stripe → billing → `subscription.changed` → profile (claims), content (entitlement), exams, tutor (tier projection), adaptive, notifications. Each module enforces its own entitlement copy; `qm:tier` is a UI hint only.
4. **GDPR erasure and export:** §11.4 and [`contracts/events.md`](contracts/events.md) §6.

---

## 7. Scheduled jobs

`pg_cron` runs in UTC. Jobs that must follow Europe/Stockholm local time run hourly and act only in the matching local hour.

| Job | When | Does |
|---|---|---|
| `outbox-dispatch` | every 10 s | `platform.dispatch_outbox()`: outbox rows → consumer queues |
| `consumer-drain` | every 30 s per consumer | `pg_net` call to `/api/internal/consumers/{module}` |
| `exam-autosubmit` | every minute | Submit attempts past `deadline + 15 s` |
| `planner-reminders` | every minute | Emit `planner.reminder.due` for due reminders |
| `admin-audit-outcome-sweep` | every 5 min | `outcome: UNKNOWN` after 5 min, alert |
| `ai-spend-snapshot` | hourly | Σ pools, threshold events |
| `gdpr-tracker-check` | hourly | Alert on trackers pending > 72 h; day-20 alert on the 30-day deadline |
| `erasure-execute` | hourly | Start erasures whose 7-day grace has ended |
| `gamification-presence-purge` | hourly | Delete study map rows older than 1 hour (ADR-0070) |
| `profile-inactivity` | 03:10 | Warn accounts inactive for 24 months; start the erasure 30 days after an unanswered warning (§11.5) |
| `analytics-daily-aggregate` | 02:15 | Build curated and aggregate tables |
| `offsite-backup` | 02:30 | GitHub Actions: `pg_dump` → S3 eu-north-1 (§12.2) |
| `audit-export` | 02:45 | Copy new audit rows to the Object Lock bucket |
| `retention-sweep` | 03:30 | Purge rows past retention in every module (§11.5) |
| `stripe-reconcile` | 04:00 | Repair subscription drift |
| `ai-pending-redrive` | 05:00 | Re-drive `PENDING_AI` items |
| `planner-daily-digest` | 06:30 | Digest reminders |
| `cost-snapshot` | 07:00 | Daily Vercel, Supabase and AWS cost snapshot for the admin cost view |
| `streak-at-risk` | 19:00 | Emit `study.streak.at-risk` |
| `ai-cap-recompute` | monthly | Recompute the dynamic AI cap (§5.4) |
| `ai-eval-sample` | weekly | Score a ~1 % answer sample (ADR-0036) |

Each job records its last success in `platform.job_runs`; a stale entry alerts (§13).

---

## 8. Capacity and quotas

| Limit | Value | Owner |
|---|---|---|
| Supabase compute | Small (2 GB) at launch; Medium or Large near 10k students | Platform owner |
| Postgres connections | Supavisor transaction pooling for serverless functions | Platform owner |
| Vercel function concurrency | Fluid compute, Pro limits; spend limit set in Vercel Spend Management | Platform owner |
| Vercel Firewall | Rate limits per route: `/api/profile/*` 100, `/api/tutor/*` 150, `/api/exams/*/submit*` 100, `/api/analytics/*` 600, iCal 600 per 5 min per IP | Platform owner |
| Bedrock TPM/RPM per `eu.` profile | Sized per route before launch (ADR-0035 method) | Tutor owner |
| Resend sending quota | Plan sized to reminders and digests | Notifications owner |

---

## 9. Frontends

- `apps/web` and `apps/admin` are Next.js apps with en/sv message bundles, KaTeX and three.js/D3 widgets. Visualisation compute stays in the browser.
- **Degradation contract:** each module UI sits behind an error boundary. Optional modules (tutor, island, recommendations, notification badge) collapse to a placeholder. Core modules (lesson renderer, exercise checker, exam runner) retry with backoff and persist locally. `503 MAINTENANCE` shows the bilingual module message.
- **Rendering** of CMS and tutor Markdown goes through `@qmath/render` (HTML disabled, KaTeX `trust:false`, rehype-sanitize, DOMPurify through Trusted Types). Both apps load the widget styles from `@qmath/render/widgets.css`.
- **CSP:** `script-src 'self'` with nonces, no `unsafe-eval`, `frame-ancestors 'none'`, `connect-src 'self'` plus the Supabase project URL, and on admin the origin of Storage's S3 endpoint (asset uploads). Enforced everywhere: the e2e suites run on production builds and fail on any violation. `QMATH_CSP_REPORT_ONLY=true` turns a dev deployment to Report-Only; production never sets it.
- **Sessions:** Supabase SSR helpers keep the session in `HttpOnly`, `Secure`, `SameSite=Lax` cookies; tokens are not stored in `localStorage`.
- **Client telemetry:** Sentry browser SDK for errors and Web Vitals, no PII; `release` is a Sentry tag, not a metric dimension.

---

## 10. Identity and access summary

| Caller | Credential | Reaches |
|---|---|---|
| Student (free or paid) | Supabase JWT with `qm:uid` | Student routes; RLS scopes data to `qm:uid`. Tokens without `qm:uid` are rejected (ADR-0028) |
| Future teacher | Supabase JWT, `qm:roles` includes `teacher` | Future `/api/teacher/*`, tenant-scoped (C-01) |
| Admin | Supabase JWT at `aal2`, row in `admin.admins`, allowlisted IP | Admin routes only (§5.11) |
| Stripe | Webhook signature | Billing webhook route |
| Calendar clients | iCal token | iCal route |
| `pg_cron` / `pg_net` | Shared consumer secret (rotated every 90 days) | `/api/internal/*` routes |
| Vercel functions → AWS | Vercel OIDC token → IAM role `qmath-{env}-vercel-runtime` | Bedrock `eu.` profiles, the off-site and audit buckets |
| CI | GitHub OIDC → IAM role `qmath-gh-ai-eval`; Supabase access token and Vercel token as GitHub secrets | Golden-set Bedrock calls; migrations; deploy promotion |
| Developers | Vercel, Supabase and AWS accounts with MFA; GitHub with 2FA | Dashboards; prod data only through break-glass runbooks |

---

## 11. Security and privacy

### 11.1 Defence in depth

| Layer | Controls |
|---|---|
| Edge | Vercel TLS, HSTS, Vercel Firewall rate limits and IP blocks, admin IP allowlist, security headers and CSP |
| Identity | Supabase Auth, verified email, optional TOTP for students, mandatory TOTP and `aal2` for admins, short-lived access tokens with refresh rotation, `qm:uid` fail-closed hook |
| API | zod validation on every route, body limits, `userId` only from `qm:uid` (IDOR prevention), idempotency keys, problem+json without internals |
| Data | RLS, per-module Postgres roles, encryption at rest (Supabase), signed URLs for private buckets, no `service_role` key in request paths |
| AI | Bedrock only through `eu.` profiles; SCP `scp-bedrock-eu-only` and the runtime role policy ([`ops/aws/`](../../ops/aws/)); invocation logging off in prod |
| Supply chain | gitleaks, OSV-Scanner, Semgrep in CI; Renovate weekly |
| Response | Runbooks RB-09 to RB-11 ([`../operations/runbooks/README.md`](../operations/runbooks/README.md)) |

### 11.2 Admin audit (ADR-0018 intent)

- One row per phase (`intent`, `outcome`): `audit_id` (ULID), `ts`, `actor{adminId, roles, ipTruncated, aal, authTime}`, `action`, `target{type, id}`, `reason`, `request_id`, `result`, `diff` (config only, PII hashed), `prev_hash`.
- INSERT-only grants; reads of student PII are audited too (`pii.view`, `account.search`); the `auditor` role queries it.
- The nightly copy to an S3 Object Lock bucket (COMPLIANCE, 2 years) in the Bedrock account makes the log tamper-evident outside the database.

### 11.3 Consent and pseudonymisation

- The consent banner appears before any non-essential collection, in sv and en. Before sign-in, consent is kept only in `localStorage`, and it is synced on first sign-in.
- `PUT /profile/v1/me/consent {analytics, deviceSignals, marketingEmail, policyVersion}` appends to `profile.consent_log` and emits `user.consent.changed`. Analytics applies it within 60 s; withdrawal takes effect immediately on the client.
- Device signals (PRV-02) are collected only with `deviceSignals` consent and only where the browser supports them: network type and effective speed (no SSID), battery (Chromium only), orientation, audio output (browser-exposed only), resolution, timezone and theme. Unsupported signals are skipped.
- `pseudo_id` is a random UUIDv4 in `analytics.pseudonyms`, keyed on `qmathUserId`, readable only by the analytics role. It cannot be derived from either ID; deleting the mapping unlinks all curated rows.

### 11.4 GDPR rights (ADR-0019, ADR-0029 intent)

- **Export:** `POST /profile/v1/me/exports` (recent re-authentication) or the admin route creates a tracker in `profile.dsr` and emits `user.export.requested`. Exams exports each exam and exercise answer with the question text the student saw, never the key or the solution. Content exports each lesson note with its text, also of an unpublished lesson, and each mark in a book with its quote and comment, and the reading positions. An answer from an attempt made before exams kept its questions (§5.3) may have no question text. Each module writes `gdpr-exports/staging/{id}/{module}.json` and emits `gdpr.export.part.ready`. The orchestrator zips the parts (JSON plus a sv/en README) and emits `user.export.ready`; the email contains no data and no link. The student downloads in-app through a 15-minute signed URL; files expire after 7 days.
- **Erasure (7-day grace):**
  1. `DELETE /profile/v1/me` (recent re-authentication) or the admin route (step-up plus a second approver, or the requester after 24 h while there is one admin, ADR-0048) bans the auth user (`banned_until`), revokes sessions, creates the tracker and emits `user.deletion.requested`. Billing cancels the subscription and planner pauses reminders. Support can cancel during the grace period (`user.deletion.cancelled`), and reminders start again. Planner keeps the cancellation for 35 days, so that a late or replayed request cannot stop them. Billing keeps it for 35 days too, so that a late request cancels no subscription (§5.10). Notifications tells the student about the cancellation and keeps requests and cancellations for 35 days, so that no late email says the account will be deleted (§5.8).
  2. At T + 7 d the `erasure-execute` job emits `user.deleted` (outbox). Every module deletes its rows and files idempotently, writes a tombstone (35 d) and emits `gdpr.erasure.completed`. Analytics deletes curated rows by `pseudo_id`, then the mapping. Billing deletes the Stripe customer and minimises invoices. Notifications keeps the suppression hash.
  3. When all modules are done, the orchestrator writes the **erasure ledger record** `erasure-ledger/{qmathUserId}.json` to the Object Lock bucket in the Bedrock account (retention ≈ 100 days). This write is **fail-closed**: erasure does not finalise without it. The ledger lives outside the database so that a database restore cannot lose it.
  4. It deletes the profile and the auth user last, and emits `user.erasure.finalized`.
  5. The hourly check alerts on trackers older than 72 h; a day-20 alert protects the 30-day legal deadline.
- **Restores** replay the erasure ledger before any cut-over (RB-01).

### 11.5 Retention schedule (PRV-04; DPO to confirm)

| Data | Retention |
|---|---|
| Account and profile | Account lifetime. Inactive for 24 months → warning → 30 days later, if still inactive, the erasure flow with its 7-day grace (`profile-inactivity`, [contracts/events.md §6.1](contracts/events.md)). Any sign-in or activity after the warning cancels it. Suspended accounts are never erased by this job, and an account on a paid plan is neither warned nor erased (the guard trusts `profile.users.tier`, projected from `subscription.changed`: an accepted limit) |
| Account that was never confirmed | 30 days after the last confirmation link |
| Learning profile, lesson progress, notes and bookmarks in lessons (also when the lesson is unpublished), marks and reading positions in books, exam attempts and feedback, planner, islands, focus sessions, daily goal; the old city until its tables are dropped | Account lifetime (completed planner items 12 months) |
| Reminder pause / cancellation of an erasure request (IDs and times only) | Until the erasure or its cancellation / 35 days |
| Tutor Q&A text (scrubbed) | 180 days |
| Raw analytics events and device signals | 30 days |
| Curated (pseudonymous) analytics | 24 months |
| Anonymous aggregates (k ≥ 10) | Indefinite |
| Study map: the course a student is studying and, with their choice, the university | At most 2 hours |
| Study map: the choice to be counted at a university | Account lifetime |
| In-app notifications | 90 days |
| Billing invoice references | 7 years (minimised) |
| Billing: cancellation of an erasure request (IDs and times only) | 35 days |
| Notifications: erasure requests and their cancellations (IDs and times only) | 35 days |
| Outbox rows / processed-event keys / tombstones | 30 / 7 / 35 days |
| Dead-lettered notification emails (`notifications_email_dlq`) | 30 days, like the outbox (D-08) |
| Dead-lettered email provider feedback (`notifications_feedback_dlq`) | 30 days, like the outbox (D-08) |
| In the browser: unsent exercise answers, practice sets, the review, with `qmathUserId` | Until sent, emptied or replaced. Removed on that device on sign-out, when the form for deleting the account is sent, and when a page with exercises or the dashboard loads for another student. No time limit, and the erasure does not reach other devices. Finished lessons that wait to be saved: §5.2 |
| In the browser: the text of a lesson note that is not saved, with `qmathUserId`, the lesson ID and the version it was written on; and a mark or comment in a book that is not saved, with `qmathUserId`, its place, its kind and the quoted text (`sessionStorage`, that tab only) | Until saved or discarded, or until the tab closes; the browser can bring it back when it opens a closed tab or its last session again. Removed in that tab on sign-out, when the form for deleting the account is sent, and when a lesson, a section of a book or the page with all notes loads for another student. Other tabs and devices are not reached |
| In the browser: unconfirmed exam answers, with the attempt ID | Until saved, until the server has a newer answer, until the field is emptied before an answer was saved, or until read on the result page. Removed on that device on sign-out and when the form for deleting the account is sent, not for another student. Other devices are not reached |
| Application logs (Vercel, Sentry) | Plan default, at most 30 days; no PII by design |
| Admin audit | 2 years (Object Lock copy) |
| Erasure ledger (opaque ID only) | ≈ 100 days after erasure, longer than any backup |
| Supabase daily backups / off-site dumps / PITR | 7 days / 35 days / 7 days (from 10k) |
| GDPR exports | 7 days |
| Bedrock invocation logs | Disabled in prod |

### 11.6 Subprocessors

- **Vercel** (hosting, functions in Frankfurt; global CDN for static assets) and **Supabase** (database, auth, storage in Frankfurt): processors with DPAs; SCCs for any US support access.
- **AWS** (Bedrock EU inference, off-site and audit buckets in eu-north-1): processor; Anthropic is not a subprocessor when reached through Bedrock (confirm).
- **Stripe Payments Europe:** processor, and independent controller for fraud and KYC.
- **Resend** (email), **Sentry** (EU region, errors without PII), **PostHog** (EU Cloud, consented UX analytics only): processors.
- **Google, Microsoft, Apple:** independent controllers for social sign-in.
- **GitHub:** operational tooling only, never student PII.
- **The DPIA is a launch gate** (ADR-0037), with DPO sign-off on §17 Q8–Q15.

### 11.7 Security incidents

- Roles: platform owner = incident manager; PO = communications lead; DPO decides on notification.
- RB-09 personal-data breach (72 h IMY decision, Art. 33/34, breach register); RB-10 secret or credential exposure; RB-11 Supabase region outage.
- Assurance: a STRIDE pass per module and a yearly tabletop exercise. There is no external penetration test before the free launch ([ADR-0051](adr/ADR-0051-launch-without-external-pen-test.md)). The pass per trust boundary in [`security/stride.md`](security/stride.md), with its module map (§1a), counts as the per-module pass. The external test (identity flows and the admin app) is done, and its High findings fixed, before billing or the tutor launches or at 1,000 registered students, whichever comes first.

---

## 12. Resilience and recovery

### 12.1 Targets

- 99.5 % best effort, single region (SLOs in §13.1).
- RPO: 24 h for the database at launch (daily backups), 1 min once PITR is on (from about 10k students); 24 h for Storage files (nightly copy).
- RTO target 2–4 h against the requirement of one working day (C-07, NFR-12).

### 12.2 Backups

| Layer | Protection |
|---|---|
| Supabase daily backups | Included in Pro, 7 days. Replaced by PITR (7 days) from about 10k students |
| Off-site dump | Nightly GitHub Actions job: `pg_dump` (custom format) of the prod database and a sync of the `content-assets` and `exam-artifacts` buckets to `qmath-prod-offsite` in S3 eu-north-1 (SSE, versioning, 35 days) |
| Audit and erasure ledger | S3 Object Lock bucket `qmath-prod-audit` (COMPLIANCE) |
| Rebuildable | Lesson bundles (re-run the publisher), app deployments (Vercel keeps every deployment) |
| Not backed up | Raw analytics (transient), GDPR exports, logs |

The off-site copy is in eu-north-1, a different EU region from the database (`eu-central-1`, ADR-0050). There is no copy outside the EU (open question 12).

### 12.3 Restore summary (RB-01)

1. Declare the incident and switch maintenance on for the affected modules (RB-02).
2. Choose the restore point: Supabase daily backup or PITR timestamp, or the latest off-site dump.
3. Restore into a **new** Supabase project (Supabase restores into a new project) or, for a single module, restore its schema from the dump into a side schema.
4. **Replay the erasure ledger** for entries newer than the restore point before any cut-over (mandatory, ADR-0029 intent): delete those users' rows and files and rewrite their tombstones.
5. Re-import audit rows newer than the restore point from the Object Lock bucket.
6. Smoke-test, then switch the apps' Supabase environment variables to the restored project (or swap the schema) and redeploy.
7. Clear maintenance, write an audit record, run a post-incident review. Keep the old project for 7 days.

**Drills:** a quarterly restore drill into a scratch project, with the measured RTO recorded.

### 12.4 Failure isolation summary

| Failure | Impact | Containment |
|---|---|---|
| Bedrock or tutor down | Tutor and AI grading | Breaker, fallback, queued grading, hidden tutor UI. Lessons and exams fine |
| AI cap reached | AI features | Ladder, `PENDING_AI`, admin alert |
| Stripe down | Checkout, portal, refunds | Entitlements from Postgres, webhook retries, reconciliation |
| Supabase (Postgres or Auth) down | All dynamic features | Lessons and premium lessons still render from the CDN; maintenance page for the rest; accepted under 99.5 % |
| Analytics failure | Analytics gap | Fire-and-forget |
| Poison event | One consumer queue | Dead-letter queue after 5 reads, alert, re-drive (RB-07) |
| Exam-deadline burst | Symbolic grading delayed | `exams_symbolic` queue buffers; result `PARTIAL` |
| AI reservation contention | Some tutor requests | Retries, then `503 TUTOR_BUSY` |
| Vercel `fra1` incident | All functions | Accepted under 99.5 %; Enterprise failover is not used |
| Supabase cannot provision in Stockholm | New projects | Resolved by ADR-0050: both projects are in `eu-central-1` |

---

## 13. Observability

- **Errors and traces:** Sentry (EU) in both apps and the grader, with the correlation ID as a tag. User IDs are not sent; `pseudo_uid` (an HMAC) may be used for grouping.
- **Logs:** structured JSON from `@qmath/server` to Vercel logs (redacting `email`, `name`, `prompt`, `answer`, `Authorization`), retained per plan; Supabase logs in the dashboard.
- **Metrics:** fixed-cardinality counters in Postgres (`platform.metrics_daily`) for AI tokens, AI cost, quota rejections, `TUTOR_BUSY`, exam submissions, grading durations, sign-ups, dropped analytics events, dead-letter depth and outbox lag. No user IDs or release strings as dimensions (ADR-0022 intent).
- **Uptime:** an external uptime monitor checks `/health.json` (static), `GET /api/profile/v1/health` and `GET /api/billing/v1/health` every minute, including during exam windows.
- **Alerts** (to email and the on-call phone): availability check failing for 5 min; any dead-letter queue depth > 0; outbox lag > 15 min; a stale scheduled job; AI spend at 70/85/95/100 %; Sentry error-rate spike per module; Bedrock throttles; zero exam submissions or lesson completions for 2 h between 08:00 and 22:00; Vercel, Supabase or AWS spend at 80 % of the monthly limit.
- Every critical alert names its runbook ID in its description.

### 13.1 SLOs (ADR-0040 intent)

| Journey | SLO |
|---|---|
| Non-tutor API p95 | ≤ 800 ms |
| Exercise check p95 | ≤ 1.5 s |
| Exam submit p95 | ≤ 2 s |
| Tutor `meta` frame | ≤ 1 s |
| Tutor time to first token p95 | ≤ 6 s |
| AI grading P95 at exam deadlines | < 2 h |
| Availability | 99.5 %/month |

A monthly availability figure (uptime checks × 2xx ratio) is shown in the admin health view.

### 13.2 Admin views and cost controls

- **Health and cost view (FR-ADM-05):** cached health checks, dead-letter depths, breaker states, the live AI spend, and the daily cost snapshot from Vercel, Supabase and AWS.
- **Cost controls:** (1) the real-time AI cap (§5.4); (2) Vercel Spend Management hard limit; (3) Supabase spend cap on; (4) AWS Budgets with an alert at 1.1 × the AI cap.

---

## 14. Delivery and operations

### 14.1 Pipeline

1. **PR (`ci.yml`):** lint, typecheck and unit tests (affected packages); contract compatibility (OpenAPI and event schemas); database job (`supabase db lint`, migrations applied to a fresh local database, pgTAP tests) when the PR changes the database, a package or something its tests read; AI golden set on prompt or model changes; gitleaks, OSV-Scanner, Semgrep. Vercel builds a preview deployment per PR, except on the branches `agent/*` and `loop/*` (ADR-0057). A draft PR runs only the short checks; marking it ready runs everything, and a draft cannot be merged.
2. **Main:** migrations are applied to `qmath-dev` by GitHub Actions, then integration tests run against the dev preview. A push never touches prod. A prod release is a manual run of the same workflow on `main` with a typed confirmation (ADR-0052): after its dev job passes, it applies migrations to `qmath-prod`, builds the commit in the production Vercel projects, promotes the builds and runs a read-only smoke suite.
3. **Migrations run before the app that needs them**, so every migration must be backward compatible with the running app (expand → backfill → contract).

### 14.2 Release safety

- **Rollback:** Vercel instant rollback to the previous production deployment (about 1 min, RB-03). A schema change is rolled back by a forward migration, never by restoring.
- **Destructive migrations** need the `destructive-migration` label and the maintainer's explicit approval of the PR (ADR-0048), or the development loop's conditions in ADR-0056.
- **Deploy freeze:** prod deploys are frozen during exam-deadline clusters and declared incidents.

### 14.3 Operating model

- Team: one maintainer, who is primary on-call (ADR-0048; a backup operator per ADR-0027 returns when a second maintainer joins). Best-effort on-call Mon–Fri 08–18 Europe/Stockholm; out-of-hours alerts only for the availability check and dead-letter growth.
- Severity: SEV1 = platform or a core journey (lessons, exams, sign-in) down, or a suspected personal-data breach; SEV2 = one module degraded; SEV3 = minor.
- Break-glass for RB-01, RB-02, RB-03 and RB-06: the maintainer runs them directly, with a written reason, alarm, audit record and self-review within 2 working days; no 60-min wait (ADR-0048).
- Blameless post-incident review for every SEV1/SEV2 and every break-glass use; actions are GitHub issues labelled `coe`.
- The runbook catalogue is in [`../operations/runbooks/README.md`](../operations/runbooks/README.md).

### 14.4 Maintenance plan

| Activity | Cadence |
|---|---|
| Renovate merge window | Weekly |
| Patch release | Monthly |
| Node and Python runtime upgrade | ≥ 6 months before end of support |
| Model lifecycle review (golden-set gated) | Quarterly |
| Secret rotation (Stripe, consumer secret, cookie-signing key, IdP secrets) | Every 90 days (Stripe restricted key 180 days) |
| Restore drill | Quarterly |
| Rollback rehearsal | Quarterly |
| Admin access review | Quarterly |
| Penetration test, tabletop exercise, readiness review | Yearly |

---

## 15. Cost summary

Full model and sources: [`hosting-alternatives.md`](hosting-alternatives.md) §7.

| Scenario | USD/month |
|---|---|
| 1k students, platform + AI at expected demand | ≈ 198 (platform ≈ 91.5, AI ≈ 106.5) |
| Same, with domain, Apple developer and GitHub | ≈ 216 (≈ SEK 2,270) |
| 1k students, exam month at the AI cap | ≈ 222 |
| 10k students | ≈ 1,340 [≈ 1,250–1,450] |
| Idle month (prod + dev) | ≈ 71 |

These totals include USD 10 for a paid dev project. Dev is on the Free plan since ADR-0053, so subtract USD 10 from each.

At 1k students the dynamic AI cap resolves to its full USD 120.

---

## 16. Open questions and risks

### For the product owner
1. **The budget at scale:** confirm that the SRS "USD 3,000/month" is the growth ceiling; 10k students cost about USD 1,340 (ADR-0024).
2. Confirm the AI quotas, the dynamic cap (≤ USD 120) with its free/paid pools and the per-user spend soft caps.
3. Admin access: do admins have a fixed-egress IP or VPN for the Vercel Firewall allowlist? If not, the allowlist is replaced by mandatory TOTP plus step-up, documented as a risk acceptance.
4. Should admins use a separate Supabase Auth project (+ USD 10/month) instead of roles on the shared instance (gap G2)?
5. Microsoft sign-in covers personal accounts at launch; university accounts need per-tenant SSO (Supabase SAML).
6. Confirm that Qmath exam results have no official or significant effect (no course credit, certificate or admission use). ADR-0047 removed human review of AI grades on that basis, as an accepted GDPR Art. 22 risk; any official use means revisiting it first.
7. Revise the SRS wording "AWS is the primary infrastructure provider" (§1) and the §6 objective to match ADR-0043.

### For the DPO and legal
8. Approve the retention schedule (§11.5), including the erasure ledger of about 100 days.
9. The 7-day erasure grace period, and the statement that backups expire within 35 days.
10. DPAs and subprocessor review for Vercel, Supabase, Resend, Sentry and PostHog (§11.6), including any US support access under SCCs.
11. Vercel's global CDN caches static, non-personal lesson bundles outside the EU; Bedrock EU cross-region routing spans several EU regions. Record both in the DPIA and ROPA.
12. The off-site backup copy is in a different **EU** region (eu-north-1) from the database (eu-central-1, ADR-0050). Record it in the DPIA and ROPA.
13. **The DPIA is a launch gate** (ADR-0037): profiling, device signals, AI tutor and grading, minors (13–17), EU cross-region inference, Anthropic's role. Record the Art. 22 position of ADR-0047 (AI grades final, no human review) and the AI feedback left out of the export.
14. Lawful basis for keeping Q&A for the student profile, for analytics (consent) and for quality review of scrubbed Q&A text.
15. Swedish bookkeeping retention for minimised invoice references (7 years).

### Technical risks to verify before build
16. Supabase region: resolved by ADR-0050; `qmath-dev` is in `eu-central-1`, and `qmath-prod` uses the same region.
17. Supabase custom access-token hook: fail-closed behaviour on error, and latency at sign-in (PLT-05).
18. `pg_cron` sub-minute schedules and `pg_net` calls from Supabase to Vercel: measure dispatch latency and failure handling (PLT-03).
19. Vercel streaming: tutor SSE over 60 s with 15 s pings in `fra1` (PLT-04).
20. Python SymPy cold start on Vercel within the 4 s grading budget; if not, keep a warm path or move symbolic checks fully asynchronous.
21. Bedrock: `eu.` profiles for Haiku 5.5, Sonnet 5.5 and Nova Micro from eu-north-1; TPM/RPM quotas; Vercel OIDC federation to the runtime role (PLT-06).
22. Prompt-cache hit rates under EU cross-region routing (cost assumes 10–20 % for lesson packs at 1k).
23. Exam integrity: the tutor lock depends on `exam.started` delivery (seconds); the client-side hide is the first line.
24. Postgres write load at 10k students (analytics inserts): batch inserts, daily partitions, read replica if needed.
