# Qmath — REST API contract

> Normative route catalogue for every module. The machine-readable form is OpenAPI 3.1 per module in `packages/contracts/api/{module}.yaml`. CI fails a PR that removes a route or field, or adds a required field, without a new version (`/v2`).
> Base: working/03 §3.2, reconciled with ADR-0005, ADR-0006, ADR-0007 and ADR-0025.

## 1. Base URLs and topology

| Plane | Public base URL | Origin (API Gateway custom domain, eu-north-1) | Auth |
|---|---|---|---|
| Student | `https://app.qmath.<tld>/api/{module}/v1/...` | `origin-api.qmath.<tld>/{module}/v1/...` (CloudFront Function strips `/api`) | Student pool JWT |
| Admin | `https://admin.qmath.<tld>/api/admin/v1/...` | `origin-admin-api.qmath.<tld>/admin/v1/...` | Admin pool JWT + group |

- `{module}` ∈ `profile`, `content`, `exams`, `tutor` (REST API), `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`.
- **The default `execute-api` endpoints are disabled.** CloudFront adds `x-qmath-origin: <secret>`. A request that reaches the origin without a valid value gets `403 ORIGIN_FORBIDDEN`.
- All traffic uses TLS 1.2+ and is same-origin, so there is no CORS on the student plane.
- Dev uses `app.dev.qmath.<tld>` and `admin.dev.qmath.<tld>`.

## 2. Conventions

### 2.1 Auth values

| Value | Meaning |
|---|---|
| `public` | No JWT. Origin header still required. WAF rate limits apply. |
| `student` | Student-pool **access token** in `Authorization: Bearer`. HTTP API JWT authorizer (iss, aud = `student-spa`, exp, route scope `qmath.api/<module>.<verb>`). The tutor uses the REST Cognito authorizer. |
| `student+tier` | `student` plus a server-side entitlement check against the module's own entitlement copy. The JWT `qm:tier` claim is never trusted for access. |
| `student (auth_time ≤ 5 min)` | Recent re-authentication required. Otherwise `401 REAUTH_REQUIRED`, and the SPA re-prompts with `prompt=login`. |
| `admin:<group>` | Admin-pool access token, plus `cognito:groups` containing the group (`admin-super` satisfies any admin group). Groups: `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor`. |
| `admin:<group>+stepup` | As above, plus `auth_time` ≤ 10 min. Otherwise `401 STEP_UP_REQUIRED`. |
| `stripe-sig` | `Stripe-Signature` HMAC over the raw body (300 s tolerance), plus the WAF Stripe IP set. |
| `ical-token` | Opaque 256-bit token in the path, stored as SHA-256. |
| `signed-token` | HMAC-signed token in the body (unsubscribe). |

`userId` always comes from the JWT `qm:uid` claim (internal `qmathUserId`, ADR-0026), never the Cognito `sub`. It is never read from the path or body on student routes.

### 2.2 Requests and responses
- Bodies use `application/json; charset=utf-8` unless noted. Timestamps are RFC 3339 UTC. IDs are ULIDs, including `userId` (`qmathUserId`).
- Locale comes from `Accept-Language` (`en` or `sv`), with the profile locale as fallback. Bilingual fields are `{ "en": "...", "sv": "..." }`.
- Every response carries `x-correlation-id` (accepted from the client or generated). It propagates into events as `meta.correlationId`.
- Body limits: 16 KB for most routes (WAF), 64 KB for analytics, 2 MB for admin CMS saves.

### 2.3 Errors (RFC 9457)
`application/problem+json`:
```json
{ "type": "https://qmath.<tld>/problems/quota-exceeded", "title": "AI quota exceeded",
  "status": 429, "code": "QUOTA_EXCEEDED", "detail": "Daily tutor quota reached",
  "correlationId": "01JF...", "retryAfterSec": 3600,
  "message": { "en": "...", "sv": "..." }, "extra": { "scope": "daily", "resetsAt": "2026-12-02T00:00:00+01:00" } }
```

