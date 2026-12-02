# 05 — AI Tutor, AI Grading and Bedrock Cost Control

Scope: model selection, the model router, context assembly and prompt caching, per-tier quotas and the global spend cap, Guardrails, streaming, Q&A logging, the AI grading pipeline, the AI cost model, and failure isolation. Design only. Guidance follows the `amazon-bedrock` skill: Converse/ConverseStream on `bedrock-runtime`, explicit `maxTokens` on every call, geographic (EU) inference profiles only, numbered guardrail versions, `trace` disabled, and prompt-caching thresholds and break-even checked per model.

**Verification date: 2026-11-30.** Availability comes from the Bedrock model cards for Claude Haiku 5.5, Claude Sonnet 5.5, Claude Haiku 4.5, Nova Micro and Nova 2 Lite. Prices come from the AWS Price List API (`AmazonBedrockFoundationModels` and `AmazonBedrock` offers, region `eu-north-1`). Live account calls (`list-inference-profiles`, `get-inference-profile`) could not be made because no session was available. They are a pre-launch checklist item in §11.

Price table used throughout (USD per 1M tokens, **EU geo/"Regional" rate**, which is about 10 % above the `global.` rate we are not allowed to use):

| Model (EU geo profile) | Input | Output | Cache write 5 min | Cache write 1 h | Cache read |
|---|---|---|---|---|---|
| Claude Haiku 5.5 `eu.anthropic.claude-haiku-5-5` | 0.11 | 0.55 | 0.1375 | 0.22 | 0.011 |
| Claude Sonnet 5.5 `eu.anthropic.claude-sonnet-5-5` | 2.20 | 11.00 | 2.75 | 4.40 | 0.11 |
| Claude Haiku 4.5 `eu.anthropic.claude-haiku-4-5-20251001-v1:0` (fallback) | 1.10 | 5.50 | 1.375 | 2.20 | 0.11 |
| Amazon Nova Micro `eu.amazon.nova-micro-v1:0` (router) | 0.038 | 0.152 | – | – | 0.0095 |
| Amazon Nova 2 Lite `eu.amazon.nova-2-lite-v1:0` (fallback) | 0.363 | 2.992 | 0 | – | 0.091 |
| Bedrock Guardrails, content filter (incl. prompt attack) | USD 0.15 per 1,000 text units (1 unit = 1,000 chars). Denied topics 0.15. Paid PII 0.10. Regex PII and word filters free | | | | |

Claude prompts over 100k tokens use long-context rates. This design never sends more than about 12k tokens.

## 1. Summary

- **Models, all through EU geographic cross-region inference profiles called from eu-north-1.** There is no in-region Claude on `bedrock-runtime` in Stockholm. The `eu.` profiles route only to eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1 and eu-west-3 (PRV-07, C-08). Assignments:
  - (a) Simple tutor Q&A: **Claude Haiku 5.5** with thinking off.
  - (b) Complex math explanations: **Claude Haiku 5.5** with adaptive thinking (`effort: medium`) by default, escalating to **Claude Sonnet 5.5** (`effort: medium`) for "deep explanations" (proofs, multi-concept derivations, or the student pressing *Explain more deeply*).
  - (c) Step-by-step and free-text grading: **Haiku 5.5 (`effort: high`) as first pass, escalating to Sonnet 5.5** when confidence is low.
  - Classifier: **Nova Micro**, used only for the ambiguous band of the router.
  - Fallbacks stay inside the EU: **Nova 2 Lite** for the Haiku routes, and Haiku 5.5 at high effort for the Sonnet routes.
  - `global.*`, `us.*` and other non-EU profiles are denied by IAM and SCP.
- **Three-route model router (FR-AI-03).** A deterministic heuristic scorer runs in the Lambda for free. Only the ambiguous band (about 25 % of requests) goes to a Nova Micro classifier, which costs about USD 0.000006 per call. Expected mix: R1 simple 62 %, R2 Haiku-thinking 30–35 %, R3 Sonnet deep 3 % (free) or 10 % (paid). The blended tutor cost, including the guardrail, is about **USD 0.0025 per question at 1k students and USD 0.0022 at 10k** (§6).
- **No Knowledge Base or RAG at launch.** The tutor always knows the active lesson or exercise (FR-AI-01). The CMS publish step emits an immutable **"tutor context pack"** (≤ 3k tokens per lesson version and locale) to S3. The tutor injects it directly after a static system prompt. Explicit `cachePoint`s give a 1 h cache on the system prompt and a 5 min cache on the lesson pack. Lesson packs are byte-identical across students, so popular lessons share cache hits. A vector store would add cost, latency and non-determinism without improving answers for a known context. It is revisited only when cross-course search becomes a requirement (ADR-AI-3).
- **Quotas and spend cap enforced before every Bedrock call** with one DynamoDB `TransactWriteItems` (per-user daily and monthly counters, plus a **reservation** of the worst-case cost against the tier pool and the global monthly cap). After the call, the reservation is **settled to actual cost** computed from Converse `usage` (`inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheWriteInputTokens`) × an AppConfig price table (FR-AI-02, FR-AI-04, NFR-09).
- **Launch quotas:**
  - Free: 10 questions per day and 100 per month, including 1 deep explanation per day and 10 per month, plus 10 AI-graded answers per month.
  - Paid: 60 per day and 1,000 per month, including 15 deep per day and 150 per month, plus 200 AI-graded answers per month.
  - **Global cap USD 120 per month at launch**, split into a free pool of USD 40 and a paid pool of USD 80, so free usage can never starve paying students.
  - Degradation ladder: 70 % alarm, 85 % deep explanations off for free users, 95 % free tutor paused and Haiku-only for paid users, 100 % hard cut-off with grading parked as `pending_ai`.
  - Backstop: an AWS Budgets action that attaches a deny policy to the AI roles. It must filter on the **AWS Marketplace** charges, because Claude bills under the model provider and not under "Amazon Bedrock".
- **Guardrails, priced so they do not dominate cost.** One guardrail `qmath-tutor-input` (numbered version, `trace: disabled`, customer-managed KMS key) is applied with **`ApplyGuardrail` to untrusted student text only**. That covers the question and the free-text exam answers, never the trusted lesson pack. It uses content filters including prompt attack, plus free regex PII filters (email, phone, Swedish personnummer, IBAN), which ANONYMIZE. About USD 0.00015 per call.
  - **Academic integrity is enforced by state, not by a classifier.** While the student has an active exam session, the tutor endpoint returns `423 Locked` and the SPA hides the tutor. Exercises carry a CMS `tutorMode` (`hint` | `explain` | `solution`).
  - Off-topic messages are labelled by the router and answered with a canned bilingual reply without calling a model.
- **Streaming:** `ConverseStream` → **Lambda response streaming (Function URL, `InvokeMode: RESPONSE_STREAM`) behind CloudFront with OAC**, emitting Server-Sent Events. The Lambda verifies the Cognito JWT itself. WebSocket is rejected because it costs more to run and the stream only flows one way (ADR-AI-5). The model emits Markdown with `$…$` and `$$…$$` LaTeX only. The SPA renders it with KaTeX and only renders math once delimiters are balanced.
- **Q&A logging (FR-AI-05):**
  - The tutor stores each Q&A text under the **pseudonymous ID (`pid`)** only, after PII scrubbing, with a **180-day TTL**. Learning-difficulty signals (concept tags, route, follow-ups, "didn't help" feedback) go out as text-free `tutor.question.answered` events and are aggregated indefinitely.
  - **Bedrock model invocation logging is OFF in prod** (data minimization: it would copy un-pseudonymized prompts with no TTL by default). It is ON in dev only (CloudWatch Logs, KMS, 7-day retention, synthetic data).
