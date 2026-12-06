# ADR-0043: Managed platform: a modular monolith on Vercel and Supabase in Stockholm, with Claude through Bedrock EU

- **Status:** Accepted (2026-12-06). PO decisions taken on 2026-12-06 are marked *(PO)*. This ADR supersedes the AWS-specific mechanics of most earlier ADRs (listed under Consequences). It changes the SRS wording "AWS is the primary infrastructure provider", which is for the PO to revise.
- **Sources:** [`../hosting-alternatives.md`](../hosting-alternatives.md) (option comparison, SRS coverage, cost model); `cost-estimate.md` v2 (AWS design, tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/cost-estimate.md)); vendor pricing and documentation read on 2026-12-06 (sources in hosting-alternatives §10).

## Context
- **One developer.** Qmath is built by one developer working with AI agents *(PO)*. The team may grow later.
- **Heavy current design.** The AWS design (README v1.1 at tag `aws-design-v1.1`, ADR-0001..ADR-0041) has 5 accounts, 11 separately deployed modules, about 50 Lambdas, 12 DynamoDB tables, about 18 queues, two edge planes with WAF, and a full security-posture stack. Nothing is deployed yet.
- **Cost.** About USD 115/month idle and about USD 282 at 1k students. That leaves an AI cap of only ≈ USD 91, below expected demand (cost-estimate v2 §3.4–§3.6).
- **Unchanged constraints.** C-06 (USD 200–300 at 1k, including AI). C-08, C-09 and PRV-07: data in eu-north-1 and EU-only AI inference, kept strict *(PO)*. NFR-02: a tutor outage never blocks lessons or exams.
- **Claude residency.** Anthropic's first-party API offers `inference_geo` = `global` or `us` only. EU-only Claude inference is available through AWS Bedrock (`eu.` profiles, GA) and Google Vertex AI (EU multi-region, public preview since April 2026). Microsoft Foundry has no EU data zone for Claude.

## Decision
- **Architecture: a modular monolith** *(PO)*.
  - One TypeScript application (Next.js, strict, ESM) in the existing pnpm monorepo.
  - The 11 modules (`profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`, `admin`) become `packages/modules/src/<module>/` (package `@qmath/modules`), so both Next.js apps can import them. Each owns one Postgres schema of the same name.
  - A module writes only its own schema. Other modules use its exported TypeScript interface, or consume its events.
  - The routes and payloads in `contracts/api.md` and `contracts/events.md` remain the module contracts.
- **Hosting.**
  - **Vercel Pro** with functions pinned to `arn1` (Stockholm = AWS eu-north-1).
  - Two Vercel projects: the student app, and the admin app on its own domain behind a Vercel Firewall IP allowlist.
  - Lessons are published as static bundles on the CDN (ADR-0012 intent).
  - The SymPy grader is a Python Vercel function in `arn1`.
- **Data, auth and jobs: Supabase Pro in `eu-north-1`.** Separate dev and prod projects.
  - Postgres with Row-Level Security.
  - Supabase Auth: email with verification, Google, Microsoft (Azure) and Apple; TOTP MFA.
  - Storage for CMS media and GDPR exports.
  - `pg_cron` for exam auto-submit sweeps, reminders and retention purges.
  - `pgmq` queues.
- **Events.**
  - Every module writes a transactional outbox row in the same transaction as its state change.
  - A dispatcher moves outbox rows to one `pgmq` queue per consumer.
  - The rules from events.md §2 still apply: consumers are idempotent on `meta.eventId`, use version guards, and drop events for tombstoned users.
- **AI: Claude only through Bedrock `eu.` inference profiles**, in one AWS account that holds nothing else.
  - It is called from Vercel with short-lived credentials from Vercel's OIDC federation.
  - The quota, per-pool ladder and global-cap logic of ADR-0015, ADR-0030 and ADR-0035 is kept, with counters in the `tutor` schema.
  - Vertex AI EU is the documented fallback once it is GA.
- **Identity.** `qmathUserId` (ULID) is the primary key of `profile.users`, mapped from the Supabase auth user ID only in the profile module (ADR-0026 and ADR-0028 intent). The `qm:uid` claim is added by a Supabase custom access-token hook.
- **Admin.**
  - Admins sign in to the admin app.
  - Admin access needs a row in `admin.admins` and MFA assurance level `aal2`, both enforced in RLS and in server middleware.
  - Every admin action writes to the append-only `admin.audit_log` (INSERT-only grant), which is copied nightly to an off-site bucket.
- **Backups.**
  - Supabase daily backups (7 days) plus a nightly `pg_dump` to S3 eu-north-1 in the Bedrock account.
  - PITR (7 days) is enabled from about 10k students.
  - A restore runbook is drilled quarterly.
