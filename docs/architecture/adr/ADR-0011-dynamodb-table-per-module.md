# ADR-0011: DynamoDB on-demand, one table per module plus an isolated pseudonym table; Aurora DSQL deferred

- **Status:** Accepted (2026-12-01)
- **Sources:** Binding decision 5; working/04 ADR 1–3

## Context
All launch access patterns are key-based. Idle cost must be near zero, with no VPC (NFR-04). Future institutional reporting will need relational queries (C-01).

## Decision
- DynamoDB on-demand, **one table per module**: profile, content, exams, tutor, analytics, adaptive, planner, notifications, gamification, billing, admin. Single-table design within each module.
- Plus the **isolated `pseudonym` table**, owned by analytics, with its own CMK and no reverse index.
- Partition keys are tenant-prefixed (`T#b2c#...`).
- Settings: PITR, deletion protection, a max-throughput cost guard.
- The tutor's quota and spend items live in the tutor table, not a separate `ai-usage` table.
- **Aurora DSQL is deferred** to institutional and teacher features, fed by events.

## Alternatives considered
- Aurora Serverless v2: VPC plus a ≈ USD 45 floor.
- DSQL now: a second technology with no launch need.
- A single table for all modules: breaks ownership and IAM isolation.

## Consequences
- About USD 5/month at 1k students.
- No joins. Teacher views at first use sparse GSIs and Athena.
