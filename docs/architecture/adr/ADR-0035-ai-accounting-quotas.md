# ADR-0035: AI accounting v2: per-pool ladder, conflict handling, cache toggles and quota sizing

- **Status:** Accepted (2026-12-02). Amends ADR-0015 and ADR-0016. The cap amount is set by ADR-0030.
- **Sources:** Well-Architected review v2 W2-21, W2-22, W2-23, W2-24, W2-34, W2-35: PERF-03, AI-01/02/03/06/07/08, REL-10, v1 F-16; challenger conflict c

## Context
Four problems with the current AI accounting:
- **Hot items.** Every reservation's `TransactWriteItems` writes the user items, the tier pool **and** the global `G#…#TOTAL`. Concurrent transactions on one item are cancelled with `TransactionConflict` (the SDKs do not retry), and the design maps any cancellation to `429 QUOTA_EXCEEDED`. The diagram (8 shards) and the README (1 item) also disagree.
- **Pool headroom.** The paid pool is about 76 % used in an *average* month, and nothing defines what happens when one pool runs out while global spend is still below 95 %.
- **Cache hit rates.** The assumed rates are optimistic: the cache is per server, and `eu.` profiles spread traffic over 6 Regions. Below about 22 % hits (5-min cache) or 53 % (1-h cache), caching costs more than it saves.
- **Quotas and ordering.**
  - Bedrock TPM/RPM is "to be requested" with no numbers.
  - The router runs before the guardrail and the reservation.
  - The PII regexes can rewrite maths answers.

## Decision
- **Accounting:**
  - Remove `G#…#TOTAL` from the transaction. Global spend is the sum of the pool items, and the AppConfig schema enforces global cap = Σ pool caps, including when the ADR-0030 rule re-splits them.
  - Router-classifier and guardrail spend is reserved against the user's pool.
  - On `TransactionCanceledException`, parse `CancellationReasons`:
    - `ConditionalCheckFailed` → quota exceeded or degraded route.
    - `TransactionConflict` → retry up to 3× with jittered backoff, then `503 TUTOR_BUSY`, **never 429**.
  - Emit an EMF `TransactionConflict` metric.
  - Shard pool items ×4 (`POOL#{tier}#k`, cap/4 each, try a second shard before reporting the pool full) only when conflicts exceed 0.5 % of reservations, or at about 3k students.
- **Ladders:**
  - The ladder runs **per pool** as well as globally. At 85 % of a pool, R3 for that tier moves to Haiku at high effort. At 100 %, the tier gets Haiku-R1 only, not 429.
  - Each user has a monthly **spend** soft cap (paid USD 1.50, free USD 0.30), after which that user is Haiku-only.
  - The paid deep quota launches at **50/month** (not 150) and rises with evidence.
  - The cost estimate includes an exam-month (2×) scenario.
- **Prompt caching:**
  - Every `cachePoint` has its own AppConfig toggle per route. The lesson-pack checkpoint switches off automatically when its 7-day `CacheHitRatio` is below 25 %.
  - The system prompt uses the 5-min TTL until the measured 1-h hit rate exceeds 60 %.
  - The cost estimate uses a 10–20 % lesson-pack hit rate at 1k students.
- **Quotas:**
  - README §8 gains a quota register (service, quota, value, owner, alarm at 70 %).
  - Bedrock TPM/RPM per `eu.` profile is sized as peak RPM per route × (uncached input + `maxTokens`) × the output burndown rate. The burndown rate for Haiku and Sonnet 5.5 is confirmed with Service Quotas or AWS Support before filing increases.
  - The Nova 2 Lite fallback (about 5× cost per answer) is priced in the reservation, and fallback minutes are charted.
  - AI-grading target: P95 under 2 h at exam deadlines. Grading ESM concurrency is an AppConfig knob.
  - The Scheduler figures are corrected to 10M schedules and 250 TPS CreateSchedule in eu-north-1.
- **Pipeline order:** pre-flight → `ApplyGuardrail` (on the concatenated recent student turns when the conversation has more than 2 turns) → reserve → route (anonymised text) → assemble. The guardrail call and the lesson-pack fetch run in parallel with the pre-flight. Lesson packs are cached in memory by `{lessonId, version, locale}`.
- **PII detection:**
  - A Luhn-checked personnummer validator replaces the bare regex.
  - Nothing is anonymised inside `$…$` maths spans.
  - Grading uses DETECT (log-only) mode and keeps the original answer.
- **Residency SCP:** `scp-bedrock-eu-only` becomes an **allow-list**. It denies `bedrock:Invoke*` and `Converse*` unless the resource is `inference-profile/eu.*`, `application-inference-profile/*` or `foundation-model/*`.

## Consequences
- Paying students degrade gracefully instead of receiving 429 errors in peak months.
- Fewer items per transaction (5 → 4), and no hot global key.
