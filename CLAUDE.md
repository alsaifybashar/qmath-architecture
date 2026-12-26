# Qmath engineering conventions

These rules bind agents and humans. Each rule is concrete and checkable. Where CI enforces a rule, the check is named. Sources and their order are in section 1.

## 1. Sources of truth

1. ADRs in `docs/architecture/adr/`. When two documents disagree, the ADR with the higher number wins.
2. `docs/architecture/contracts/api.md` and `contracts/events.md`. Route names, event names and fields are a contract: copy them exactly.
3. `docs/architecture/README.md`.
4. `docs/architecture/hosting-alternatives.md` is the analysis behind ADR-0043: background only. Never cite it as the source of a rule. The AWS design that ADR-0043 replaced is at git tag `aws-design-v1.1`; never build from it.
5. Accepted ADRs are not edited. To change a decision, add a new ADR that supersedes the old one (`adr/README.md`).

## 2. Architecture

Qmath is a modular monolith: Next.js on Vercel, Postgres, Auth, Storage, `pg_cron` and `pgmq` on Supabase, and Claude through AWS Bedrock EU (ADR-0043, README §2–§4).

### 2.1 EU only, managed platforms only
- Supabase projects are in `eu-central-1`. Vercel functions are pinned to `fra1` (Frankfurt) in each app's `vercel.json`. Only static, non-personal assets may be served from Vercel's global CDN (README §2, ADR-0043, ADR-0050).
- Bedrock is called only through `eu.` inference profiles, never `global.`, `us.` or `apac.` (ADR-0002, ADR-0014). The Bedrock account's role policy and `ops/aws/scp-bedrock-eu-only.json` enforce this; Semgrep rejects a non-`eu.` profile ID in code.
- Only the tutor module calls Bedrock (ADR-0015).
- No self-managed servers, containers or VMs. A new service needs a new ADR (ADR-0043).
- The only AWS account holds Bedrock access, the off-site backup bucket and the audit copy. Vercel and GitHub reach it through OIDC roles; no long-lived AWS keys exist (README §10, `docs/operations/bedrock-account-setup.md`).

### 2.2 Module ownership
- The 11 modules are `profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing` and `admin` (README §5).
- A module's code lives in `packages/modules/src/<module>/` and its tables in the Postgres schema of the same name (README §3.2, §4.3). Apps contain only routing, rendering and request middleware.
- A module never reads or writes another module's schema. Each module connects with its own Postgres role, so cross-schema access fails in the database (README §4.3).
- Data moves between modules only through events (`<module>.outbox` → `pgmq` queue `<consumer>_events`) or the module's exported TypeScript interface (README §2, §4.4).
- Two planes: `apps/web` (students) and `apps/admin` (admins) are separate Vercel projects on separate domains. Admin routes need a row in `admin.admins`, MFA level `aal2` and an allowlisted IP. No student session can reach an admin route (README §5.11, §10).

### 2.3 Naming
- Postgres schemas are the module names. Queues are `<module>_events` and `<module>_events_dlq`. Migrations are `supabase/migrations/<timestamp>_<module>_<change>.sql` (README §4.3, §4.4).
- Event sources are `qmath.<module>` (ADR-0025, events.md §1).
- Public paths follow `/api/{module}/v1/...` for students and `/api/admin/v1/...` for admins. Internal consumer routes are `/api/internal/consumers/{module}` (ADR-0025, README §4.2, §4.4).
- A breaking API change gets a new path version (`/v2`), served in parallel for at least one release (api.md §2.6). Until the first public release, a route, property or enum value already marked deprecated on `main` may instead be removed without a `/v2`; `compat` enforces this and the rule is removed before launch (ADR-0047).
- Configuration comes from environment variables per Vercel environment and from `admin.flags`; there is no other configuration store (README §4.5).

