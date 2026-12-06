# Plans and progress

The plans that shaped this repository, in the order they were written.

Plans 01, 02, 03 and 05 (the AWS architecture design, its diagrams and the Well-Architected review v2) were deleted when the platform moved to Vercel + Supabase; they are at git tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/tree/aws-design-v1.1/docs/plans).

| # | Plan | Status |
|---|---|---|
| 01–03, 05 | AWS architecture design, diagrams, Well-Architected review v2 | Done; superseded by [ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md). At tag `aws-design-v1.1` |
| 04 | [Qmath Factory: agent backlog + harness](04-qmath-factory-backlog-and-harness.md) | Backlog and local harness in use. The AWS-native harness part is no longer the target (see the note in the plan) |
| 06 | Vercel + Supabase alignment: docs, rules, backlog and code cleanup for [ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md) | In progress on `platform/vercel-supabase` |

## Progress on plan 04 (as of 2026-12-02)

**Done**
- Backlog format: `backlog/schema.json` and `backlog/modules.yaml`.
- Epics as YAML; with module expansion the backlog has 144 tasks (wave 0: 12, wave 1: 39, wave 2: 71, wave 3: 18,
  wave 4: 4). `factory validate` passes with every SRS ID covered. The graph is in `backlog/graph.mmd`.
- Harness source in `factory/src/` installs, type-checks and has 55 unit tests (scheduler, transitions, loop core,
  file store, backlog load/validate, doc extraction, scope check, agent environment, model IDs).
- CLI `factory/src/cli`: validate, graph, seed, status, requeue, merged/closed, pause/resume, run-local.
- Agent prompts in `factory/agents/` (`_common.md` plus one per role).
- Open item resolved: EU inference profiles `eu.anthropic.claude-{opus,sonnet,haiku}-5-5` exist in eu-north-1.
  The coding agent uses them; the Mantle client (reviewer, triage) uses the regional `anthropic.*` IDs.

**Fixed while making it build**
- State machine: events were not bound to their source status, so `requeue` or a late `unblock` could reset a
  running task. Each event now lists the statuses it applies to.
- The coding agent had no AWS credentials in CodeBuild (all were stripped and none passed in). The worker now
  assumes `FACTORY_AGENT_ROLE_ARN` and passes those credentials; run-local keeps the developer's credentials.
- zod 3 -> 4 (required by the Anthropic SDK helpers and the Agent SDK), ajv import, missing `@aws-sdk/client-sts`.
- Backlog: NFR-04 was uncovered (now on MONO-03's cfn-guard rules); QA-04 used the read-only reviewer role and
  would have overwritten the v2 review; MONO-01 no longer puts `factory/` in the root workspace.

**Decided 2026-12-02:** the factory uses the Claude API (`FACTORY_PROVIDER=anthropic`, the default), with a USD 300
monthly cap enforced by a Claude Console spend limit and by the harness. Bedrock stays one setting away
(`FACTORY_PROVIDER=bedrock`) and is still the provider for the product's tutor. See ADR-0041.

**Next** (updated 2026-12-06 for ADR-0043)
- Finish plan 06: new architecture README, contracts, runbooks, CLAUDE.md, backlog epic PLT (PLT-01..PLT-09).
- PLT-01: create the Supabase `qmath-dev` and `qmath-prod` projects in `eu-north-1` and the Vercel team.
- PLT-06: set up the single Bedrock account ([`../operations/bedrock-account-setup.md`](../operations/bedrock-account-setup.md)) and request Bedrock tokens-per-minute quota for the `eu.` profiles in eu-north-1.
- `factory run-local` on the re-planned backlog. The `factory/infra` CDK stacks are dropped; the factory keeps running locally (ADR-0041 stays Proposed).
- `factory decompose` for the module epics not yet written (plan 04 §1.4 step 2).
