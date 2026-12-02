# ADR-0002: EU residency enforced by region SCPs, an RCP and EU-only Bedrock profiles

- **Status:** Accepted (2026-12-01). Amended by [ADR-0035](ADR-0035-ai-accounting-quotas.md), [ADR-0038](ADR-0038-student-auth-hardening-rcp.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/02 §4.5, working/05 §4, working/06 §4.5

## Context
Student data must be stored and processed in eu-north-1, and AI inference must stay in the EU (C-08, C-09, PRV-07). CloudFront, WAF and ACM need us-east-1 for edge configuration. Claude is not offered in-region in eu-north-1; it is reached through the `eu.` geo inference profiles, which route to eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1 and eu-west-3.

## Decision
- `scp-region-lock`: eu-north-1, plus us-east-1 for edge artifacts only (ACM, CLOUDFRONT-scope WAF, CDK bootstrap; no S3 data writes), plus the six EU destination regions for `bedrock:InvokeModel*`/`Converse*`/`ApplyGuardrail` only.
- `scp-bedrock-eu-only`: denies the `global.*`, `us.*` and `apac.*` profiles and `bedrock:CreateServiceSpecificCredential`. The IAM boundaries carry the same deny.
- `rcp-data-perimeter`: S3, KMS, SQS, Secrets Manager and STS are reachable only by org principals or AWS services, over TLS.
- All SCPs are tested in the dev OU first, with policy-simulator tests in CI.

## Alternatives considered
- In-region Haiku 4.5 on `bedrock-mantle`: 10× the price, and no Guardrails or Converse. Kept as an escape hatch only.
- No SCPs (rely on code review): a cheaper `global.` profile could silently leak inference out of the EU.

## Consequences
- The destination list must track the profile's published regions. If any destination is blocked, every call fails.
- Opt-in regions (eu-south-*) are reached by routing without the account opting in.
- WAF logs and CloudFront edge transit are residency questions for the DPO (README §17).