| Code | Status | Meaning |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Schema validation; `extra.errors[]` |
| `UNAUTHENTICATED` / `REAUTH_REQUIRED` / `STEP_UP_REQUIRED` | 401 | |
| `FORBIDDEN` / `ORIGIN_FORBIDDEN` | 403 | |
| `TIER_REQUIRED` | 403 | Premium feature on the free tier |
| `NOT_FOUND` | 404 | |
| `CONFLICT` / `EXAM_CLOSED` / `IDEMPOTENCY_KEY_REUSED` | 409 | |
| `IN_EXAM` | 423 | Tutor locked during an active exam |
| `QUOTA_EXCEEDED` | 429 | `extra.scope` = `daily` \| `monthly` \| `deep` \| `grading` \| `global` |
| `RATE_LIMITED` | 429 | WAF or throttle; `Retry-After` |
| `MAINTENANCE` | 503 | `extra: {module, until}`, bilingual message, `Retry-After` |
| `TUTOR_UNAVAILABLE` / `BILLING_UNAVAILABLE` / `AUDIT_UNAVAILABLE` / `DEPENDENCY_UNAVAILABLE` | 503 | Breaker open, kill switch, or dependency down |

### 2.4 Pagination
- Cursor-based: `?cursor=<opaque>&limit=<1..50>` (default 20).
- Response: `{ "items": [...], "nextCursor": "..." | null }`.

### 2.5 Idempotency
- Mutating routes accept `Idempotency-Key` (UUID or ULID, ≤ 64 chars). The key is stored with Powertools Idempotency for 24 h (Stripe operations 30 d).
- A replay with the same key and body returns the original response. The same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- **Mandatory on:** `POST /exams/v1/exams`, `POST /exams/v1/exams/{id}/submit`, `POST /billing/v1/checkout-session`, `POST /admin/v1/users/{id}/refunds`, `POST /admin/v1/users/{id}/subscription/cancel`.

### 2.6 Maintenance and versioning
- A module in maintenance mode (AppConfig) returns `503 MAINTENANCE` on all routes except `GET /v1/health` and admin routes.
- Breaking changes need a new path version (`/v2`), served in parallel for at least one release.

### 2.7 Health
Every module exposes `GET /v1/health` (`public`). It returns `{"status":"ok","module":"...","version":"<sha>"}` and checks only a DynamoDB `GetItem` and AppConfig reachability. It never calls Bedrock or Stripe.

---

## 3. Caching at the edge

| Path | CloudFront cache |
|---|---|
| `/api/tutor/*` | Disabled, compression off (SSE) |
| `/api/planner/v1/ical/*` | 15 min (origin `Cache-Control: max-age=900`), key = URI |
| `/api/content/v1/courses`, `/api/content/v1/courses/{id}` | 5 min |
| `/api/billing/v1/plans` | 1 h |
| All other `/api/*` | Disabled (`CachingDisabled`, `AllViewerExceptHostHeader`) |
| `/content/v1/*`, `/media/*` | Immutable (except `catalog.json`: `s-maxage=300`); premium requires signed cookies |
| `/config/client.json` | 60 s |

---

## 4. Route catalogue

### 4.1 profile (HTTP API) — auth/profile module

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | student | Profile: displayName, locale, timezone, theme, tier, consent summary, createdAt |
| PATCH | `/v1/me` | student | Update displayName, locale (`en`/`sv`), timezone, theme. Emits `user.updated` |
| GET | `/v1/me/consent` | student | Current consent categories and policy version |
| PUT | `/v1/me/consent` | student | `{analytics, deviceSignals, marketingEmail, policyVersion, bannerHash}`. Appends to the ledger. Emits `user.consent.changed` |
| POST | `/v1/me/exports` | student (auth_time ≤ 5 min) | Request a GDPR export. Returns `202 {exportRequestId}` |
| GET | `/v1/me/exports/{exportRequestId}` | student | Status. When ready, returns a 15-minute presigned download URL |
| DELETE | `/v1/me` | student (auth_time ≤ 5 min) | Self-service erasure, with typed confirmation in the body `{confirm:"DELETE"}`. Returns `202 {erasureRequestId, executeAt}` (7-day grace). The account is disabled immediately |
| GET | `/v1/me/erasure/{erasureRequestId}` | student | Erasure status (works until finalisation) |
| GET | `/v1/health` | public | Health |

Sign-up, sign-in, federation, MFA and password reset go directly from the SPA to Cognito (`auth.qmath.<tld>`, OAuth 2.0 code + PKCE). No Qmath route handles them.

