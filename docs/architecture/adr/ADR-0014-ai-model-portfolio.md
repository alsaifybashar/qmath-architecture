# ADR-0014: Claude Haiku 5.5 default, Sonnet 5.5 for deep answers and grading escalation, Nova fallbacks, EU profiles

- **Status:** Accepted (2026-12-01). Amended by [ADR-0036](ADR-0036-ai-evaluation-grading-review.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 6; working/05 ADR-AI-1/2

## Context
FR-AI-01 and FR-AI-03 require a contextual tutor and routing to cheaper models. Sonnet for everything would cost about 12× the blended cost and break the budget.

## Decision
- **R1:** Haiku 5.5 with thinking off.
- **R2:** Haiku 5.5 with adaptive thinking (effort medium).
- **R3:** Sonnet 5.5, effort medium, for deep questions. Quota-gated.
- **Grading:** Haiku 5.5 at effort high, escalating to Sonnet 5.5 on low confidence.
- **Router:** a deterministic heuristic, plus a **Nova Micro** classifier for the ambiguous band only.
- **Fallbacks:** Nova 2 Lite for R1/R2, and Haiku 5.5 at effort high for R3.
- All calls go through the **EU cross-region inference profiles** via tagged application inference profiles. Model IDs live in AppConfig.

## Alternatives considered
- Sonnet for everything.
- Nova only (weaker maths and LaTeX).
- Bedrock Intelligent Prompt Routing (not supported for the 5.5 models).
- Self-escalation (pays for two calls).

## Consequences
- Blended cost is about USD 0.0025 per question.
- Quality during fallback differs; answers record `model`.
- Quarterly model-lifecycle review.
