# ADR-0015: AI quotas, USD 120 global cap with free/paid pools, degradation ladder; Bedrock called only from the tutor module

- **Status:** Accepted (2026-12-01). Amended by [ADR-0030](ADR-0030-cost-rebase-observability-config.md), [ADR-0035](ADR-0035-ai-accounting-quotas.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 6; working/05 ADR-AI-4/9, working/03 ADR-C8, working/07 ADR-COST-01

## Context
FR-AI-02 and FR-AI-04 require tier quotas and a global monthly cap. FR-EXM-04 counts AI grading against the quota. Budgets lag by hours. NFR-02 requires that AI outages are contained.

## Decision
- Before every Bedrock call, one `TransactWriteItems` **reserves** the worst-case cost against the user's daily and monthly counters, the tier pool and the global total. After the call it is **settled** to the actual `usage` × the AppConfig price table. A TTL-based reservation-leak sweep cleans up.
- Quotas: free 10/day and 100/month (deep 1/10, AI-graded 10/month); paid 60/day and 1,000/month (deep 15/150, AI-graded 200/month).
- **Global cap USD 120/month**: free pool USD 40, paid pool USD 80.
- Ladder: 70 % alarm; 85 % free deep off; 95 % free tutor paused and paid Haiku-only; 100 % hard cut-off with grading parked as `PENDING_AI`.
- Backstop: a Bedrock **+ AWS Marketplace** budget at 110 % with a manual-approval deny action.
- Growth rule: cap = USD 40 + USD 0.55 × paid subscribers.
- **Only the tutor module may call Bedrock.** Exams request AI grading through `ai.grading.requested` and receive `ai.grading.completed`.

## Alternatives considered
- Budgets or CloudWatch only (lagging).
- API Gateway usage plans (count-based, and HTTP API lacks them).
- A grader inside exams (a second Bedrock boundary).

## Consequences
- Exact, pre-emptive and fair across tiers.
- AI accounting fails closed.
- Exams keep working when AI is down.
- The PO reviews the cap monthly.