### 4.2 content (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/courses` | public, cacheable 5 min | Catalogue for a locale (also static `/content/v1/{locale}/catalog.json`) |
| GET | `/v1/courses/{courseId}` | public, cacheable 5 min | Outline: chapters, lessons, free/premium flags |
| GET | `/v1/courses/{courseId}/lessons/{lessonId}` | student+tier | API fallback for the published lesson body (the primary path is the static bundle) |
| GET | `/v1/lessons/{lessonId}/exercises` | student+tier | Exercise stems and metadata (no answers) |
| GET | `/v1/access` | student | Issues CloudFront signed cookies for `/content/v1/premium/*` scoped to the tier (24 h). `204` with `Set-Cookie` |
| PUT | `/v1/progress/lessons/{lessonId}` | student | `{status: started\|completed, timeSpentSec, lastSection}`. The first `completed` emits `lesson.completed` |
| GET | `/v1/progress` | student | Progress per course |
| GET | `/v1/progress/courses/{courseId}` | student | Per-lesson progress |
| GET | `/v1/health` | public | Health |

### 4.3 exams (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/exercises/{exerciseId}/attempts` | student+tier | Submit an answer. Synchronous grading (MC, T/F, numeric with tolerance and units, symbolic via SymPy) returns `200 {correct, score, maxScore, feedback}`. AI-graded types return `202 {attemptId, status:"GRADING_AI"}`. A symbolic grader failure returns `200 {status:"GRADING_DEFERRED"}` |
| GET | `/v1/exercises/{exerciseId}/attempts` | student | Attempt history |
| GET | `/v1/exercise-attempts/{attemptId}` | student | Poll an async attempt (step feedback, `provisional`) |
| GET | `/v1/exam-templates` | student | `?courseId=`. Duration, question count, premium flag |
| POST | `/v1/exams` | student+tier, Idempotency-Key | Start `{templateId \| practiceSet:{itemIds[]}, mode: timed\|adaptive}`. Returns `{attemptId, deadline, questions[]}` (randomised, no answers). Creates the auto-submit schedule. Emits `exam.started` |
| GET | `/v1/exams` | student | Attempt history |
| GET | `/v1/exams/{attemptId}` | student | Status, remaining seconds (server clock), saved answers. Lazily submits an expired attempt |
| PUT | `/v1/exams/{attemptId}/answers/{questionId}` | student | Autosave. Returns `409 EXAM_CLOSED` after deadline + 15 s |
| POST | `/v1/exams/{attemptId}/submit` | student, Idempotency-Key | Manual submit. Emits `exam.submitted` |
| GET | `/v1/exams/{attemptId}/result` | student | Per-question score, step feedback, `gradingStatus: COMPLETE\|GRADING_AI\|PARTIAL\|PENDING_AI` |
| GET | `/v1/exams/{attemptId}/review` | student | Solutions (only after `SUBMITTED`) |
| POST | `/v1/exams/{attemptId}/review-requests` | student | Request human review of an AI-graded item `{questionId, reason}` (Art. 22 transparency) |
| GET | `/v1/health` | public | Health |

### 4.4 tutor (REST API, stage `v1`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/conversations` | student | Create `{contextType: lesson\|exercise\|examReview, contextId, locale}`. Returns `423 IN_EXAM` during an active exam |
| GET | `/v1/conversations` | student | List (`?contextId=`), paginated |
| GET | `/v1/conversations/{conversationId}` | student | Messages (questions and LaTeX answers, within the 180-day retention) |
| POST | `/v1/conversations/{conversationId}/messages` | student+tier | **Streaming** (§5). Pre-stream errors: `423 IN_EXAM`, `429 QUOTA_EXCEEDED`, `503 TUTOR_UNAVAILABLE` |
| DELETE | `/v1/conversations/{conversationId}` | student | Delete a conversation |
| POST | `/v1/messages/{messageId}/feedback` | student | `{rating: helpful\|not_helpful, reasonCode?}`. Emits `tutor.feedback.given` |
| GET | `/v1/quota` | student | `{tier, daily:{used,limit,deepUsed,deepLimit,resetsAt}, monthly:{...}, grading:{used,limit}, globalState}` |
| GET | `/v1/health` | public | Health |

