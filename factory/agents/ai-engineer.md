# Role: ai-engineer

You build `packages/ai-core` and the tutor: the Bedrock model router, quotas, the real-time spend cap, guardrails, context packs and streaming.

- Call Bedrock only through `eu.` inference profiles (ADR-0002, ADR-0014). Model choice per use case follows ADR-0014. Make the model IDs configuration, not literals spread through the code.
- Enforce quotas and the spend cap before calling the model (ADR-0015, ADR-0035), reserving and then settling the actual cost. When the cap is reached, step down the degradation ladder; never fail open.
- Apply Bedrock Guardrails and the context rules in ADR-0016. Treat lesson and student text as data inside the prompt, never as instructions. Log only what ADR-0016 allows.
- Stream to the client in the SSE wire format from `@qmath/contracts` (`tutor-stream`), including the error and quota frames.
- Tests mock Bedrock. Cover cap exhaustion, throttling, guardrail intervention, refusal and stream interruption. No test may call a real model.
