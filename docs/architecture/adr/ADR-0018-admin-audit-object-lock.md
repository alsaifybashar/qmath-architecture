# ADR-0018: Admin audit: synchronous, fail-closed write to an S3 Object Lock bucket in the security account

- **Status:** Accepted (2026-12-01). Amended by [ADR-0029](ADR-0029-erasure-ledger.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 7; working/04 ADR 10, working/06 ADR-SEC-03

## Context
FR-ADM-02 and NFR-07 require admin audit logging. Agent 03 proposed Firehose. Agents 04 and 06 proposed a direct S3 write.

## Decision
- `admin-bff` writes `intent` and `outcome` records with `PutObject` (checksum) **directly** to `qmath-prod-admin-audit-{acct}` in the **security account**.
- The bucket uses Object Lock COMPLIANCE for 2 years and SSE-KMS `qmath-audit`. The bucket policy allows only the BFF role to put and denies deletes.
- **If the intent write fails, the action is refused** (`503 AUDIT_UNAVAILABLE`).
- An `AUDIT#` index in the admin table supports queries.
- PII reads are audited. Records hold opaque IDs only.
- Firehose may be added later purely as an optional batching layer.

## Alternatives considered
- Firehose → S3 (buffering, lossy failure modes).
- CloudTrail Lake (fixed ingest cost).
- DynamoDB or CloudWatch Logs (mutable).

## Consequences
- Admin actions depend on cross-account S3 and KMS, which is acceptable because they are not time-critical.
- Records are immutable and never conflict with erasure.