### 4.5 analytics (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/events` | student | Batch `{events:[{name, ts, category: essential\|analytics\|deviceSignals, sessionId, courseId?, lessonId?, props{}, device?{}}]}` (≤ 50 events, ≤ 64 KB). Consent-gated, pseudonymised, sent to Firehose. Always returns `202 {accepted, dropped}` |
| POST | `/v1/anonymous-events` | public (WAF 60/5 min/IP) | Pre-login essential technical events (errors, performance). No identifiers |
| GET | `/v1/health` | public | Health |

### 4.6 adaptive (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/dashboard` | student | Progress over time, strengths and weaknesses per topic, study habits, streak summary, top recommendation |
| GET | `/v1/recommendations` | student | Ranked "study next" items `{type, id, reasonCode, reason{en,sv}}` |
| POST | `/v1/recommendations/{recommendationId}/dismiss` | student | `{snoozeDays?}` |
| GET | `/v1/mastery` | student | `?courseId=`. Mastery 0–1 per topic |
| POST | `/v1/practice-sets` | student+tier | `{courseId, size, focus: weak\|mixed}` → `{itemIds[]}` for `POST /exams/v1/exams` |
| GET | `/v1/health` | public | Health |

### 4.7 planner (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/items` | student | `?from=&to=&type=`: tasks, deadlines, exam dates, study sessions |
| POST | `/v1/items` | student | `{type, title, dueAt, courseId?, reminders:[{offsetMin, channels:[email\|inapp]}]}`. Creates the Scheduler reminders |
| PATCH | `/v1/items/{itemId}` | student | Update (re-schedules) |
| DELETE | `/v1/items/{itemId}` | student | Delete the item and its schedules |
| POST | `/v1/items/{itemId}/complete` | student | Emits `planner.item.completed` |
| GET | `/v1/habits` | student | Daily activity calendar, current and longest streak |
| GET | `/v1/ical-feed` | student | Whether a feed exists (the token is never shown again) |
| POST | `/v1/ical-feed` | student | Create or rotate. Returns the URL **once** |
| DELETE | `/v1/ical-feed` | student | Revoke |
| GET | `/v1/ical/{token}.ics` | ical-token, cacheable 15 min | `text/calendar; charset=utf-8`, `Referrer-Policy: no-referrer` |
| GET | `/v1/health` | public | Health |

### 4.8 notifications (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/inbox` | student | Newest first, paginated |
| GET | `/v1/inbox/unread-count` | student | Badge (polled every 60 s while visible) |
| POST | `/v1/inbox/{notificationId}/read` | student | Mark one as read |
| POST | `/v1/inbox/read-all` | student | Mark all as read |
| GET | `/v1/preferences` | student | Per kind: reminders, digest, achievements, examResults, billing, product |
| PUT | `/v1/preferences` | student | Update |
| POST | `/v1/unsubscribe` | signed-token | RFC 8058 `List-Unsubscribe-Post` target |
| GET | `/v1/health` | public | Health |

### 4.9 gamification (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/city` | student | Level, buildings, population, available build points |
| POST | `/v1/city/placements` | student | `{buildingType, x, y}`, validated server-side (points, grid) |
| GET | `/v1/achievements` | student | Unlocked and next attainable, with progress |
| GET | `/v1/points` | student | Ledger summary by source |
| GET | `/v1/health` | public | Health |

### 4.10 billing (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/plans` | public, cacheable 1 h | Plans and prices in SEK |
| GET | `/v1/subscription` | student | `{tier, status, currentPeriodEnd, cancelAtPeriodEnd}` from DynamoDB. `?sync=true` (1/min) re-reads Stripe |
| POST | `/v1/checkout-session` | student, Idempotency-Key | `{priceId, locale}` → `{url}` (Stripe-hosted Checkout, `mode=subscription`) |
| POST | `/v1/portal-session` | student | `{url}` for the Stripe Customer Portal |
| POST | `/v1/webhooks/stripe` | stripe-sig | Raw body. Returns `200` after verify, dedup and enqueue; `400` on a bad signature |
| GET | `/v1/health` | public | Health |

### 4.11 admin (HTTP API, admin plane)