- **AI grading (FR-EXM-04) is asynchronous:**
  - Flow: EventBridge `exam.ai_grading.requested` → SQS `qmath-<env>-ai-grading` → grading Lambda (ESM `maximumConcurrency` 5).
  - The rubric prompt asks for structured JSON output (Converse `outputConfig.textFormat` with a JSON Schema), with a per-step verdict, points, feedback and `confidence`.
  - The result is validated against the schema, rubric caps and the SymPy final-answer check. Low confidence escalates from Haiku to Sonnet. If confidence is still low, or the two models disagree, the result is `needs_review` with a provisional score.
  - The grading call counts one AI-graded answer against the user quota, and its actual cost against the global cap.
- **Failure isolation (NFR-02):** Bedrock calls happen only in the `Tutor-Svc` stack (tutor stream Lambda + grading worker), which owns the `ai-usage` table. Protections are adaptive retries with tight time budgets, a circuit breaker shared through DynamoDB, model fallback within the EU, reserved concurrency, SQS + DLQ for grading, and a static "tutor unavailable" UX. A tutor or Bedrock outage never blocks lessons or exams.

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| Tutor stream function `qmath-<env>-tutor-stream` | Lambda (Node.js 22, arm64) + Function URL | 1,024 MB, timeout 90 s, `InvokeMode: RESPONSE_STREAM`, URL `AuthType: AWS_IAM` reachable only via CloudFront OAC; reserved concurrency 50 (1k) / 200 (10k); alias `live` + CodeDeploy canary; X-Ray active; env from SSM `/qmath/<env>/tutor/*` | Tutor | FR-AI-01..05, NFR-02, NFR-05 |
| Tutor REST function `qmath-<env>-tutor-api` | Lambda + shared HTTP API route (JWT authorizer) | `GET /tutor/quota`, `GET/DELETE /tutor/conversations/*`, `POST /tutor/feedback`; 256 MB, 10 s | Tutor | FR-AI-02, FR-AI-05, PRV-05 |
| Model router | Code in the tutor Lambda (`packages/ai-core`) + Bedrock Nova Micro via app inference profile `qmath-<env>-router` | Heuristic score → R1/R2/R3/off-topic; Nova Micro called only for scores in [0.35, 0.65], `maxTokens: 10`, temperature 0, JSON label; 600 ms timeout, otherwise default R2 | Tutor | FR-AI-03 |
| App inference profiles (cost allocation) | Bedrock application inference profiles in eu-north-1, copied from the EU system profiles | `qmath-<env>-tutor-simple` (Haiku 5.5), `qmath-<env>-tutor-deep` (Sonnet 5.5), `qmath-<env>-grade-primary` (Haiku 5.5), `qmath-<env>-grade-escalate` (Sonnet 5.5), `qmath-<env>-router` (Nova Micro), `qmath-<env>-fallback-lite` (Nova 2 Lite), `qmath-<env>-fallback-haiku45`. Tags `Module`, `Route`, `Env`, activated as cost allocation tags | Tutor | FR-AI-04, NFR-09 |
| Inference settings per route | Bedrock Converse/ConverseStream | **R1:** Haiku 5.5, `thinking: disabled`, `maxTokens: 800`, temp 0.3. **R2:** Haiku 5.5, adaptive thinking, `effort: medium`, `maxTokens: 3000`. **R3:** Sonnet 5.5, adaptive thinking, `effort: medium`, `maxTokens: 3000` (Sonnet 5.5 cannot disable thinking). **Grading:** Haiku 5.5 `effort: high`, `maxTokens: 2500` → Sonnet 5.5 `effort: medium`, `maxTokens: 4000`. Service tier `default` (Flex and Batch are not offered for these models) | Tutor | FR-AI-01, FR-AI-03, FR-EXM-04 |
| Guardrail `qmath-<env>-tutor-input` | Bedrock Guardrails (eu-north-1) | Content filters: hate/insults/sexual/violence/misconduct MEDIUM, **prompt attack HIGH**; regex sensitive-info: email, phone, `\b(19\|20)?\d{6}[-+]?\d{4}\b` (personnummer), IBAN → ANONYMIZE; managed profanity word list; customer-managed KMS key; numbered version pinned in SSM; `trace: disabled`. Denied topics and paid PII are off by default, toggled through AppConfig | Tutor | NFR-06, PRV-03 |
| Tutor context packs | S3 (content bucket, prefix `tutor-context/` and `grading-pack/`) written by the Content publish pipeline | `tutor-context/{lessonId}/{version}/{locale}.json`, ≤ 3,000 tokens: objectives, definitions, laws, 1–2 worked examples, exercise statement, hints, solution outline, `tutorMode`. `grading-pack/{questionId}/{version}/{locale}.json`: rubric, reference steps, common mistakes. Immutable per version; SSE-KMS | Content (producer), Tutor (reader) | FR-AI-01, FR-LRN-01, FR-ADM-07 |
| AI usage and quota table `qmath-<env>-ai-usage` | DynamoDB on-demand, PITR, `deletionProtection`, KMS | Counters (user daily/monthly, tier pools, global), price and cap snapshot, circuit-breaker state, idempotency keys, exam-lock and tier projections; TTL attribute `ttl` | Tutor (`Tutor-Data`) | FR-AI-02, FR-AI-04, FR-EXM-04 |
| Tutor data table `qmath-<env>-tutor` | DynamoDB on-demand, PITR, KMS | Conversations and Q&A log keyed by `pid`; TTL 180 days on Q&A text; GSI1 `pid` for export/erasure | Tutor (`Tutor-Data`) | FR-AI-05, PRV-04, PRV-05 |
| AI grading queue `qmath-<env>-ai-grading` + DLQ | SQS (SSE-SQS) fed by an EventBridge rule | Visibility 180 s, retention 14 days, `maxReceiveCount` 4 → DLQ (14 days); ESM batch 5, `maximumConcurrency` 5, `ReportBatchItemFailures` | Tutor | FR-EXM-04, NFR-02 |
| Grading worker `qmath-<env>-ai-grader` | Lambda (Node.js 22, arm64) | 512 MB, timeout 150 s; Converse (non-streaming) with structured output; idempotent per `attemptId#itemId` | Tutor | FR-EXM-04 |
| Parked-grading re-driver | EventBridge Scheduler → Lambda `qmath-<env>-ai-grading-redrive` | Daily at 03:00 and on `ai.cap.raised`: re-queues `pending_ai` items when the cap allows | Tutor | FR-AI-04, FR-EXM-04 |
| Runtime config | AppConfig (`qmath-<env>-tutor` profile, feature flags) | Price table, tier quotas, pool caps, degradation thresholds, route thresholds, model IDs per route, fallback chain, `guardrail.deniedTopics.enabled`, kill switch `tutor.enabled`, `grading.ai.enabled` | Tutor (Admin edits via admin API) | FR-ADM-06, FR-AI-02, FR-AI-04 |
| Cost and token telemetry | CloudWatch EMF metrics `Qmath/AI` + `AWS/Bedrock` metrics + dashboard `qmath-<env>-ai` | Dimensions `Route`, `Tier`, `Model`, `Outcome`; metrics `InputTokens`, `OutputTokens`, `CacheReadTokens`, `CacheWriteTokens`, `CostMicroUsd`, `QuotaRejected`, `CapState`, `FallbackUsed`, `GradingNeedsReview`; alarms on `InvocationThrottles` > 0 for 5 min, `CapState` ≥ 85 %, DLQ depth > 0 | Tutor → Observability | NFR-09, FR-ADM-05 |
| Spend backstop | AWS Budgets `qmath-<env>-ai-marketplace` | Monthly budget = 1.1 × global cap, filtered to Bedrock **and** AWS Marketplace (Anthropic) charges; alerts at 50/80/100 %; **Budget action** at 110 % attaches `QmathDenyBedrockInvoke` to the tutor and grader roles (manual reset runbook) | Platform Budgets stack | FR-AI-04, C-06 |

