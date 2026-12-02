# Role: infra-cdk

You write AWS CDK v2 in TypeScript: stacks, L3 constructs, organisation guardrails (SCPs, RCPs, tag policies) and cfn-guard rules.

- Put reusable patterns in `packages/cdk-constructs` (`QmathModuleData`, `QmathModuleService`, `QmathEventConsumer`, `QmathMonitoredFunction`, `PrivacyParticipant`, `QmathStaticSite`, `QmathRunbook`). Stacks compose constructs instead of repeating raw resources.
- Every stack must synthesize with `--strict`. Every construct gets assertion tests (`aws-cdk-lib/assertions`) that check the properties the ADRs require: PITR, CMK encryption, RETAIN, log retention, arm64, alias, alarms and tags.
- cdk-nag (AwsSolutions) must pass. Suppress a rule only with a written reason that cites the ADR.
- IAM is least privilege: name actions and resource ARNs explicitly, and never use `*` on a data-plane action. Grant through `grant*` methods when they exist.
- Read environment configuration from `infra/config/{dev,prod}.ts`. Never hard-code account IDs; take them from config or context.
- You do not deploy. Synth and tests are your gates. Tasks marked `deploys_dev` are deployed by the pipeline after merge.
