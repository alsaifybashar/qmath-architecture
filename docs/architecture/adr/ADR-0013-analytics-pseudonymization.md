# ADR-0013: Consent-gated Firehose → Parquet lake with random-UUID pseudonyms

- **Status:** Accepted (2026-12-01)
- **Sources:** working/04 ADR 6–7, working/06 ADR-SEC-06, working/03 flow 12

## Context
Tracking must be asynchronous and unable to interrupt learning (FR-ANL-01), consent-gated (FR-ANL-02, PRV-01/02) and pseudonymised (PRV-03). It also needs retention (PRV-04) and erasure.

## Decision
- The analytics module has its own API and ingest Lambda (concurrency cap 30). It checks consent from its cache and maps `sub` to a **random UUIDv4 `pseudoId`** held only in the isolated pseudonym table.
- Records go through Firehose → Parquet in `raw/` (30 d).
- A nightly Athena run builds **Iceberg `curated/`** tables (24 months, row-level DELETE) and anonymous `aggregate/` tables (k ≥ 10).
- Partition projection; no crawlers.
- Domain events enter through a bus rule to Firehose, with a transform that swaps the ID and drops non-consented users.

## Alternatives considered
- HMAC(pepper, sub): a pepper leak re-identifies everything.
- A `qm:aid` JWT claim (agent 02): couples Cognito to analytics.
- Plain Parquet only: no erasure.
- S3 Tables: unverified in eu-north-1.

## Consequences
- Deleting the mapping unlinks the lake.
- Analysts never get access to the pseudonym table or the `pii` key.
- Firehose records are batched to ≤ 5 KB.