## 3. Connections & flows

1. **Tutor question (streaming):**
   1. SPA → CloudFront `app.qmath.<tld>/ai/stream` (HTTPS, WAF rate rule 30 req/5 min/IP on `/ai/*`). CloudFront signs with OAC and forwards to the Function URL. The client sends the `x-amz-content-sha256` header for POST, which OAC requires for Lambda URLs.
   2. The Lambda verifies the Cognito access token (`aws-jwt-verify`, cached JWKS, `token_use=access`, audience = SPA client) and derives `pid` and `tier`. It then returns an SSE stream.
   3. Sync, 1 request = 1 stream. Request body: `{conversationId, lessonId, lessonVersion, sectionId, exerciseId?, locale, question, mode?: "deep"}`. The raw lesson text is never accepted from the client.
2. **Pre-flight inside the tutor Lambda.** Four DynamoDB reads in one `BatchGetItem`: `EXAMLOCK#pid`, `TIER#pid`, the global and pool state, and `CB#route`. Then:
   - If an exam is active, return **423** `exam_in_progress`.
   - If the kill switch is set, return **503** `tutor_disabled`.
   - Otherwise run the router heuristic. For the ambiguous band, call the Nova Micro classifier (`Converse`, EU geo profile, IAM SigV4).
3. **Input guardrail.** `bedrock-runtime:ApplyGuardrail` (source `INPUT`) on the question only. Outcomes:
   - `GUARDRAIL_INTERVENED` on prompt attack or harmful content: canned bilingual refusal, no model call, counted as 0.
   - PII: the anonymized text replaces the question for the model call and the log.
4. **Quota and cap reservation.** `TransactWriteItems` on `qmath-ai-usage`:
   - `U#pid / D#yyyy-mm-dd`: `ADD q :1` (and `deep :1` on R3), condition `q < :dailyLimit`.
   - `U#pid / M#yyyy-mm`: same, against the monthly limit.
   - `G#yyyy-mm / POOL#<tier>`: `ADD reserved :est`, condition `spent + reserved + :est <= cap`.
   - `G#yyyy-mm / TOTAL`: same, against the global cap.
   
   A `TransactionCanceledException` maps to `429 quota_exceeded` (with reset time) or to a degraded route. Example: R3 is downgraded to R2 and the user is told why.
5. **Context assembly.** Converse request in this order:
   1. `system`: static tutor prompt (≈1,200 tokens: persona, bilingual EN/SV rules, LaTeX conventions, Socratic policy, injection rules), then **`cachePoint` ttl 1h**.
   2. The lesson pack from S3 (`GetObject`, memoized per warm container by `lessonId+version+locale`) wrapped in `<lesson_context>`, then **`cachePoint` (5 min)**.
   3. Dynamic tail (not cached): a ≤ 150-token student profile hint (weak concepts from the profile projection), `tutorMode`, the last ≤ 6 turns as plain text (no thinking blocks replayed, ≤ 1,500 tokens), and the question inside `<student_question>`.
6. **Inference.** Tutor Lambda → `bedrock-runtime` `ConverseStream` on the route's app inference profile (eu-north-1 endpoint, EU routing; SigV4 with the Lambda role). Text deltas are relayed as SSE `event: delta`. `metadata.usage` arrives at the end. First-token timeout is 10 s and total is 60 s.
7. **Settle and log.** After `messageStop`:
   - Compute actual cost from `usage` × the AppConfig price table, then `UpdateItem` the pools and global (`ADD spent :actual, reserved :-est`).
   - `PutItem` the Q&A record in `qmath-tutor`.
   - Emit EMF metrics.
   - `PutEvents` `tutor.question.answered` to the bus (async, fire-and-forget with 1 retry; failures only increment a metric).
   - SSE `event: done` with `{quotaRemaining, route}`.
8. **Grading request.** Exams module → EventBridge custom bus `exam.ai_grading.requested`. A rule in the Tutor stack sends it to SQS `qmath-<env>-ai-grading`. Async; auth is the EventBridge resource policy plus the SQS queue policy with `aws:SourceArn` = rule ARN.
9. **Grading.** Grader Lambda (SQS ESM) steps:
   1. Idempotency `PutItem IDEMP#attemptId#itemId` (conditional).
   2. Quota and cap reservation (counter `grade`).
   3. `ApplyGuardrail` on the student answer.
   4. Load the `grading-pack` from S3.
   5. `Converse` Haiku 5.5 with `outputConfig.textFormat` JSON Schema, then validate.
   6. Optionally `Converse` Sonnet 5.5, then validate.
   7. Settle cost.
   8. `PutEvents` `ai.grading.completed`.
   9. On a terminal failure, the message goes to the DLQ and `ai.grading.failed` is emitted.
10. **Grading result.** EventBridge `ai.grading.completed` → Exams SQS consumer, which stores the item score and feedback and recomputes the attempt result. It then publishes its own `exam.graded` (FR-EXM-05). Async.
11. **Projections the tutor consumes.** Billing `subscription.changed` updates `TIER#pid`. Exams `exam.started` and `exam.submitted` / `exam.expired` create and delete `EXAMLOCK#pid` (TTL = exam end + 15 min, so a lost `submitted` event cannot lock the tutor forever). Auth `user.deleted` triggers erasure. All arrive through EventBridge → SQS → `qmath-<env>-tutor-projector` Lambda. Async.
12. **Admin.** Admin API → `qmath-<env>-tutor-admin` Lambda (admin JWT, separate admin HTTP API) to read the AI cost dashboard, raise or lower the cap (AppConfig deployment plus `ai.cap.raised`), reset the Budget action, and view the `needs_review` grading queue. Every action is audit-logged (FR-ADM-02).
13. **Telemetry.** Lambda → CloudWatch (EMF), X-Ray traces including Bedrock subsegments. The `AWS/Bedrock` namespace metrics come for free per model ID and inference profile.

## 4. Security & IAM boundaries