### 2.4 Data and migrations
- Postgres (Supabase) is the only database (README §2).
- Every table has Row-Level Security enabled. User-scoped policies match `user_id = (auth.jwt() ->> 'qm:uid')` (README §4.3). The Supabase `service_role` key is never used in a request path.
- IDs are ULIDs. Every user-scoped row carries `user_id` (the `qmathUserId`) and `tenant_id` (README §4.3).
- Migrations are plain SQL, never edited after they reach `main`, and follow expand → backfill → contract so the running app keeps working (README §14.1). Each one has pgTAP tests in `supabase/tests/`.
- A migration with `DROP`, `TRUNCATE` or a column type change needs the label `destructive-migration` and the maintainer's explicit approval of the PR (README §4.3, §14.2, ADR-0048). The development loop may add the label itself under the conditions of ADR-0056.

### 2.5 Code and runtime
- Code is TypeScript in strict mode, using ESM. Python appears only in the SymPy grader (`services/grader`, a Vercel Python function) (README §2, §4.1).
- Route handlers are thin and use `@qmath/server` for problem+json errors, correlation IDs, pagination, idempotency, body limits and maintenance mode. Handlers never compress: Vercel does (README §4.2).
- Timeouts follow ADR-0032 in intent: route budget > Σ(downstream timeout × attempts) + 1 s. Student routes finish within 10 s and admin routes within 25 s; longer work returns `202 {jobId}` (README §4.2).
- Logs are JSON and never contain tokens or personal data. Errors go to Sentry (EU region) with the module tag (README §13).
- Metric cardinality is fixed: never use user IDs or release strings as dimensions (ADR-0022 intent, README §13).

### 2.6 Identity
- A student's `userId` comes from the JWT claim `qm:uid` (ULID, `qmathUserId`). It never comes from the Supabase auth user ID, the path or the body (api.md §2.1, ADR-0026, ADR-0028).
- Only the profile module maps the Supabase auth user ID to `qmathUserId` (`profile.identity_map`), through the custom access-token hook. A token without `qm:uid` is rejected (README §5.1, §10).
- `qm:tier` is never trusted for access. Entitlements are checked on the server against the module's own copy (api.md §2.1).

### 2.7 Events and privacy
- Events carry IDs, never personal data: no names, emails or free text from users (README §2).
- Analytics events carry only pseudonymous IDs. Every other event carries only the fields its consumers need (README §11.3).
- Every event is written as a row in the producer's `<module>.outbox`; critical events in the same transaction as the state change (ADR-0010, README §4.4): `subscription.changed`, `exam.graded`, `content.published`, `user.deletion.requested`, `user.deleted` and `gdpr.erasure.completed`.
- Delivery is at-least-once and unordered (events.md §2). Consumers must:
  - be idempotent on `meta.eventId` (`<module>.processed_events`);
  - apply version or time guards to state;
  - drop events for tombstoned users (`<module>.tombstones`);
  - skip external side effects (email, push, Stripe calls) when the event has `replay-name`.
- A message read more than 5 times moves to `<module>_events_dlq` (README §4.4).
- Every privacy-relevant store has a defined retention period and an erasure handler (README §11.4, §11.5).

### 2.8 API
- Errors are RFC 9457 `application/problem+json`. Use a `code` from the table in api.md §2.3 and include `correlationId`.
- Every response carries `x-correlation-id`. It propagates to events as `meta.correlationId` (api.md §2.2).
- Timestamps are RFC 3339 UTC. IDs are ULIDs. Bilingual fields are `{ "en": "...", "sv": "..." }` (api.md §2.2).
- Body limits: 16 KB for most routes, 64 KB for analytics, 256 KB for the Stripe webhook and 2 MB for admin CMS saves (api.md §2.2).
- Lists use cursor pagination: `?cursor=<opaque>&limit=<1..50>`, default 20. The response is `{ "items": [], "nextCursor": ... }` (api.md §2.4).
- Mutating routes listed in api.md §2.5 require `Idempotency-Key`. A key is stored for 24 h, or 30 d for Stripe. The same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- Every module exposes `GET /api/{module}/v1/health`. It returns `{"status","module","version"}`, checks only Postgres and configuration, and never calls Bedrock or Stripe (api.md §2.7).
- A module in maintenance returns `503 MAINTENANCE` on all routes except health and admin routes (api.md §2.6, README §4.5).

