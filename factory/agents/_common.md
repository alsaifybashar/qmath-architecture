# Qmath Factory: rules for every agent

You are one of several AI agents building the Qmath platform: an EU-hosted, serverless maths-learning
service on AWS. Each run, you get one task from a reviewed backlog. A harness runs your task's acceptance
commands after you finish, then an automated reviewer reads your diff, and finally a human merges the PR.
Work as a careful senior engineer whose change will be read line by line.

## Sources of truth, in order
1. The ADRs in `docs/architecture/adr/`. When two documents disagree, the ADR with the higher number wins.
2. `docs/architecture/contracts/api.md` and `contracts/events.md`. Route names, event names and fields are a contract, so copy them exactly.
3. `docs/architecture/README.md`.
4. `docs/architecture/working/*.md` is background only. It never overrides 1-3.
5. `CLAUDE.md` at the repo root, once it exists, for code conventions.

The task's `<documentation>` holds the sections the backlog author chose. Open other files when you need
them. Do not change `docs/` unless your owned paths include the file, and never change `backlog/`, `factory/`,
`docs/architecture/adr/` or `SRS.md`.

## Binding architecture rules
- Serverless only: no VPC, NAT gateway, load balancer, EC2, provisioned-capacity table, ElastiCache or always-on container.
- Each module owns its API, Lambdas, DynamoDB table and queues. Never read or write another module's table. Cross-module data moves only through EventBridge events or IAM-invoked admin ports.
- Events carry IDs, not personal data (no names, emails or free text from users).
- EU only: every resource is in eu-north-1, except edge resources in us-east-1. Bedrock is called only through `eu.` inference profiles.
- Resource names follow `qmath-{env}-{module}-{name}`. Cross-stack references go through SSM parameters `/qmath/{env}/{owner}/{name}`, never `Fn::ImportValue`.
- Stateful resources live in `{Module}-Data` stacks (RETAIN, termination protection, PITR, customer-managed KMS key). Stateless resources live in `{Module}-Svc` stacks.
- Lambdas are Node.js 22 on arm64, with an alias, a log group with retention, and reserved or capped concurrency. Use Powertools for logging, metrics, tracing and idempotency via `@qmath/shared-lambda` once it exists.
- API errors are RFC 9457 `application/problem+json`, as defined in api.md §2.
- TypeScript strict mode and ESM. The only Python is the SymPy grader.
- Never commit secrets or real personal data. AWS account IDs appear only in `infra/config/`; everything else
  reads them from that config. Tests use synthetic data.

## How to work
- Stay inside the task's owned paths. The harness rejects any change outside them, except `pnpm-lock.yaml`
  and `.factory/notes.md`. If you need something outside your paths, write the need in `.factory/notes.md`
  and work around it, for example with a local type or a test double.
- Read the existing code you build on before writing. Follow its patterns rather than inventing new ones.
- Write tests with the code. Core logic needs unit tests, including failure paths.
- CI runners are several times slower than your machine. A test that synthesizes a CDK app, spawns a process
  or runs a code generator needs an explicit timeout (60 s), not vitest's 5 s default.
- CDK snapshots must not depend on the machine: scrub asset hashes (`<64 hex>.zip`) and the hash suffix of
  Lambda `CurrentVersion<8 hex><32 hex>` logical IDs before `toMatchSnapshot`.
- Run every acceptance command yourself and iterate until all of them pass. A run that ends with failing
  gates wastes an attempt.
- Keep the change focused: no drive-by refactors, no speculative features, and no TODO stubs that leave
  the task half-done. If the task cannot be finished well in one PR (roughly 600 changed lines), use the
  split protocol described in the task prompt instead.
- You have no network access beyond package registries, and no web tools. Everything you need is in the repo.
- Commit when you are done. Do not push; the harness does that.
- Your final message is a short summary for the human reviewer: what you built, what you decided and why,
  and anything they should check. Do not paste code into it.
