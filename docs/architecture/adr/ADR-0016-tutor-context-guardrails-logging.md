# ADR-0016: Injected lesson context packs, input-only Guardrails, invocation logging off in prod

- **Status:** Accepted (2026-12-01). Amended by [ADR-0035](ADR-0035-ai-accounting-quotas.md), [ADR-0036](ADR-0036-ai-evaluation-grading-review.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/05 ADR-AI-3/6/7/8

## Context
The tutor always knows the active lesson (FR-AI-01). Guardrails billed on full prompts and outputs would cost 1–3× the model. Q&A must be stored subject to retention (FR-AI-05, PRV-04).

## Decision
- No RAG or Knowledge Base at launch. The CMS publishes an immutable **tutor context pack** (≤ 3k tokens per lesson version and locale), injected after the system prompt with prompt caching (1 h and 5 min).
- `ApplyGuardrail` runs on **untrusted student text only**: content filters, prompt attack HIGH, regex PII anonymisation.
- Exam integrity is enforced by state: the exam lock returns `423`, and the CMS sets `tutorMode`.
- **Bedrock invocation logging is off in prod.** The scrubbed Q&A is stored in the tutor table keyed by user (so the student can view and erase it), with a TTL of **180 days**. Text-free `tutor.question.answered` events feed adaptive and analytics.

## Alternatives considered
- Managed KB / vector RAG.
- `guardrailConfig` on every Converse call.
- Pseudonym-keyed Q&A (agent 05): complicates erasure ordering.
- Retention of 12 months (agents 04 and 06).

## Consequences
- Deterministic, cache-friendly context.
- Output risk is mitigated by sanitised rendering (`@qmath/render`).
- Revisit RAG when cross-course search is required.
