# ADR-0024: Budget posture: 1k students within USD 200–300; 10k exceeds USD 300 and needs PO confirmation of the ceiling

- **Status:** Accepted (2026-12-01). Amended by [ADR-0030](ADR-0030-cost-rebase-observability-config.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 9; working/05 §6, working/07 §6

## Context
C-06 targets USD 200–300/month at launch including AI. The SRS also mentions USD 3,000/month with an unclear role. The consolidated estimate (`cost-estimate.md`) is about USD 234/month at 1k (≈ 269 with AI at its cap) and about USD 1,280/month at 10k, of which AI is about USD 790.

## Decision
- Design to the 1k envelope: the AI cap is USD 120, and the remaining fixed costs are kept lean (Pro plan, no VPC, deferred tooling).
- At 10k, present the overrun honestly. The cost is about 6 % of estimated MRR (1,500 paid × ≈ USD 14).
- Apply the mitigation list (cost-estimate §5).
- **The PO must confirm USD 3,000/month as the growth ceiling.** Until then the AI cap formula (ADR-0015) is the control that keeps spend proportional to revenue.

## Alternatives considered
- Cap AI at USD 120 permanently: the free tier would be unusable at 10k.
- Cut security or backup tooling: weakens NFR-06 and NFR-12.

## Consequences
- Spend grows with paid subscribers, not with registered students.
- Monthly PO review of the cap and the Budgets.
