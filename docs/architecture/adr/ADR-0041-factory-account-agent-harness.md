# ADR-0041: Qmath Factory uses the Claude API, runs in its own `qmath-factory` account, deploys only to dev, and a human merges every change

- **Status:** Proposed (2026-12-02). Extends ADR-0001 (account structure) and ADR-0023 (delivery). Plan 04 called this ADR-0028; that number was used by the v2 review.
- **Sources:** docs/plans/04-qmath-factory-backlog-and-harness.md §2

## Context
The platform is being built by AI coding agents driven by a harness (the Qmath Factory). The harness picks
ready tasks from the backlog, runs an agent on Amazon Bedrock for each one, runs quality gates, gets an
automated review and opens a pull request. Agents run code they write themselves, and they read text
(docs, dependency READMEs, test output) that could carry prompt-injection content. The harness also spends
Bedrock tokens without a person in the loop, so it needs a hard spend limit.

ADR-0001 defines four accounts (management, security, dev, prod) and has no place for this workload. Running it
in `qmath-dev` would give agents direct access to the environment they deploy, and running it from a developer
machine would not scale or keep an audit trail.

## Decision
- **Account:** a new member account `qmath-factory` in OU `Workloads/Tooling`, Region eu-north-1. The org SCPs and
  RCP (ADR-0002) apply to it unchanged, so it is EU-only and Bedrock is reached only through `eu.` profiles.
- **Runtime:** a Step Functions Standard loop (EventBridge Scheduler every 15 min, plus a `task.done` event),
  CodeBuild for agent and gate runs (no VPC, pay per minute), a DynamoDB task board, and a reviewer Lambda.
- **Least privilege per stage:**
  - The CodeBuild build role can read the GitHub App secret and update the task table.
  - The coding agent runs with a separate, narrow agent role. It can assume the `qmath-dev` deploy role and, only
    when `FACTORY_PROVIDER=bedrock`, invoke the allowed EU Bedrock profiles. Nothing else.
  - The build role's credentials and GitHub tokens are removed from the agent's environment.
- **Blast radius:** the factory can deploy only to `qmath-dev`. It has no role in `qmath-prod`, the security
  account or the management account.
- **Change control:**
  - Agents push to `agent/<task-id>` branches and open PRs; they cannot merge.
  - A human merge marks a task DONE, through a GitHub webhook verified by HMAC.
  - Agents cannot change `factory/**`, `backlog/**`, ADRs, `SRS.md` or factory workflows. The harness rejects such
    diffs before gates run.
  - Prompts come from the factory build, not from the branch being changed.
- **Model provider: the Claude API** (decided 2026-12-02). The coding agent, reviewer and triage call the Claude
  API with a factory-only `ANTHROPIC_API_KEY`. `FACTORY_PROVIDER=bedrock` switches all three to Bedrock through
  the `eu.anthropic.*` inference profiles (verified in eu-north-1 on 2026-12-02) without code changes.
  - EU-only processing (ADR-0002) protects student data. The factory's agents see only design documents and
    code, never personal data or secrets, so ADR-0002 does not require Bedrock here. The product's tutor and
    AI grading still call Bedrock in the EU only (ADR-0014).
  - Bedrock is deferred for the factory because new accounts start with a Claude tokens-per-minute quota of 0
    in eu-north-1, and raising it goes through AWS Support with no predictable lead time.
  - The key is a secret: it is created by a human in the Claude Console, never committed (local runs read it
    from the environment or a gitignored `factory/.env`), and in AWS it is kept in Secrets Manager. The
    coding agent's process necessarily holds it, so the key is used for nothing but the factory and is
    rotated if an agent run is suspected of misuse.
- **Spend:** USD 100 per month (lowered from 300 on 2026-12-12), separate from the platform's runtime budget, enforced in three places:
  - the Claude Console spend limit on the factory's API key, the hard cap enforced by Anthropic;
  - the harness's own monthly counter, checked before each task starts, which pauses the loop and alerts at the cap;
  - a per-attempt cost ceiling on the agent.
  If the factory moves to Bedrock, AWS Budgets on the account takes the Console's place.
- **Models:** Opus 5.5 for the orchestrator and reviewer, Sonnet 5.5 for coding roles, and Haiku 5.5 for docs and
  triage.

## Alternatives
- **Bedrock for the factory now.** Rejected for v1: it waits on an AWS Support quota increase with no predictable
  lead time, and EU residency is not required for the factory's inputs. The provider switch keeps it one
  setting away.
- **Run the factory in `qmath-dev`.** Rejected: agents would hold credentials to the environment they deploy and
  could change it outside the pipeline.
- **GitHub Actions runners only.** Rejected for the loop: long agent runs (up to 2 h) and Bedrock access would need
  long-lived cloud credentials in GitHub or OIDC roles with Bedrock rights in a platform account.
- **Auto-merge on green gates and review.** Rejected for v1: the human merge is the control that stops a
  prompt-injected or wrong change from reaching main.

## Consequences
- A fifth account adds a small fixed cost (KMS, Secrets Manager) and one more set of org guardrails to keep current.
- Throughput is bounded by human review. That is intended in v1; revisit auto-merge for low-risk roles (docs) later.
- `factory run-local` provides the same loop on a developer machine, for bootstrapping before the account exists.
  It shares the state machine and gates, not the isolation. It is the way the factory runs until the AWS loop is
  built.
- Anthropic processes the factory's prompts (docs and code) outside the AWS organization. The design documents
  are therefore shared with a second processor, which is acceptable because they hold no personal data.
- For the tutor in wave 2: request the Bedrock tokens-per-minute quota increase for `qmath-dev` and
  `qmath-prod` in eu-north-1 through AWS Support a few weeks before it is needed.