- **Delivery.**
  - GitHub Actions runs lint, typecheck, tests, the contract check and SQL migrations (Supabase CLI).
  - Vercel's Git integration deploys previews per PR, then dev and prod from `main`.
  - Prod promotion needs approval through the GitHub `prod` environment.
- **Observability and cost.**
  - Sentry (EU region), Vercel and Supabase dashboards, and uptime checks.
  - Hard spend limits in Vercel Spend Management, Supabase spend cap, and AWS Budgets on Bedrock.

## Alternatives considered
Full comparison: hosting-alternatives §4 and §7.
- **Keep the AWS design.** Rejected for now. It costs ≈ USD 282 at 1k against ≈ 198, has a ≈ 115 idle floor, and needs weeks of organization bootstrap before the first module ships.
- **Simplified AWS (Amplify, Lambda, Aurora Serverless v2, Cognito).** Rejected. It is cheaper idle, but keeps IAM and CDK complexity for one developer.
- **Google Cloud only (Cloud Run, Cloud SQL, Identity Platform, Vertex EU).** Runner-up. It costs ≈ 237 at 1k and depends on a preview EU Claude endpoint. It is reconsidered if Supabase Stockholm becomes unavailable.
- **Azure Sweden Central.** Rejected. It has no EU data zone for Claude, so a second cloud would be needed for AI.
- **Self-hosted on Hetzner with Coolify.** Rejected. It is the cheapest at 10k, but the developer becomes the system administrator, responsible for patching, backups, TLS and DDoS protection.
- **Anthropic's first-party API.** Rejected. There is no EU-only inference option today.

## Consequences
- **Cost.** About USD 198/month at 1k students including AI (≈ 216 with domain, Apple and GitHub), ≈ 71 idle, and ≈ 1,340 at 10k. The ADR-0030 dynamic cap resolves to its full USD 120 at 1k.
- **Speed and simplicity.** Development speed increases: one deploy path, one database and one language. Agents can run the whole app locally with `supabase start`.
- **Gaps accepted** (hosting-alternatives §6):
  - **G1, NFR-01:** modules are no longer independently deployable. Isolation comes from module boundaries, per-consumer queues, maintenance flags and static lessons.
  - **G2, FR-ADM-01:** admins and students share one auth instance, separated by role, `aal2` and a separate app and domain. A separate Supabase project for admins (+ USD 10/month) is the upgrade path.
  - **G3, NFR-06:** Vercel Firewall custom rules and rate limits replace AWS WAF managed rule groups.
- **Superseded.** The AWS-specific mechanics are superseded:
  - in full: ADR-0001, ADR-0003, ADR-0004, ADR-0005, ADR-0006, ADR-0007, ADR-0008, ADR-0009, ADR-0011, ADR-0020, ADR-0021, ADR-0022, ADR-0023, ADR-0031, ADR-0033, ADR-0034, ADR-0038, ADR-0039;
  - the AWS naming parts of ADR-0025, and the AWS cost mechanics of ADR-0030, whose cap formula is kept.
- **Kept in intent, new mechanism:**
  - ADR-0002: EU residency.
  - ADR-0010: outbox.
  - ADR-0012: static lessons.
  - ADR-0017 and ADR-0032: timed exams, async grading, timeouts.
  - ADR-0018: audit.
  - ADR-0019 and ADR-0029: GDPR, the erasure ledger.
  - ADR-0026: internal user ID.
  - ADR-0027, ADR-0037 and ADR-0040: operating model, incidents, readiness.
- **Kept as written:** ADR-0013, ADR-0014, ADR-0015, ADR-0016, ADR-0024, ADR-0028 (re-pointed to `profile.users`), ADR-0035 and ADR-0036.
- **Not decided here:** ADR-0041 (agent factory account) stays Proposed.
- **Follow-up work, if accepted.** Each item is its own task:
  - retire `infra/` and `packages/cdk-constructs`;
  - fold `shared-lambda`, `authz` and `edge-guard` into Next.js middleware;
  - rewrite CLAUDE.md §2 and README;
  - re-plan `backlog/`;
  - revise the SRS AWS wording;
  - close or repurpose the unused AWS accounts (the ADR-0042 organization baseline was proposed in PR #24 and withdrawn), keeping one for Bedrock.
- **Supabase Stockholm risk.** If Supabase cannot provision in Stockholm, the fallback `eu-central-1` (Frankfurt) keeps EU residency but breaks C-09's Stockholm wording, and needs PO approval.
- **Lock-in stays low.** Data is plain Postgres and the app is standard Next.js. Leaving Supabase Auth is the largest migration item.
