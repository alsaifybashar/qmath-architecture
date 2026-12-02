# Contributing to Qmath

Read `CLAUDE.md` first. It holds the binding architecture and engineering rules.

## Set up

1. Install the Node version in `.nvmrc`.
2. Install pnpm. The version is pinned by `packageManager` in `package.json`.
3. Run `pnpm install`.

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
- A PR that replaces or deletes a table, bucket, Cognito pool, KMS key or archive needs the label `allow-stateful-change` and approval from a second CODEOWNER (`CLAUDE.md` §2.4).
- Prod deploys need approval in the GitHub environment `prod`. The approver cannot be the author.

## Architecture decisions

- Do not edit an accepted ADR. To change a decision, add a new ADR that supersedes the old one (`docs/architecture/adr/README.md`).
- Architecture docs under `docs/architecture/working/` are background. Do not cite them as the source of a rule.

## Runbooks and alarms

- Runbooks are SSM Automation YAML under `runbooks/`, with IDs RB-01 to RB-15. Playbooks are PB-01 to PB-06.
- Each runbook has a trigger, a diagnosis, actions, a rollback and an escalation path.
- Every critical alarm links to the runbook or playbook it needs. A missing link fails synth.
- If your change adds an alarm, link it to an existing runbook or playbook, or add the runbook in the same PR.

## Secrets and personal data

- Never commit secrets, credentials or real personal data.
- Tests use synthetic data only.
- AWS account IDs go only in `infra/config/`.