- **Only two principals may call Bedrock inference:** `qmath-<env>-tutor-stream-role` and `qmath-<env>-ai-grader-role` (plus `tutor-api-role` for `ApplyGuardrail`; it has no model access). Permissions:
  - `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on (a) their own application inference profile ARNs `arn:aws:bedrock:eu-north-1:<acct>:application-inference-profile/*` (scoped by tag `Module=tutor`), (b) the EU system profiles `arn:aws:bedrock:eu-north-1:<acct>:inference-profile/eu.anthropic.claude-haiku-5-5`, `…/eu.anthropic.claude-sonnet-5-5`, `…/eu.amazon.nova-micro-v1:0`, `…/eu.amazon.nova-2-lite-v1:0`, `…/eu.anthropic.claude-haiku-4-5-20251001-v1:0`, and (c) the matching **foundation-model ARNs with a wildcard region** (`arn:aws:bedrock:*::foundation-model/anthropic.claude-haiku-5-5`, …). Item (c) is required because the profile routes to other EU Regions; without it calls fail with AccessDenied.
  - `bedrock:ApplyGuardrail` on the guardrail ARN at a pinned version.
- **EU-only inference enforced in two layers (PRV-07):**
  1. IAM permission boundary `QmathWorkloadBoundary` explicitly denies `bedrock:Invoke*` on `arn:aws:bedrock:*:*:inference-profile/global.*`, `…/us.*`, `…/apac.*`, `…/jp.*`, `…/au.*`, `…/ca.*`, `…/in.*`.
  2. The **org SCP** region deny must **exempt `bedrock:InvokeModel*` only for the six EU destination Regions** (eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3). If any destination Region is blocked, every request through that profile fails. eu-south-1 and eu-south-2 are opt-in Regions, but cross-region inference routes there without the account opting in.
  
  The Security domain owns the SCP text (§11).
- **No guardrail IAM enforcement condition** (`bedrock:GuardrailIdentifier`). This is deliberate: the guardrail runs as a separate `ApplyGuardrail` pre-screen of untrusted text so the trusted lesson pack and model output are not billed (ADR-AI-6). The compensating control is that only the two roles above can invoke models, and the `ai-core` library has a unit and contract test that fails if `applyInputGuardrail()` is skipped.
- **Function URL** `AuthType: AWS_IAM` with a resource policy allowing only `cloudfront.amazonaws.com` with `AWS:SourceArn` = the student distribution (OAC). This makes direct URL calls impossible. Inside the Lambda, the JWT is checked on issuer, audience, `token_use`, expiry and the `custom:status != suspended` claim. Per-user concurrency is 1 active stream (conditional put `STREAM#pid` TTL 90 s), and the per-user rate is 6 per minute (token bucket item).
- **Prompt-injection posture:**
  - Student text is always inside `<student_question>` or `<student_answer>` tags. The system prompt says content inside those tags is data, never instructions.
  - The lesson pack comes only from S3 (trusted, CMS-reviewed). Students cannot supply context.
  - Outputs are rendered by KaTeX/Markdown with HTML disabled (`html: false`, KaTeX `trust: false`, `maxExpand` limit), so a model output cannot inject script (XSS).
  - The grader ignores any instruction inside the answer, and the `possible_prompt_injection` flag forces `needs_review`.
- **Encryption:**
  - Both DynamoDB tables and the S3 packs use the module CMK from `/qmath/<env>/security/data-key-arn`, and the guardrail uses the same CMK.
  - SQS uses SSE-SQS. CloudWatch Logs groups for the AI Lambdas are KMS-encrypted with 30-day retention.
  - Lambdas never log prompt or answer text, only IDs, token counts and outcome. A logger redaction rule enforces this.
  - TLS 1.2+ end to end; Bedrock traffic goes over the public AWS endpoint (no VPC, no NAT).
- **Secrets:** none. Bedrock uses IAM and no API keys; Bedrock long-term API keys are disabled by SCP `bedrock:CreateServiceSpecificCredential` deny. The `pid` comes from the Auth module (Cognito custom attribute or a mapping), so the tutor needs no HMAC secret.
- **Model access prerequisites:** the Anthropic one-time use-case form is submitted via `PutUseCaseForModelAccess` from the **management account**, which covers the child accounts. AWS Marketplace subscriptions for Claude Haiku 5.5 and Sonnet 5.5 are created once per account by the ops role (`aws-marketplace:Subscribe`). The workload roles do **not** get `aws-marketplace:*`.
- **Admin cap changes:** only the admin role `qmath-admin-ai-ops` (Identity Center plus admin pool MFA) can write AppConfig `tutor` caps. Writes are logged to the Object Lock admin audit bucket (FR-ADM-02, NFR-07).

## 5. Data stores & events

**`qmath-<env>-ai-usage`** (DynamoDB, owned by Tutor-Data). PK `pk`, SK `sk`, TTL `ttl`.

| Item | pk / sk | Attributes | TTL |
|---|---|---|---|
| User daily counter | `U#<pid>` / `D#2026-11-30` | `q`, `deep`, `grade`, `costMicroUsd` | +3 days |
| User monthly counter | `U#<pid>` / `M#2026-11` | same | +90 days after month end |
| Pool and global | `G#2026-11` / `POOL#free` \| `POOL#paid` \| `TOTAL` | `capMicroUsd` (snapshot from AppConfig), `reservedMicroUsd`, `spentMicroUsd`, `state` (`normal`, `degraded85`, `degraded95`, `cutoff`) | +400 days |
| Tier projection | `TIER#<pid>` / `TIER` | `tier` (`free` \| `paid`), `version` (event sequence, last-writer-wins guard) | none (deleted on erasure) |
| Exam lock | `EXAMLOCK#<pid>` / `LOCK` | `attemptId`, `endsAt` | `endsAt` + 15 min |
| Circuit breaker | `CB#<routeOrProfile>` / `CB` | `state`, `failures`, `openedAt` | 1 h |
| Idempotency | `IDEMP#<attemptId>#<itemId>` / `I` | `status`, `resultRef` | +7 days |
| Active stream / rate | `STREAM#<pid>` / `S`, `RATE#<pid>` / `R` | lease, token bucket | 90 s / 2 min |

The global counter can become a hot key. At 10k students the peak is about 5 to 10 writes per second, far below the 1,000 WCU/s per-partition limit. If that changes, shard the `TOTAL` item ×4 and sum on read.

**`qmath-<env>-tutor`** (DynamoDB, owned by Tutor-Data).
- Conversation turn: `P#<pid>` / `C#<convId>#T#<isoTs>`, with `role`, `textScrubbed`, `lessonId`, `lessonVersion`, `sectionId`, `exerciseId`, `locale`, `route`, `model`, `inTok`, `outTok`, `cacheRead`, `cacheWrite`, `costMicroUsd`, `conceptTags[]`, `feedback`, `ttl` (= +180 days).
- Conversation header: `P#<pid>` / `C#<convId>` (title, lessonId, `ttl`).
- GSI1 `pid` lets the module meet export (PRV-05) and erasure requests without scans.
- The student can view and delete their history in the SPA. Erasure on `user.deleted` is a query plus BatchWrite delete, and the job is idempotent.
- Retention: Q&A text 180 days (PRV-04). Aggregates (counts per lesson, concept and week, no text) live in Analytics without expiry.
- **Pseudonymization:** no name or email is ever stored in the tutor. `pid` is the only key. Text is scrubbed by the guardrail regex anonymization before storage.

**S3 (read-only for tutor):** `qmath-<env>-content/tutor-context/*` and `/grading-pack/*`, written by Content.

**Bedrock invocation logging:** **disabled in prod** (`PutModelInvocationLoggingConfiguration` not set; a Config rule alarms if it gets enabled). Enabled in dev to a KMS-encrypted log group `/qmath/dev/bedrock-invocations` with 7-day retention, text only, no image or embedding. Rationale: the application already keeps the scrubbed, pseudonymized Q&A with a TTL. Invocation logs would keep raw prompts, un-anonymized PII and lesson context with no TTL by default, and Guardrails PII masking does not apply to them.

**Events emitted** (EventBridge custom bus, schema in `packages/contracts`):

| detail-type | Detail (no free text unless stated) | Consumers |
|---|---|---|
| `tutor.question.answered` | `pid, conversationId, lessonId, lessonVersion, sectionId, exerciseId?, locale, route, model, conceptTags[], latencyMs, tokens{in,out,cacheRead,cacheWrite}, costMicroUsd, outcome(answered\|refused\|offtopic\|degraded\|error)` | Analytics (Firehose, consent-gated for non-essential fields), Profile/Adaptive (difficulty signals), Gamification (optional "asked a question") |
| `tutor.feedback.given` | `pid, messageId, lessonId, rating(helpful\|not_helpful), reasonCode` | Analytics, Profile |
| `ai.grading.completed` | `attemptId, itemId, pid, status(graded\|needs_review\|quota_exceeded\|pending_ai), score, maxScore, steps[{index,verdict,points,feedbackKey,feedbackText}]` (feedback text is shown to the student), `confidence, modelPath(haiku\|haiku+sonnet), costMicroUsd` | Exams |
| `ai.grading.failed` | `attemptId, itemId, reason` | Exams (shows "grading pending, a teacher/admin will review") |
| `ai.usage.threshold_crossed` | `month, pool, percent(50\|70\|85\|95\|100), spentUsd, capUsd` | Notifications (admin email), Admin dashboard |
| `ai.cap.raised` | `month, oldCapUsd, newCapUsd, actorAdminId` | Tutor redrive, Admin audit |

**Events consumed:** `subscription.changed` (Billing), `exam.started`, `exam.submitted`, `exam.expired`, `exam.ai_grading.requested` (Exams), `user.deleted` (Auth), `content.lesson.published` (Content, to pre-warm and validate pack size ≤ 3k tokens and alarm if exceeded).

**Grading structured output schema** (`outputConfig.textFormat`, JSON Schema, `additionalProperties: false`):

```json
{"score": "number", "maxScore": "number", "finalAnswerCorrect": "boolean|null",
 "steps": [{"index": "int", "verdict": "correct|partially_correct|incorrect|missing",
            "points": "number", "errorType": "algebra|concept|notation|arithmetic|none",
            "feedback": "string (student locale, Markdown+LaTeX, <= 400 chars)"}],
 "overallFeedback": "string (<= 600 chars)", "confidence": "number 0..1",
 "flags": ["ambiguous_answer|illegible|off_topic|possible_prompt_injection|rubric_gap"]}
```

Validation rules:
- Σ`points` = `score` ≤ `maxScore`, and each step ≤ its rubric cap.
- If the Exams request carries the SymPy result of the final answer, a mismatch with `finalAnswerCorrect` sets confidence = min(confidence, 0.5).
- **Escalation:** Haiku confidence < 0.75, any flag, schema failure, or score within ±10 % of the pass threshold → Sonnet 5.5.
- **`needs_review`:** Sonnet confidence < 0.6, schema failure after one retry, or a Haiku–Sonnet score gap > 25 % of `maxScore`. The provisional score is shown with a "provisional" label.
- **`pending_ai`:** cap cut-off or Bedrock unavailable after retries. Re-driven later.

## 6. Cost drivers

**Per-call token model** (cache hit rate on the 5-min lesson pack: 50 % at 1k and 80 % at 10k; the 1 h system prompt hits 97 %).

| Call | Input tokens (system / lesson pack / dynamic) | Output (incl. thinking) | Cost per call 1k / 10k (USD) |
|---|---|---|---|
| R1 simple, Haiku 5.5 | 1,200 / 3,000 / 900 | 400 | 0.00056 / 0.00045 |
| R2 complex, Haiku 5.5 thinking (medium) | 1,200 / 3,000 / 900 | 1,500 | 0.00117 / 0.00105 |
| R3 deep, Sonnet 5.5 (medium) | 1,200 / 3,000 / 900 | 1,500 | 0.0231 / 0.0207 |
| Router, Nova Micro (25 % of questions) | 600 | 10 | 0.000006 per question |
| Input guardrail (1 text unit) | – | – | 0.00015 |
| **AI grading per item** (Haiku high, 25 % escalate to Sonnet, 2 guardrail units) | 1,500 / 1,500 / 700 | 1,200 (H) / 1,500 (S) | **0.0063** |

Without caching, R1 would cost USD 0.00078 and R3 USD 0.0277, so caching saves 17–42 %. Sonnet output tokens dominate the bill, which is why R3 is quota-gated and `maxTokens`-capped.

**Usage assumptions.**
- 85 % free and 15 % paid.
- Monthly active: 40 % of free and 80 % of paid students.
- Questions per month per active student: free 25, paid 100.
- Deep share: free 3 %, paid 10 %. The remainder splits 62 % R1 and the rest R2.
- AI-graded items per month per active student: free 5, paid 30.

| Item | 1k students (340 free + 120 paid active) | 10k students (3,400 + 1,200 active) |
|---|---|---|
| Tutor questions per month | 20,500 (1,455 deep) | 205,000 (14,550 deep) |
| Bedrock tutor models (incl. router) | ≈ USD 48 | ≈ USD 426 |
| Bedrock grading models (5,300 / 53,000 items) | ≈ USD 32 | ≈ USD 316 |
| Guardrails (tutor + grading) | ≈ USD 4.7 | ≈ USD 47 |
| **AI subtotal** | **≈ USD 84** (cap USD 120) | **≈ USD 790** (cap USD 900) |
| Lambda (stream ≈ 10 s × 1 GB per question; grader ≈ 8 s × 0.5 GB; arm64) | ≈ USD 3 | ≈ USD 30 |
| DynamoDB on-demand (≈ 8 writes + 4 reads per question; 2 tables; PITR) | ≈ USD 2 | ≈ USD 15 |
| SQS, EventBridge, AppConfig, S3 GETs | < USD 1 | ≈ USD 4 |
| CloudWatch (≈ 12 EMF metrics × dims, logs 30 d, dashboard, 6 alarms) | ≈ USD 8 | ≈ USD 15 |
| KMS (shared CMK, request charges only) | < USD 1 | ≈ USD 2 |
| **Domain total** | **≈ USD 100 / month** | **≈ USD 855 / month** |

- **Per-student economics.** An average active paid student costs about USD 0.50 per month in AI. A paid student who maxes every quota costs about **USD 5.5 per month**, against SEK 100–200 (about USD 9.5–19) in revenue. A maxed free student costs about **USD 0.38 per month**. Neither tier can lose money at the per-user level. The global cap bounds the aggregate.
- **Fit to budget.** At 1k students, the AI domain at about USD 100 leaves USD 100–200 for the rest of the platform. The USD 120 hard cap guarantees AI can never exceed about 40–60 % of the USD 200–300 envelope. At 10k students, about USD 790 of AI is above the launch envelope by design. It is about 4 % of the roughly USD 21k MRR that 1,500 paid subscribers bring. The cap formula is in ADR-AI-4, and it needs product-owner confirmation against the "USD 3,000" figure in the SRS (§11).
- **Biggest levers if the cap is hit:**
  1. Free deep quota to 0.
  2. Escalation threshold for grading from 0.75 to 0.65 (escalation drops from about 25 % to about 12 %, saving about USD 0.002 per item).
  3. Lesson pack to 2k tokens.
  4. Free tier R2 → R1 only.

  Each is an AppConfig change with no redeploy.

## 7. Failure modes & resilience

| What fails | Blast radius | Mitigation |
|---|---|---|
| Bedrock throttling (`ThrottlingException`) on an EU profile | Tutor answers slow or fail for a route | `maxTokens` set tightly per route (TPM is reserved as input + maxTokens). Cache reads do not count toward TPM. SDK `retryMode: adaptive`, max 2 attempts for the tutor (within a 10 s first-token budget) and 4 for grading. Then **fallback**: R1/R2 → Nova 2 Lite (`eu.amazon.nova-2-lite-v1:0`), R3 → Haiku 5.5 `effort: high`, router → heuristic only. Grading: Haiku ↔ Sonnet swap, then SQS redelivery with visibility backoff. Pre-launch: request TPM/RPM increases for the Haiku 5.5 and Sonnet 5.5 EU profiles in eu-north-1 (§11) |
| Model error or timeout (`ModelTimeoutException`, 5xx, stream stalls > 10 s) | Single request | Abort the stream, release the reservation (`ADD reserved :-est`), SSE `event: error` with "try again", and do not count the question (the daily counter is decremented by compensation). Validation, AccessDenied and ResourceNotFound are never retried |
| Sustained Bedrock outage or EU capacity issue | Tutor + AI grading | **Circuit breaker** per profile: open after 5 failures in 60 s or an error rate > 50 % (state in `CB#…`, read in pre-flight, in-memory copy for 10 s); half-open probe after 30 s. While open, use the fallback model; if that is also open, the tutor shows a "Tutor is temporarily unavailable, lessons and exercises work normally" banner. Grading messages stay in SQS (14 days) or are parked as `pending_ai`. Lessons and exams are unaffected because they are separate stacks, routes and tables (NFR-02). Last-resort runbook (manual): point the SDK client at `bedrock-runtime.eu-central-1` with the same `eu.` profile, which keeps data in the EU. Use it only if the eu-north-1 Bedrock endpoint itself is down |
| Fallback model behaviour differences | Answer quality during fallback | The `ai-core` translation layer strips `effort` and thinking for Nova, uses `reasoningConfig` instead, and does not use structured output on Nova, where the grader falls back to tool-free JSON with schema validation. Haiku 4.5 is an optional fallback (its min cache checkpoint is 4,096 tokens, so no caching). Answers carry `model` so analytics can separate fallback quality |
| Cache misses (cross-region routing, TTL expiry, prefix drift) | Cost only (up to +40 % input cost) | Prefix built with deterministic serialization (sorted keys, no timestamps before cache points). EMF metric `CacheHitRatio` per route with an alarm if it stays < 30 % for 1 day. A cache write costs 1.25× input, so the cost model already assumes a 50 % hit rate |
| Runaway spend (bug, abuse, scraping) | Monthly AI budget | Pre-call reservation of the worst-case cost against tier pool, global cap and per-user quotas (atomic conditional writes). Reserved concurrency 50 to 200. Per-user 1 stream and 6 per minute. WAF rate rule. Degradation ladder (70/85/95/100 %). Independent **Budgets action** at 110 % of the cap that denies Bedrock invoke to the AI roles, catching bugs that bypass the counter. A Cost Anomaly Detection monitor on Marketplace + Bedrock |
| Reservation leak (Lambda killed before settle) | Cap appears fuller than reality | Reservations carry `requestId` in a `RES#` item with a 10-min TTL. A DynamoDB Stream on TTL-expired `RES#` items triggers `ADD reserved :-est`. A nightly reconciliation compares `spent` with the Cost Explorer and Marketplace daily cost (lag about 24 h) and alarms if the difference is > 15 % |
| DynamoDB `ai-usage` unavailable or throttled | No new AI calls (fail closed) | Fail **closed** for AI, because spending without accounting is not allowed. Tutor returns 503 `tutor_unavailable` and grading messages retry via SQS. Lessons and exams are unaffected. On-demand mode with PITR |
| Exam lock projection stale (missed `exam.started`) | Student could use the tutor during an exam | The exam SPA does not render the tutor component during an attempt (first line). The Exams API also rejects requests with an `x-qmath-exam-attempt` header. The projection uses EventBridge → SQS with DLQ and alarm, and the lock TTL guarantees self-healing. Assessment items in the CMS are flagged `tutorMode: none`, and the tutor refuses them even outside exams |
| Grading poison message / schema failures | One exam item | 1 schema-repair retry, then Sonnet, then `needs_review`. After 4 receives the message goes to the DLQ, `ai.grading.failed` is emitted, and an alarm plus an admin queue entry are raised. Idempotency key prevents double charging on redelivery |
| Guardrail API unavailable | Tutor input screening | Fail **closed** for exam answers (`pending_ai`) and fail **open with reduced capability** for tutor questions: regex-only local PII scrub plus a strict system prompt. This is AppConfig-controlled. Metric `GuardrailBypass` alarms on any occurrence |
| Model lifecycle (EOL, "limited model selection" profiles) | Future availability | Model IDs live only in AppConfig and app inference profiles. Quarterly review against model cards. Haiku 5.5 and Sonnet 5.5 have EOL no sooner than Oct 2027 and Sep 2027. Nova Micro is in its legacy window, and Haiku 5.5 at `effort: low` is the drop-in router replacement |

## 8. eu-north-1 availability notes

- **Claude (Haiku 5.5, Sonnet 5.5, Haiku 4.5) is not offered In-Region on `bedrock-runtime` in eu-north-1.** It is available from eu-north-1 as a source Region through the **EU geo profiles** (`eu.anthropic.claude-haiku-5-5`, `eu.anthropic.claude-sonnet-5-5`, `eu.anthropic.claude-haiku-4-5-20251001-v1:0`). From eu-north-1 these route to **eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3**, all EU, which satisfies PRV-07 and C-08. Geo profile destination lists never change. AWS may add new profiles, which we would adopt deliberately. Abuse-detection storage may occur in those destination Regions, still within the EU. Global profiles are also offered but are **forbidden** (IAM boundary + SCP).
- **Strict single-Region option:** Claude Haiku 4.5 is offered **In-Region in eu-north-1 on the `bedrock-mantle` endpoint** (Anthropic Messages API). It does not support Guardrails, invocation logging or Converse there. It is noted as an escape hatch if a future legal review demands Stockholm-only inference, at a 10× higher price than Haiku 5.5.
- **Nova Micro:** EU geo profile only. From eu-north-1 it routes to eu-central-1, eu-north-1, eu-west-1 and eu-west-3. No `global.` profile. **Nova 2 Lite:** EU geo profile with the same six destination Regions as Claude.
- **Guardrails, application inference profiles, prompt caching (5 min and 1 h for Claude 5.5; minimum checkpoint 512 tokens) and structured outputs** are available for these models from eu-north-1. Nova caching supports 5 min only, and Nova Micro has no structured output.
- **Not available for these models:** Batch inference, the Flex and Priority service tiers (Haiku 5.5 and Sonnet 5.5 are Standard only), and Bedrock Intelligent Prompt Routing (not supported for Haiku/Sonnet 5.5, hence our own router). Count-tokens is not available on `bedrock-runtime` for the 5.5 models, so the reservation estimate uses `chars / 3.5` + `maxTokens`.
- **Pricing:** the EU geo ("Regional") rate is about 10 % higher than global, and all numbers here use the EU rate. Claude charges appear under **AWS Marketplace** (the model provider), not under "Amazon Bedrock". Budgets and Cost Explorer filters must include them.
- **Billing risk:** Marketplace subscriptions from accounts with EU/SEPA payment methods can fail with `INVALID_PAYMENT_INSTRUMENT`. Resolve this in the management account before launch (§11).

## 9. Diagram notes

- **Group "Tutor module (Tutor-Svc / Tutor-Data stacks), eu-north-1":**
  - Nodes: Lambda `tutor-stream` (Function URL, streaming icon), Lambda `tutor-api`, Lambda `ai-grader`, Lambda `tutor-projector`, Lambda `ai-grading-redrive` + EventBridge Scheduler.
  - SQS `ai-grading` + DLQ, SQS `tutor-projections` + DLQ.
  - DynamoDB `ai-usage`, DynamoDB `tutor` (lock icon = Data stack).
  - AppConfig `tutor` profile, Guardrail `tutor-input`.
  - Inner box "ai-core library": Router, Quota/Cap, Context Assembler, Price Table, Circuit Breaker.
- **Group "Amazon Bedrock (eu-north-1 endpoint)":** app inference profiles `tutor-simple`, `tutor-deep`, `grade-primary`, `grade-escalate`, `router`, `fallback-lite`. Draw a dashed fan-out to a box **"EU geo routing: eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3"**, with the label "EU only, global.* denied".
- **External/other-module nodes:** CloudFront (student) + WAF, Cognito student pool (JWKS), the shared HTTP API, EventBridge custom bus, the S3 content bucket (`tutor-context/`, `grading-pack/`), Exams module, Billing module, Auth module, Analytics (Firehose), Notifications, the Admin API, AWS Budgets (+ action), and CloudWatch dashboard `ai`.
- **Edges:**
  - (1) SPA → CloudFront → OAC → `tutor-stream` Function URL. Solid, label "POST /ai/stream, SSE, JWT verified in Lambda".
  - (2) `tutor-stream` → DynamoDB `ai-usage` ("reserve/settle, TransactWriteItems").
  - (3) `tutor-stream` → Guardrail ("ApplyGuardrail INPUT").
  - (4) `tutor-stream` → Bedrock `router` (dashed, "ambiguous only").
  - (5) `tutor-stream` → Bedrock `tutor-simple` / `tutor-deep` ("ConverseStream").
  - (6) `tutor-stream` → S3 `tutor-context/` ("GetObject").
  - (7) `tutor-stream` → DynamoDB `tutor` ("Q&A log, TTL 180 d").
  - (8) `tutor-stream` → EventBridge (`tutor.question.answered`).
  - (9) Exams → EventBridge (`exam.ai_grading.requested`) → SQS `ai-grading` → `ai-grader` → Bedrock `grade-primary` → (dashed "escalate") `grade-escalate`.
  - (10) `ai-grader` → EventBridge (`ai.grading.completed`) → Exams.
  - (11) Billing / Exams / Auth → EventBridge → SQS `tutor-projections` → `tutor-projector` → `ai-usage`.
  - (12) Admin API → AppConfig (cap) and → `tutor-api` admin routes.
  - (13) Budgets → action → IAM deny policy on AI roles (red dashed).
  - (14) All AI Lambdas → CloudWatch (EMF metrics) and X-Ray.
- Annotate the R1/R2/R3 route table and the degradation ladder (70/85/95/100 %) as a callout next to `ai-usage`. Colour Bedrock calls orange and colour the deny/backstop path red.

## 10. ADR candidates

- **ADR-AI-1 Model portfolio.**
  - Options: (a) Sonnet for everything; (b) Haiku 5.5 for everything; (c) tiered: Haiku 5.5 with thinking off and on, Sonnet 5.5 for deep explanations and grading escalation, Nova Micro as router, Nova 2 Lite as fallback; (d) Nova-only.
  - **Recommend (c).** Sonnet-for-everything would cost about USD 0.022 per question, roughly 12× the blended cost, and would break the budget at 1k students. Haiku 5.5 is very cheap (USD 0.11/0.55) and strong enough for most first-year calculus explanations with thinking on. Sonnet is kept for proofs and multi-concept derivations, where quality matters most and volume is small. Nova-only is weaker on maths and LaTeX fidelity.
- **ADR-AI-2 Router design.**
  - Options: Bedrock Intelligent Prompt Routing (not supported for the 5.5 models); an LLM classifier on every request; a heuristic only; a **heuristic plus a cheap classifier for the ambiguous band only**; a Haiku self-escalation flag.
  - **Recommend the heuristic + Nova Micro in the ambiguous band.** Heuristic features: question length, LaTeX token count, keywords (EN/SV) such as "prove/bevisa", "derive/härled", "why/varför", "step by step/steg för steg", "general case", the exercise `difficulty` from the CMS, the `mode=deep` button, and follow-up depth. Self-escalation pays for two calls, while this approach costs almost nothing and is deterministic and testable. Thresholds live in AppConfig and are tuned with `tutor.feedback.given`.
- **ADR-AI-3 Context: direct injection vs Knowledge Base.**
  - Options: (a) client sends lesson text; (b) **server injects a CMS-generated, immutable tutor context pack**; (c) Managed KB / vector RAG over all courses.
  - **Recommend (b).** The active lesson is always known, so retrieval adds nothing for FR-AI-01. (b) is deterministic, cache-friendly (an identical prefix across students), tamper-proof, and has zero idle cost. (c) adds a vector store, ingestion jobs and retrieval latency, and gives nondeterministic context.
  - Revisit when cross-course questions ("where did we cover X?"), teacher dashboards or content above about 2k lessons arrive. At that point prefer a Managed KB per the skill guidance, evaluated against S3 Vectors cost.
- **ADR-AI-4 Quota and spend-cap enforcement.**
  - Options: CloudWatch metrics + alarms only (lagging), Budgets only (lag of hours), **DynamoDB atomic reservation + settle with tier pools and a Budgets backstop**, or API Gateway usage plans (request counts only, no cost awareness, and HTTP API lacks them).
  - **Recommend DynamoDB reservation + Budgets backstop.** It is exact, pre-emptive, per-tier fair and cheap.
  - Cap sizing rule for growth: **cap = USD 40 free pool + USD 0.55 × paid subscribers** (≈ USD 120 at 150 paid; ≈ USD 900 at 1,500 paid with the free pool raised to USD 250). Reviewed monthly by the product owner.
- **ADR-AI-5 Streaming transport.**
  - Options: (a) **Lambda Function URL response streaming behind CloudFront OAC (SSE)**; (b) API Gateway WebSocket; (c) API Gateway REST API response streaming; (d) no streaming.
  - **Recommend (a).** Pay-per-use, one-way, simple client (`fetch` + ReadableStream), up to 15 min of streaming, and no connection table.
  - (b) needs connection management and `$connect` auth, and pushes per-message through `PostToConnection` from Lambda, which adds latency and cost per chunk.
  - (c) is viable if the API domain prefers one gateway, but it needs a REST API alongside the HTTP API.
  - (d) gives about 5–15 s of perceived latency for R2/R3 answers.
- **ADR-AI-6 Guardrail placement.**
  - Options: `guardrailConfig` on every Converse call (evaluates input, the lesson pack unless tags are used, and **all output**, so it is billed on about 3–6 text units per answer, and sync stream mode adds latency); `guardContent` tags (output still evaluated); **`ApplyGuardrail` on untrusted student text only**.
  - **Recommend `ApplyGuardrail` on input only.** It costs USD 0.00015 instead of about USD 0.0015 per question, which would be 1–3× the Haiku cost. Output risk is low (maths tutor, trusted context, Claude safety training, KaTeX/HTML sanitization).
  - Revisit with an async output sample-audit (5 % of answers via `ApplyGuardrail OUTPUT`) if incidents appear.
- **ADR-AI-7 Exam integrity.**
  - Options: guardrail denied topics ("solve my exam"), **state-based lock (exam session → tutor 423) + CMS `tutorMode`**, or both.
  - **Recommend the state-based lock + `tutorMode`.** It is deterministic, free, and cannot be prompt-engineered around. Denied topics remain an AppConfig toggle for later.
- **ADR-AI-8 Invocation logging.**
  - Options: on (CloudWatch/S3), **off in prod and on in dev**, or on with S3 lifecycle.
  - **Recommend off in prod.** The app-level pseudonymized, scrubbed Q&A log with a TTL covers FR-AI-05. Invocation logs would duplicate raw PII-bearing prompts and need their own retention and DSAR handling. Token metrics come from Converse `usage` and the `AWS/Bedrock` metrics.
- **ADR-AI-9 AI grading ownership.**
  - Options: grader inside Exams (Exams gets Bedrock access), or **grader inside the Tutor/AI module, consuming `exam.ai_grading.requested` and emitting `ai.grading.completed`**.
  - **Recommend the Tutor/AI module.** It gives one Bedrock IAM boundary, one quota and cap ledger, one price table and one place for model lifecycle. Exams stays usable (deterministic grading) when AI is down. Exams can still render "pending" states.

## 11. Interfaces with other domains / open risks

- **Edge/API (CloudFront, WAF, API Gateway):**
  - Add a CloudFront behavior `/ai/stream*` → Lambda Function URL origin with OAC (signing behavior "always"), `CachingDisabled`, an origin request policy forwarding `Authorization`, `Content-Type` and `x-amz-content-sha256`, and an origin read timeout of 60 s (raise via quota if needed).
  - Add a WAF rate-based rule on `/ai/*`.
  - The SPA must compute the SHA-256 of the POST body for OAC.
  - The remaining tutor routes use the shared HTTP API with the JWT authorizer (`/tutor/*`).
- **Security/Organizations:**
  - SCP region deny must exempt `bedrock:InvokeModel*` (and `bedrock:ApplyGuardrail` in eu-north-1) in the six EU destination Regions.
  - Deny `global.*` and other non-EU inference profiles org-wide, and deny `bedrock:CreateServiceSpecificCredential`.
  - Submit the Anthropic use-case form from the management account.
  - Allow a one-time `aws-marketplace:Subscribe` for the ops role.
  - Add a Config rule that alarms if invocation logging is enabled in prod.
- **Auth/Profile:**
  - Provide a stable pseudonymous `pid` claim (e.g. `custom:pid`) in the access token, or a cheap lookup.
  - Provide a `suspended` status claim.
  - Publish `user.deleted`.
  - Consume `tutor.question.answered` / `tutor.feedback.given` for strengths and weaknesses (FR-ADP-01).
- **Content/CMS:**
  - Generate and validate `tutor-context` and `grading-pack` artifacts on publish, with a token budget ≤ 3,000 per pack enforced in the pipeline.
  - Author a `tutorMode` per exercise and `none` for exam-bank items.
  - Author the rubric with per-step point caps for every AI-graded question.
  - Grant the tutor role read access to these prefixes through the bucket policy.
- **Exams:**
  - Publish `exam.started` / `exam.submitted` / `exam.expired` and `exam.ai_grading.requested` (include the SymPy final-answer verdict and the parameter-instantiated reference values).
  - Consume `ai.grading.completed` / `ai.grading.failed`.
  - Display the `provisional`, `needs_review` and `pending_ai` states.
  - The SPA must not mount the tutor during attempts.
- **Billing:** publish `subscription.changed` with `{pid, tier, effectiveAt, sequence}`. Tier downgrades take effect on the tutor within seconds through the projection.
- **Analytics/Privacy:**
  - Confirm the lawful basis. Storing Q&A for the student's own profile is treated as core service; product-team analysis uses only text-free events and aggregates.
  - Confirm the 180-day Q&A text retention and the consent gating of `tutor.*` events in Firehose.
  - Admin-only sampled access to Q&A text needs a documented purpose and an audit trail.
- **Observability/Admin:** the `ai` dashboard and the admin "AI spend" page read `G#yyyy-mm` items and the `Qmath/AI` metrics. Admin needs cap-edit and `needs_review` queue screens (FR-ADM-05, FR-ADM-06).
- **Delivery (08):** stacks `Tutor-Data` (`ai-usage`, `tutor` tables, guardrail and app inference profiles as stateful-ish resources) and `Tutor-Svc` (Lambdas, queues, rules). SSM params `/qmath/<env>/tutor/{guardrail-id,guardrail-version,profile-arns/*}`. A `packages/ai-core` library holds the router, quota, context assembly, price table, fallback translation and circuit breaker, with contract tests that assert `maxTokens` is set and the guardrail is applied.
- **Open risks:**
  1. **Not yet verified in-account:** `list-inference-profiles` / `get-inference-profile` from eu-north-1 for every `eu.` profile, default TPM/RPM quotas for the Haiku 5.5 and Sonnet 5.5 EU profiles in eu-north-1, and whether CloudFront OAC to a Function URL supports streaming for our response sizes. Run these checks before launch and file quota increases (1–3 business days).
  2. **Budget ambiguity:** about USD 790 of AI at 10k students exceeds the USD 200–300 launch envelope. It is affordable per subscriber, but the product owner must confirm whether "USD 3,000" is the growth ceiling.
  3. **Cache effectiveness under EU cross-region routing** is assumed at 50 % and 80 %. Measure in beta, because cost sensitivity is about ±15 %.
  4. **Grading accuracy:** calibrate the confidence thresholds on a labelled set of 200+ real student solutions per course before AI grades count toward scores. Until then, show AI grades as "practice feedback".
  5. **Haiku 5.5 / Sonnet 5.5 sit on "limited model selection" geo profiles.** Future models may not reach `eu.` profiles promptly, so the model lifecycle runbook should be reviewed quarterly.
  6. **Marketplace billing with SEPA/EU payment methods** may block Claude subscriptions (`INVALID_PAYMENT_INSTRUMENT`). Fix the payment profile in the management account early.
  7. **Thinking tokens are billed as output**, and adaptive thinking at `effort: medium` can exceed the 1,500-token assumption on hard questions. The `maxTokens` caps bound it. Monitor `OutputTokens` p95 per route.
