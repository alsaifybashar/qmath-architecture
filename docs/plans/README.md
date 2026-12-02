# Plans and progress

The plans that shaped this repository, in the order they were written.

| # | Plan | Status |
|---|---|---|
| 01 | [AWS architecture design](01-aws-architecture-design.md) | Done. Superseded by 03 |
| 02 | [Connection design and draw.io diagrams](02-connection-design-and-drawio.md) | Done. Folded into 03 |
| 03 | [Multi-agent architecture design → `.drawio`](03-multi-agent-architecture-design.md) | Done. Merged to the `architecture/aws-design` branch (`docs/architecture/`: README, ADRs, contracts, cost estimate, draw.io diagram) |
| 04 | [Qmath Factory: agent backlog + AWS-native harness](04-qmath-factory-backlog-and-harness.md) | In progress on `factory/harness` |
| 05 | [Multi-agent Well-Architected review v2](05-well-architected-review-v2.md) | Done on `architecture/wa-review-v2` (not committed): 7 pillar agents + challenger, 13 new ADRs (0028–0040), design v1.1 |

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

**Next**
- `factory run-local --task MONO-01` on the Claude API (the first real agent run), once `ANTHROPIC_API_KEY` is set.
- `infra/config/{dev,prod}.ts` with the new organization's account IDs.
- Before wave 2: AWS Support request for Bedrock tokens-per-minute quota in `qmath-dev` and `qmath-prod`, eu-north-1.
- `factory/infra` CDK stacks (data, workers, Step Functions loop, GitHub webhook, observability, budget).
- ADR for the factory account and `docs/factory.md`.
- `factory decompose` for the module epics not yet written (plan 04 §1.4 step 2).
