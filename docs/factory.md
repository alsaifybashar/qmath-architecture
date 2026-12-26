# Qmath Factory: operating guide

The factory turns the backlog (`backlog/epics/*.yaml`) into pull requests. Each task is done by a coding agent, then checked by the task's acceptance gates and an automated review. A human merges every PR; the factory never merges. The exception is the development loop (skill `factory-drive`), which merges its own PRs under [ADR-0056](architecture/adr/ADR-0056-development-loop-merges.md). Design: [plan 04](plans/04-qmath-factory-backlog-and-harness.md) and [ADR-0041](architecture/adr/ADR-0041-factory-account-agent-harness.md).

The factory runs **locally**. `auto` does the loop's work: it records merges, seeds tasks, repairs lockfile conflicts and starts the next task.

## Setup

- Node from `.nvmrc`, `pnpm` (version pinned by `packageManager`), and `gh` logged in with push access to the repo.
- `factory/.env` (gitignored, mode 600) holds `ANTHROPIC_API_KEY`. Set `FACTORY_PROVIDER=bedrock` to use Bedrock `eu.` profiles with your AWS credentials instead.
- State is in `.factory-state/state.json` at the repo root. Work clones are in `.factory-state/work/<task>`. **Only one session may run the factory at a time**: the store lock stops two loops, but not someone editing `.factory-state` by hand.

All commands run from `factory/`: `pnpm factory <command>`.

## Daily use

| Goal | Command |
|---|---|
| See the board and the month's spend | `status` (add `--all` to include DONE and BLOCKED) |
| Run the autopilot until it runs out of work | `auto --max 10` |
| One pass, without waiting for merges | `auto --once` |
| Also seed new waves | `auto --wave 0,1,2` |
| Record merges and closes from GitHub | `sync` |
| Run one specific task | `run-local --task ID --pr` |

`auto` repeats these steps:

1. **sync**: a merged agent PR marks its task DONE, which unblocks the tasks that depend on it. A PR closed without merging returns its task to READY, with the human review comments as feedback for the next attempt.
2. **seed**: re-reads the backlog. Spec changes apply to tasks already in the store; `--wave` adds new waves. Seeding never resets a task's state.
3. **conflicts**: an open agent PR that conflicts with `main` only in `pnpm-lock.yaml` gets `main` merged in. pnpm regenerates the lockfile; it is never resolved as text. The merge is pushed only if the lockfile adds no version that neither side had locked, and `pnpm install --frozen-lockfile` and `turbo run lint typecheck test` pass. Any other conflict is reported for a human.
4. **run**: starts the next READY task. It runs the agent, the gates and the review, then opens a PR. On failure the task retries with feedback, up to `max_attempts`.
5. **wait**: when nothing can run but PRs are open, it checks again every `--poll` minutes (default 10).

It stops in any of these cases:

- the factory is paused, by an operator or by the budget;
- it has made `--max` attempts;
- nothing is READY, IN_PROGRESS or IN_REVIEW;
- there has been no progress for `--idle-hours` (default 24);
- it hits an environment error (credentials, model access or quota).

## Reviewing a PR

- CI (`ci.yml`, required check `ci-gate`) must be green. To re-test against current `main`, use "Update branch"; re-running an old run tests a stale merge.
- **Merge** to accept. The next `sync` marks the task DONE.
- **Close without merging**, with review comments, to send the task back. The agent gets your comments on its next attempt.
- Run the PR's acceptance commands again on a fresh clone if in doubt. Local gates have passed while CI failed before.

## When something goes wrong

| Situation | What to do |
|---|---|
| Task FAILED after its attempts | Read `lastFeedback` in `status`. Fix the task spec or a dependency, then `requeue ID --feedback "..."` |
| Spec is wrong (missing path, impossible gate) | Fix `backlog/epics/<EPIC>.yaml` in a PR. After merge, `auto` re-seeds it |
| Merged PR but task not DONE | `sync`; if the task was not IN_REVIEW, `merged ID` |
| Stop everything | `pause --reason "..."`; later `resume` |
| Budget | Monthly cap USD 100, enforced by the harness, which pauses itself at the cap. Per-attempt cap: `--max-cost` (default 12) |
| Worker crashed | Its lease expires and the task returns to READY on the next pass |

## Adding work

Add a task to the epic's YAML (`backlog/schema.json` describes the fields), then run `validate` and `graph`. A task's `owns_paths` must not overlap with that of any other task that can run at the same time. Its `acceptance` commands must test something: a gate whose package filter matches nothing fails.
