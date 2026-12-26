# Contributing to Qmath

Read `CLAUDE.md` first. It holds the binding architecture and engineering rules.

## Set up

1. Install the Node version in `.nvmrc`.
2. Install pnpm. The version is pinned by `packageManager` in `package.json`.
3. Run `pnpm install`.
4. For database work, install Docker and run `pnpm run db:start` to start the local Supabase stack.
5. To run the apps locally with synthetic data, run `pnpm dev:setup`, then `pnpm dev` ([docs/operations/local-dev.md](docs/operations/local-dev.md)).
6. With Claude Code, the project settings in `.claude/` apply. A hook blocks edits to `SRS.md`, to Accepted ADRs and to migrations already on `main`. The skills `qmath-task`, `qmath-migration` and `qmath-route` and the `conformance-reviewer` subagent apply the rules in `CLAUDE.md`. Factory agents may not change `.claude/`.

## Check your change

| Command | What it runs |
|---|---|
| `pnpm lint` | ESLint across all packages |
| `pnpm typecheck` | TypeScript in strict mode |
| `pnpm test` | Unit tests |
| `pnpm build` | Build via Turborepo |
| `pnpm affected` | Build, lint, typecheck and test only the packages your change affects |

Run `pnpm affected` before you open a PR. CI runs the same checks, and CI also runs the gates in `CLAUDE.md` §3.

## Branches and commits

- Name branches after the task, for example `agent/MONO-02` for factory work.
- Commit messages start with the task ID and a colon, for example `MONO-02: add root CLAUDE.md`.
- Never force-push to `main`.

## Pull requests

- Keep a PR to one concern. Split work that touches several independent parts.
- Put the task ID and the ADRs or contract sections the change implements in the PR description.
- A PR that changes a contract (`docs/architecture/contracts/`) must pass the contract compatibility check.
- A PR with a destructive migration (`DROP`, `TRUNCATE`, a column type change) or that deletes a Storage bucket needs the label `destructive-migration` and the maintainer's explicit approval of the PR (`CLAUDE.md` §2.4, ADR-0048). The development loop follows ADR-0056 instead.
- Never edit a migration that is already on `main`. Add a new one.
- Merging never deploys to prod. The maintainer releases with a manual, confirmed run of the `deploy` workflow (ADR-0052).

## Architecture decisions

- Do not edit an accepted ADR. To change a decision, add a new ADR that supersedes the old one (`docs/architecture/adr/README.md`).
- `docs/architecture/hosting-alternatives.md` is background for ADR-0043. Do not cite it as the source of a rule.

## Runbooks and alarms

- Runbooks are markdown under `docs/operations/runbooks/`, listed in the catalogue in its `README.md` (RB-xx, PB-xx). Steps that can be automated run as GitHub Actions jobs.
- Each runbook has a trigger, a diagnosis, actions, a rollback and an escalation path.
- Every critical alert links to the runbook or playbook it needs.
- If your change adds an alert, link it to an existing runbook or playbook, or add the runbook in the same PR.

## Secrets and personal data

- Never commit secrets, credentials or real personal data.
- Tests use synthetic data only.
- Secrets go in Vercel environment variables or GitHub secrets, never in the repo.
- The AWS account ID (Bedrock account) goes only in `ops/aws/`.
