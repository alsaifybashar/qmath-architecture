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
- First epics written as YAML (46 tasks): MONO (4), CON (4), ORG (4), FND (12), AWB (5), WEB (9), XCT (8).
- Harness source in `factory/src/`: types and model map, backlog loader, validator, epic expansion and doc resolution;
  scheduler (dependency graph, path locks, ready-task selection, state transitions); store (file and DynamoDB);
  worker (prompt builder, Agent SDK call, credentials, gates, attempt loop); triage; reviewer; GitHub client;
  Bedrock client; loop core.

**Not started yet**
- Module epics for the remaining services (PRF, EXM, and the others in plan 04 §1.3).
- `factory/src/cli` (validate, seed, status, run-local), `factory/agents/<role>.md` prompts, unit tests.
- `factory/infra` CDK stacks (data, workers, Step Functions loop, GitHub webhook, observability, budget).
- ADR-0028 (factory account) and `docs/factory.md`.
- Dependencies are not installed, so the code has not been type-checked or tested.
