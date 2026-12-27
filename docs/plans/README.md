# Plans and progress

The plans that shaped this repository, in the order they were written.

Plans 01, 02, 03 and 05 (the AWS architecture design, its diagrams and the Well-Architected review v2) were deleted when the platform moved to Vercel + Supabase; they are at git tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/tree/aws-design-v1.1/docs/plans).

| # | Plan | Status |
|---|---|---|
| 01–03, 05 | AWS architecture design, diagrams, Well-Architected review v2 | Done; superseded by [ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md). At tag `aws-design-v1.1` |
| 04 | [Qmath Factory: agent backlog + harness](04-qmath-factory-backlog-and-harness.md) | Backlog and local harness in use. The AWS-native harness part is no longer the target (see the note in the plan) |
| 06 | Vercel + Supabase alignment: docs, rules, backlog and code cleanup for [ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md) | Done (PR #28) |
| 07 | Delivery plan after ADR-0043: Milestone 1, hybrid delivery, skills and agents | In progress; see [below](#delivery-plan-2026-12-06) |
| 08 | [Next features for the development loop](next-features.md): adaptive practice, usage analytics with PostHog EU, a calmer interface | Approved 2026-12-27; tasks follow in a separate PR |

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

## Delivery plan (2026-12-06)

**State:** 6 of 134 tasks done (MONO-01..04, CON-01, CON-02). `factory validate` reports 134 tasks (wave 0: 8,
wave 1: 33, wave 2: 71, wave 3: 18, wave 4: 4), every SRS ID covered and no unordered path overlaps. The
CodeBuild, Step Functions and DynamoDB parts of the harness were removed; the factory runs locally only.

**Delivery:** hybrid. Claude builds the foundation in-session, one PR per task on `agent/<ID>`, then
`factory auto` runs the rest. A human merges every PR, except those of the development loop (ADR-0056).

**Milestone 1 - walking skeleton on dev.** A synthetic student signs up on Supabase `qmath-dev`, the
access-token hook adds `qm:uid`, and `GET /api/profile/v1/me` and `GET /api/profile/v1/health` answer from
`apps/web` on Vercel `arn1`, deployed by GitHub Actions, with pgTAP and RLS isolation tests green in CI.

| Order | Task | Built by |
|---|---|---|
| 1 | Accounts: Supabase, Vercel, AWS (Bedrock), Sentry, GitHub environments ([`platform-setup.md`](../operations/platform-setup.md)) | Human |
| 2 | PLT-01 Supabase stack and migration pipeline | In-session |
| 3 | PLT-04 Next.js apps and `@qmath/modules` | In-session |
| 4 | PLT-02 Module schemas, roles and RLS isolation | In-session |
| 5 | CON-03 Contract compatibility checker | In-session |
| 6 | PLT-05 Supabase Auth, `qm:uid` hook, `@qmath/authz` rewrite | In-session |
| 7 | PLT-03 `@qmath/events` (outbox, pgmq), needed by every module's data task | In-session |
| 8 | PLT-09 Deploy workflow (dev first) | In-session |
| 9 | PRF-01, PRF-02 (skeleton scope: `profile.users`, `/me`, `/health`) | In-session |

**After Milestone 1:** PLT-06, PLT-07, PLT-08 and CON-04, then the wave 1 modules (profile, admin,
content) and wave 2 through `factory auto`. At about USD 8 per task, the remaining ~120 tasks cost about
USD 950, which is 3 to 4 months under the USD 300 monthly cap.

**Product-owner and DPO answers needed before the epic that uses them** (README §16): AI quotas and the
spend cap before TUT, retention and the erasure grace period before the PRF GDPR worker, the admin IP allowlist
before AWB, and the DPIA before QA-04.
