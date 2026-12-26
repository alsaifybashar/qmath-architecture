---
name: qmath-task
description: Build one Qmath backlog task (for example PLT-01 or PRF-02) in this session the way the factory would - read the task spec, stay inside its owned paths, pass its acceptance gates, and open one PR. Use when the user asks to implement, build or pick up a backlog task by ID.
---

# Build one backlog task in-session

In-session work must meet the same bar as a factory attempt (`factory/src/worker/attempt.ts`), so the factory can pick up where you stop.

## 1. Load the task
- Print the resolved spec. Module tasks such as `PRF-02` are generated from `backlog/modules.yaml`, so look them up through the loader, not by grepping YAML:
  `cd factory && npx tsx -e 'import {loadBacklog} from "./src/backlog/load.ts"; const b=loadBacklog("../backlog"); console.log(JSON.stringify(b.tasks.find(t=>t.id===process.argv[1]),null,2))' <ID>`
- Check that every ID in `depends_on` is done, meaning merged on `main`. If one is not, stop and say which.
- Read every document in `inputs` (`path#section` means that numbered section), plus the role prompt `factory/agents/<role>.md` and `factory/agents/_common.md`. These are binding.

## 2. Branch
- `git checkout main && git pull && git checkout -b agent/<ID>`.

## 3. Build
- Change only files matched by `owns_paths`, plus lockfiles and the always-allowed files in `factory/src/worker/gates.ts`. If the task needs a file outside them, stop and tell the user instead of widening the scope.
- Follow `CLAUDE.md`. Write tests next to the code, including failure paths. Use the `qmath-migration` and `qmath-route` skills for SQL and route handlers.
- If the diff will go over about 600 changed lines, propose a split into subtasks `<ID>a`, `<ID>b` and so on, and ask before continuing.

## 4. Gates (all must pass before the PR)
- `pnpm install --frozen-lockfile`. If you added a dependency, run `pnpm install` first and commit the lockfile.
- Every command in `acceptance`, run from the repo root.
- `pnpm affected`.
- `gitleaks detect --no-banner --redact`, if it is installed; otherwise say that it was skipped.
- Ask the `conformance-reviewer` subagent to review `git diff main...HEAD`, and fix what it confirms.

## 5. Commit and PR
- Commit messages start with `<ID>: `. The PR title is `<ID>: <title>`, and the body lists the SRS IDs, the ADRs, the `done_when` text, and the gates that ran and their results.
- Never merge. The user merges a task built this way; only the development loop (`factory-drive`) merges its own PRs (ADR-0056).
