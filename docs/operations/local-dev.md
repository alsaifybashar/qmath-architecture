# Local development

Run the whole product on your machine against a local Supabase stack, with synthetic data only. This is the "test locally" step of the release flow at the end of this page.

## Prerequisites

- Docker, running. On Windows use WSL2 with Docker Desktop's WSL integration or Docker Engine inside WSL.
- Node from `.nvmrc` and pnpm at the version in `package.json` (`packageManager`). Run `pnpm install` once.
- `uv` for the SymPy grader ([services/grader/README.md](../../services/grader/README.md)). Without it, everything else runs, and exam answers that need SymPy stay deferred.
- `openssl`, `perl` and `curl` (present on Linux, WSL and macOS).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev:setup` | Starts a separate local stack (project `qmath_localdev`), applies every migration, creates the module login roles, writes the Vault secrets and `apps/web/.env.local` and `apps/admin/.env.local`, and seeds the synthetic users and content. Prints the logins. Safe to run again: it rotates the local passwords and secrets. After `scripts/dev/seed.sql` changes, run `pnpm dev:reset`: the seed keeps rows that already exist. |
| `pnpm dev` | Builds the packages, then runs web on <http://127.0.0.1:3000>, admin on <http://127.0.0.1:3001> and the grader on `127.0.0.1:8000`. Ctrl-C stops all three. Ports 3000, 3001 and 8000 must be free. Use `127.0.0.1` rather than `localhost`, to match the Auth site URL and the admin origin check. |
| `pnpm dev start` | The same on production builds, with the Content-Security-Policy that production enforces. The browser suites need it: `pnpm --filter @qmath/e2e run test -- journeys gdpr launch admin` fails when a page breaks the policy. Admin asset uploads are signed for a host that does not exist (`storage.qmath.test`), so use `pnpm dev` for other work. |
| `pnpm dev:reset` | Resets the local database to the migrations, then runs `dev:setup` again. |
| `pnpm dev:stop` | Stops the local stack and keeps its data. To delete the data too: `pnpm exec supabase --workdir .local-dev stop --no-backup`. |

The stack uses ports 55320–55324 (API `55321`, Postgres `55322`, Studio `55323`, Mailpit `55324`). It is separate from the `qmath` stack that `pnpm db:start` and the pgTAP tests use on 5432x, so the two can run side by side. These commands never touch the `qmath` stack.

Generated files are git-ignored: `.local-dev/` (the stack's config, the grader's virtualenv and `logins.txt`) and both `.env.local` files. `.env.local` is written from the app's `.env.local.example`, which lists every variable the app reads locally; the hosted values are in [platform-setup.md](platform-setup.md) §2.6.

## Logins

`dev:setup` prints the logins and saves them in `.local-dev/logins.txt`. The passwords are generated on each run.

- Student: `student@qmath.test` on the web app.
- Admin: `admin@qmath.test` on the admin app, with the roles `admin-super`, `cms-editor` and `cms-reviewer`. Admin routes need `aal2`, so the first sign-in sends you to the TOTP page. It shows a QR code and the key once: add it to any authenticator app, or compute the code from the key with `oathtool --totp -b <key>`, then enter the code. Later sign-ins ask only for the code. `dev:reset` removes the factor.

Local mail (sign-up confirmations, password resets) goes to Mailpit at <http://127.0.0.1:55324>. Studio is at <http://127.0.0.1:55323>.

## Seeded data

All synthetic: two users, one admin row, and the course `local-demo-calculus` with two lessons (`Limits`, `Derivatives`) and two exercises on the first lesson, in English and Swedish. The seed (`scripts/dev/seed.sql`) inserts approved versions and queues them on `content_publish`, as the CMS does, so the running web app publishes them through the real publisher. The bundles appear in the `content-published` bucket within about 30 seconds of `pnpm dev` starting.

Exam questions are not seeded. Content has no way yet to make an exam template readable (`template()` in `packages/modules/src/content/exam-source` always returns nothing), so no exam can start from seeded content. Once the exam question authoring and solutions work (PRs #216–#220) and a template contract are merged, add questions to the seed through the same queue.

## What works locally

- Every module's health route (`GET /api/<module>/v1/health`) answers 200, except billing (below).
- Sign-in, the access-token hook (`qm:uid`), RLS through the module login roles, and the admin console at `aal2`.
- Events and jobs: `pg_cron` and `pg_net` in Docker call the web app at `http://host.docker.internal:3000` (the Vault secret `qmath_app_base_url`), signed with the local `CONSUMER_SECRET`. While Next.js compiles a route for the first time, a call can time out after 5 s; the next tick retries it.
- Content publishing to local Storage through its S3 protocol, and the content API.
- Lesson pages, served from local Storage by `/content/v1/[...path]`. Premium lessons are read from the private `content-premium` bucket with the local `CONTENT_PREMIUM_READ_TOKEN`, which `dev:setup` mints with `supabase gen bearer-jwt` (valid for a year; run `dev:setup` again to renew it).
- Symbolic grading through the local grader.

## What doesn't

- **AI tutor and AI grading:** need Bedrock, which needs AWS credentials (`AWS_ROLE_ARN`, `AWS_REGION`). Not set locally.
- **Email:** needs `RESEND_API_KEY` and `NOTIFICATIONS_EMAIL_FROM`. Without them, notification email jobs fail and dead-letter; nothing is sent.
- **Billing:** health answers `503` until you set Stripe **test-mode** keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) in `apps/web/.env.local`. Never use live keys locally.
- **Admin cron jobs** (audit export, cost snapshot) need AWS and Vercel tokens. Sentry is off without `SENTRY_DSN`.

## Release flow

1. **Build and test locally:** `pnpm dev:setup`, `pnpm dev`, and `pnpm affected` before you push.
2. **Pull request:** CI (`ci.yml`) runs lint, typecheck, unit tests, the database job and the security scans, and Vercel builds web and admin previews on `qmath-dev` ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
3. **Merge to `main`:** `deploy.yml` applies the migrations to `qmath-dev`, deploys, and runs the smoke checks.
4. **Prod:** a reviewer other than the author approves the `prod` GitHub environment; the workflow migrates prod, promotes the tested deployment and runs the read-only smoke suite (CLAUDE.md §3). Rollback is RB-03.