### 2.9 Cost
- AI spend has a hard, real-time cap enforced in the tutor module before each Bedrock call (README §5.4, ADR-0015, ADR-0035). Vercel Spend Management, the Supabase spend cap and AWS Budgets are only a lagging backstop (README §13.2).

### 2.10 Failure isolation
- Each consumer has its own queue and dead-letter queue, and each module has its own maintenance flag (README §2, §12.4).
- Each module has circuit breakers on every external call (Bedrock, Stripe, email) (README §12.4).
- Lessons are static files. They must render with every backend down, so a lesson page never calls a module API to render (README §2).
- Exams and content never call the tutor or Bedrock synchronously. A tutor or Bedrock outage must not block lessons or exams (README §2).

### 2.11 Technology choices
- Postgres (Supabase) is the only database. Next.js on Vercel is the only web runtime (ADR-0043).
- Code is TypeScript. Python appears only in the SymPy grader (README §2).
- Schema changes are SQL migrations applied with the Supabase CLI. Platform settings that cannot be code (Vercel and Supabase dashboards) are recorded in `docs/operations/`. AWS policies are JSON in `ops/aws/`, applied by the setup procedure (README §14).
- GitHub Actions is the only CI/CD system. Workflows live in `.github/workflows/` (README §14.1).
- Runbooks are markdown in `docs/operations/runbooks/`. Steps that can be automated run as GitHub Actions jobs (README §14.3).

## 3. Delivery

- PR CI (`ci.yml`) must pass before merge: lint, typecheck and unit tests (affected packages); contract compatibility; the database job (`supabase db lint`, migrations on a fresh database, pgTAP tests) when the PR changes the database, a package or something its tests read; the AI golden set on prompt or model changes; gitleaks, OSV-Scanner and Semgrep (README §14.1).
- Vercel builds a preview deployment for every PR, except on the development loop's branches `agent/*` and `loop/*` (ADR-0057, README §14.1).
- The development loop (skill `factory-drive`) merges its own PRs when every check and both agent reviews pass (ADR-0056). It never merges other PRs, never releases to prod and never changes `.claude/`, `factory/`, `.github/`, `CLAUDE.md` or branch protection. Any other agent leaves the merge to the maintainer.
- Main applies migrations to the dev project, then runs integration tests. Prod is released only by a manual run of `deploy.yml` on `main` with a typed confirmation, started by the maintainer or at their request; a push never touches prod (ADR-0052). The release applies migrations first, then builds and promotes the commit in the production Vercel projects and runs a read-only smoke suite (README §14.1).
- Rollback is RB-03, a Vercel instant rollback that takes about one minute. Schema changes roll forward, never back by restore (README §14.2).
- Prod deploys are frozen during exam deadline clusters and declared incidents (README §14.2).

## 4. Secrets and data

- Never commit secrets or real personal data. Tests use synthetic data.
- Secrets are Vercel environment variables or GitHub secrets. The AWS account ID appears only in `ops/aws/`; everything else reads it from environment variables (README §4.5).

## 5. Operations

- Runbooks are markdown under `docs/operations/runbooks/`, listed in its `README.md` catalogue (RB-xx, PB-xx) (README §14.3).
- Every runbook states its trigger, diagnosis, actions, rollback and escalation path, and is linked from the alert that fires it (ADR-0040).
- Every critical alert links to an `RB-` or `PB-` ID.
- Break-glass runbooks are RB-01, RB-02, RB-03 and RB-06 (README §14.3).

## 6. Working in this repo

- Stay inside the paths your task owns. Do not change `backlog/`, `factory/`, `docs/architecture/adr/` or `SRS.md` unless the task says so.
- Write tests alongside code. Core logic needs unit tests, including failure paths.
- Default to no comments. Write one only when the reason is not obvious.
- Local Node version comes from `.nvmrc`. Use `pnpm` (version pinned by `packageManager`).
- Contributor workflow and commit format are in `CONTRIBUTING.md`.