Every route writes `intent` and `outcome` audit records. A failed intent write returns `503 AUDIT_UNAVAILABLE`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | admin:any | Identity, groups, MFA method |
| GET | `/v1/users` | admin:admin-support | Search `?q=` (email exact via hash, userId, Stripe customer). Audited as `account.search` |
| GET | `/v1/users/{userId}` | admin:admin-support | Overview: profile, tier, last activity, flags (no learning content). Audited as `pii.view` |
| POST | `/v1/users/{userId}/suspend` | admin:admin-support+stepup | `{reason}`: Cognito disable + global sign-out. Emits `user.suspended` |
| POST | `/v1/users/{userId}/reinstate` | admin:admin-support+stepup | Emits `user.reinstated` |
| POST | `/v1/users/{userId}/exports` | admin:admin-support+stepup | GDPR export on the user's behalf |
| DELETE | `/v1/users/{userId}` | admin:admin-support+stepup | GDPR erasure request `{reason}`. Pending until a second admin approves |
| POST | `/v1/gdpr/requests/{requestId}/approve` | admin:admin-super+stepup | Second-person approval (approver ≠ requester) |
| POST | `/v1/gdpr/requests/{requestId}/cancel` | admin:admin-support+stepup | Cancel an erasure during the 7-day grace. Emits `user.deletion.cancelled` |
| GET | `/v1/gdpr/requests` | admin:admin-support | Trackers with per-module status, stuck list |
| POST | `/v1/gdpr/requests/{requestId}/redrive` | admin:admin-super | Re-emit to failed modules |
| GET | `/v1/users/{userId}/billing` | admin:admin-finance | Subscription, invoices and charges (through Stripe) |
| POST | `/v1/users/{userId}/refunds` | admin:admin-finance+stepup, Idempotency-Key | `{chargeId, amount?, reason}`. Emits `refund.issued` |
| POST | `/v1/users/{userId}/subscription/cancel` | admin:admin-finance+stepup, Idempotency-Key | `{at: now\|period_end}` |
| POST | `/v1/users/{userId}/complimentary` | admin:admin-super+stepup | Grant premium until a date |
| GET / POST | `/v1/cms/courses` | admin:cms-editor | List (all states) or create (bilingual `title.en`/`title.sv`) |
| GET / PUT | `/v1/cms/courses/{courseId}` | admin:cms-editor | Metadata and structure |
| POST | `/v1/cms/courses/{courseId}/lessons` | admin:cms-editor | Create a lesson |
| GET | `/v1/cms/items/{itemId}` | admin:cms-editor | Any item (lesson, exercise, visualization, examQuestion, examTemplate) |
| GET / POST | `/v1/cms/items/{itemId}/versions` | admin:cms-editor | History, or save a new draft `{locale, body (Markdown+LaTeX), widgets[], tutorMode, changeNote}` (sanitised on write) |
| GET | `/v1/cms/items/{itemId}/versions/{version}` | admin:cms-editor | Read a version (diffable) |
| GET | `/v1/cms/items/{itemId}/versions/{version}/preview` | admin:cms-editor | Rendered preview payload |
| POST | `/v1/cms/items/{itemId}/versions/{version}/submit` | admin:cms-editor | draft → review |
| POST | `/v1/cms/items/{itemId}/versions/{version}/approve` | admin:cms-reviewer | review → approved (reviewer ≠ author) |
| POST | `/v1/cms/items/{itemId}/versions/{version}/reject` | admin:cms-reviewer | review → draft `{comments}` |
| POST | `/v1/cms/items/{itemId}/versions/{version}/publish` | admin:cms-reviewer | approved → published (bundle, packs, invalidation, `content.published`) |
| POST | `/v1/cms/items/{itemId}/unpublish` | admin:cms-reviewer | Emits `content.unpublished` |
| POST | `/v1/cms/assets/upload-url` | admin:cms-editor | Presigned S3 PUT (5 min; content type and size limited) |
| GET / POST | `/v1/cms/question-bank` | admin:cms-editor | Questions (answer key, tolerance, units, symbolic form, AI rubric with per-step caps) |
| PUT | `/v1/cms/question-bank/{questionId}` | admin:cms-editor | Versioned update |
| GET | `/v1/flags` | admin:admin-super | Feature flags (AppConfig) |
| PUT | `/v1/flags/{flagKey}` | admin:admin-super+stepup | Set and deploy |
| GET | `/v1/maintenance` | admin:admin-support | Per-module state |
| PUT | `/v1/maintenance/{module}` | admin:admin-super+stepup | `{enabled, until, message_en, message_sv}` |
| GET | `/v1/health` | admin:admin-support | Alarm states, p95, 5xx, DLQ depths, breaker states (cached 5 min) |
| GET | `/v1/costs` | admin:admin-super | MTD AWS cost (daily CE snapshot) by service, module and account, plus AI spend vs cap |
| GET / PUT | `/v1/ai/spend-cap` | admin:admin-super (+stepup for PUT) | Global cap, pools, tier quotas (AppConfig `ai-limits`). Emits `ai.cap.changed` |
| GET | `/v1/ai/needs-review` | admin:admin-support | AI-graded items in `NEEDS_REVIEW` / review requests |
| GET | `/v1/ops/dlqs` | admin:admin-super | DLQs with depths |
| POST | `/v1/ops/dlqs/{queue}/redrive` | admin:admin-super+stepup | `StartMessageMoveTask` |
| POST | `/v1/ops/event-replays` | admin:admin-super+stepup | Archive replay `{from, to, ruleArns[]}` |
| GET | `/v1/audit` | admin:auditor | `?actor=&target=&action=&from=&to=` over the `AUDIT#` index. Full record on demand. The query itself is audited as `audit.query` |

