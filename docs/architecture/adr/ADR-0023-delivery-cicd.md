# ADR-0023: GitHub Actions with OIDC, pnpm + Turborepo monorepo, Data/Svc stacks per module, SSM cross-stack references

- **Status:** Accepted (2026-12-01). Amended by [ADR-0040](ADR-0040-operations-readiness.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 8; working/08 ADR-D1..D9, working/02 ADR-IA-07

## Context
NFR-11 requires IaC (CDK), automated CI/CD and separate dev and prod. NFR-01 requires independent module deploys. NFR-10 requires MFA-gated maintenance tooling.

## Decision
- One CDK TypeScript app in a **pnpm + Turborepo** monorepo.
- **GitHub Actions with OIDC**, so no long-lived keys. Roles: `qmath-gh-plan/deploy/web/ops`, trust pinned to repo and environment.
- Build once and promote: dev, then integration tests, then **manual approval** (GitHub environment `prod`), then prod with a CodeDeploy canary and alarm rollback.
- **Data/Svc stack split per module.**
- **SSM-parameter cross-stack references** (no exports).
- cdk-nag and cfn-guard gates.
- A stateful diff guard.
- Runbooks as SSM Automation, started from the `prod-ops` environment (2 reviewers) with `aws:approve` for destructive ones.

## Alternatives considered
- CodePipeline V2 + CodeBuild (≈ USD 10–30, plus a tooling account).
- CDK Pipelines (single pipeline).
- Nx.
- A polyrepo.
- CloudFormation exports.
- One stack per module.

## Consequences
- About 33 stacks per environment.
- AWS cost about USD 2/month.
- Depends on the GitHub plan supporting environment reviewers.
- GitHub-hosted runners never see student data.
