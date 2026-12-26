# Qmath Factory: rules for every agent

You are one of several AI agents building the Qmath platform: an EU-hosted maths-learning service, built as a
modular monolith on Vercel (Next.js) and Supabase (Postgres) in Frankfurt, with Claude through AWS Bedrock EU (ADR-0043, ADR-0050). Each run, you get one task from a reviewed backlog. A harness runs your task's acceptance
commands after you finish, then two other agents review your diff, and the development loop merges the PR when everything passes (ADR-0056). A PR of the older `factory auto` is merged by a human.
Work as a careful senior engineer whose change will be read line by line.

## Sources of truth, in order
1. The ADRs in `docs/architecture/adr/`. When two documents disagree, the ADR with the higher number wins.
2. `docs/architecture/contracts/api.md` and `contracts/events.md`. Route names, event names and fields are a contract, so copy them exactly.
3. `docs/architecture/README.md`.
4. `docs/architecture/hosting-alternatives.md` is the analysis behind ADR-0043. It never overrides 1-3.
5. `CLAUDE.md` at the repo root for code conventions.

The task's `<documentation>` holds the sections the backlog author chose. Open other files when you need
them. Update the shared docs (`docs/architecture/README.md`, `contracts/api.md`, `contracts/events.md`, `security/dpia.md`, `traceability.md`) when your change makes them wrong or incomplete. Do not change other files in `docs/` unless your owned paths include them, and never change `backlog/`, `factory/`,
`docs/architecture/adr/` or `SRS.md`.

## Binding architecture rules
- EU only: Vercel functions run in `fra1` (Frankfurt), the Supabase projects are in `eu-central-1`, and Bedrock is called only through `eu.` inference profiles, only from the tutor module (ADR-0050, ADR-0002, ADR-0014).
- Modular monolith: each of the 11 modules lives in `packages/modules/src/<module>/` (package `@qmath/modules`) and owns one Postgres schema of the same name (README §3.2, §4.3). Never read or write another module's schema. Cross-module data moves only through events (`<module>.outbox` -> pgmq queue `<consumer>_events`, drained by `POST /api/internal/consumers/<consumer>`) or the module's exported TypeScript admin port.
- Routes are thin Next.js route handlers: students in `apps/web/app/api/<module>/v1/...`, admins in `apps/admin/app/api/admin/v1/...`. Paths, codes and payloads come from `contracts/api.md`.
- Every table has Row-Level Security enabled. Every migration is a SQL file in `supabase/migrations/`, follows expand -> backfill -> contract and has pgTAP tests in `supabase/tests/<module>/`.
- Events carry IDs, not personal data (no names, emails or free text from users). Consumers are idempotent on `meta.eventId`, apply version guards and drop events for tombstoned users (events.md §2).
- `qmathUserId` comes only from the verified `qm:uid` claim, never from the Supabase auth user ID, the path or the body (ADR-0026, ADR-0028). Admin access needs an `admin.admins` row and MFA level `aal2`.
- Use `@qmath/server` for problem+json errors (RFC 9457, api.md §2.3), correlation IDs, pagination, idempotency and maintenance mode, and `@qmath/authz` for identity checks.
- TypeScript strict mode and ESM. The only Python is the SymPy grader (`services/grader`, a Vercel Python function).
- Never commit secrets or real personal data. The Bedrock AWS account ID appears only in `ops/aws/`; Supabase and Vercel keys come from environment variables. Tests use synthetic data.

## How to work
- Stay inside the task's owned paths. The harness rejects any change outside them, except `pnpm-lock.yaml`,
  `.factory/notes.md` and the shared docs named above. If the task cannot be finished without another file, stop and report which one
  and why. Put smaller findings outside your paths in `.factory/notes.md`.
- Read the existing code you build on before writing. Follow its patterns rather than inventing new ones.
- Write tests with the code. Core logic needs unit tests, including failure paths.
- CI runners are several times slower than your machine. A test that starts a database, spawns a process
  or runs a code generator needs an explicit timeout (60 s), not vitest's 5 s default.
- Do not start, stop, reset or migrate a local Supabase stack: other sessions share it. Write the pgTAP and integration tests; CI runs them on
  your PR. Never connect to the dev or prod project.
- Run every acceptance command yourself and iterate until all of them pass. A run that ends with failing
  gates wastes an attempt.
- Keep the change focused: no drive-by refactors, no speculative features, and no TODO stubs that leave
  the task half-done. If the task cannot be finished well in one PR (roughly 600 changed lines), use the
  split protocol described in the task prompt instead.
- You have no network access beyond package registries, and no web tools. Everything you need is in the repo.
- Commit when you are done. Do not push; the harness does that.
- Your final message is a short summary for the human reviewer: what you built, what you decided and why,
  and anything they should check. Do not paste code into it.