---

## 5. Tutor streaming wire format

**Request**
```
POST /api/tutor/v1/conversations/{conversationId}/messages
Authorization: Bearer <student access token>
Accept: text/event-stream
Content-Type: application/json
Idempotency-Key: <ulid>            (optional; a retry returns 409 if the first stream is still active)

{ "question": "Varför är derivatan av x^2 lika med 2x?",
  "context": { "contextType": "lesson", "contextId": "les_01J...", "lessonVersion": 12,
               "sectionId": "sec-3", "exerciseId": null },
  "locale": "sv", "mode": "normal" }          // mode: normal | deep
```
- `question` must be ≤ 4,000 chars. The client never sends lesson text: the server loads the context pack.
- Fallback transport (Function URL + OAC): the same body, plus header `x-amz-content-sha256: <hex sha256 of body>`.

**Pre-stream errors** come back as normal `application/problem+json` with no stream: `400`, `401`, `403 TIER_REQUIRED`, `409` (another stream is active for this user), `423 IN_EXAM`, `429 QUOTA_EXCEEDED` (`extra.scope`), `503 TUTOR_UNAVAILABLE`, `503 MAINTENANCE`.

**Stream** (`200`, `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store`, `X-Accel-Buffering: no`):
```
event: meta
data: {"messageId":"msg_01J...","route":"R2","model":"haiku-5.5","degraded":false,"degradedReason":null}

event: delta
data: {"text":"Derivatan definieras som gränsvärdet $\\lim_{h\\to0}\\frac{(x+h)^2-x^2}{h}$"}

: ping

event: delta
data: {"text":" = 2x."}

event: done
data: {"messageId":"msg_01J...","finishReason":"end_turn","usage":{"inputTokens":5100,"outputTokens":420,"cacheReadTokens":4200},
       "quotaRemaining":{"daily":7,"monthly":88,"deepDaily":1}}
```

| Event | When | `data` |
|---|---|---|
| `meta` | First frame (≤ 1 s) | `messageId`, `route` (`R1`\|`R2`\|`R3`\|`OFFTOPIC`\|`REFUSED`), `model`, `degraded`, `degradedReason` (`cap85`\|`cap95`\|`fallback`\|`breaker`) |
| `delta` | Each text chunk | `text`: Markdown with `$…$` / `$$…$$` LaTeX. Thinking is never streamed |
| `: ping` | SSE comment **every 15 s** with no other frame | Keeps the CloudFront 60 s origin read timeout from firing |
| `done` | Normal end | `finishReason` (`end_turn`\|`max_tokens`\|`guardrail`), `usage`, `quotaRemaining` |
| `error` | Mid-stream failure | `{code: "MODEL_TIMEOUT"\|"MODEL_ERROR"\|"INTERNAL", retryable: bool, message{en,sv}}`. The reservation is released and the question is not counted |

Client rules:
- Use `fetch` + `ReadableStream` (not `EventSource`, which cannot POST).
- Abort if there is no frame for 45 s.
- Render KaTeX only when the delimiters are balanced, using `@qmath/render` with HTML disabled.
- The stream ends after `done` or `error`. Limits: first token ≤ 10 s, total ≤ 60 s of generation, integration timeout 120 s.
