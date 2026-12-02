# Qmath — REST API contract

> Normative route catalogue for every module. The machine-readable form is OpenAPI 3.1 per module in `packages/contracts/api/{module}.yaml`. CI fails a PR that removes a route or field, or adds a required field, without a new version (`/v2`).
> Base: working/03 §3.2, reconciled with ADR-0005, ADR-0006, ADR-0007 and ADR-0025, and updated for the Well-Architected review v2 decisions (ADR-0028 to ADR-0040).

## 1. Base URLs and topology

| Plane | Public base URL | Origin (API Gateway custom domain, eu-north-1) | Auth |
|---|---|---|---|
| Student | `https://app.qmath.<tld>/api/{module}/v1/...` | `origin-api.qmath.<tld>/{module}/v1/...` (CloudFront Function strips `/api`) | Student pool JWT |
| Admin | `https://admin.qmath.<tld>/api/admin/v1/...` | `origin-admin-api.qmath.<tld>/admin/v1/...` | Admin pool JWT + group |

- `{module}` ∈ `profile`, `content`, `exams`, `tutor` (REST API), `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`. The same-origin token handler is served at `/api/auth/*` (§4.12, ADR-0038).
- **The default `execute-api` endpoints are disabled.** CloudFront adds `x-qmath-origin: <secret>`. Origin enforcement (ADR-0031):
  - Non-JWT routes (`public`, `stripe-sig`, `ical-token`, `signed-token`, token handler) sit behind a Lambda REQUEST authorizer with identity source `$request.header.x-qmath-origin` (cache TTL 300 s, current and previous secret, constant-time compare). A request **without** the header gets `401` from API Gateway without invoking the authorizer; a wrong value is denied with `403`.
  - JWT routes keep the JWT (or REST Cognito) authorizer, so unauthenticated bypass traffic never reaches Lambda.
  - The in-function `@qmath/edge-guard` check stays as a second layer and returns `403 ORIGIN_FORBIDDEN`.
  - Every non-JWT route has a route-level throttle (§2.1). WAF rules apply **only** to traffic that passes through CloudFront; a direct origin request is bounded by the route throttle, not by WAF (accepted risk on the Pro plan until student origin mTLS, ADR-0031).
  - **Admin plane:** CloudFront origin mTLS to `origin-admin-api` (private-CA client certificate, API Gateway mTLS truststore), so the admin IP allowlist cannot be bypassed at the origin.
- All traffic uses TLS 1.2+ and is same-origin, so there is no CORS on the student plane.
- Dev uses `app.dev.qmath.<tld>` and `admin.dev.qmath.<tld>`.

## 2. Conventions

### 2.1 Auth values

| Value | Meaning |
|---|---|
| `public` | No JWT. **Origin header required** (Lambda REQUEST authorizer on `x-qmath-origin`; `401` if missing). **Route throttle applies**; WAF applies only via CloudFront (ADR-0031). Route throttles (rps): health 5, plans 10, anonymous-events 20, iCal 20, unsubscribe 5, Stripe webhook 20. The same authorizer and throttles cover `stripe-sig`, `ical-token` and `signed-token` routes. |
| `student` | Student-pool **access token** in `Authorization: Bearer` (held in SPA memory only; the refresh token lives in the HttpOnly `__Host-qm_rt` cookie, §4.12, ADR-0038). HTTP API JWT authorizer (iss, aud = `student-spa`, exp, route scope `qmath.api/<module>.<verb>`). The tutor uses the REST Cognito authorizer. |
| `student+tier` | `student` plus a server-side entitlement check against the module's own entitlement copy. The JWT `qm:tier` claim is never trusted for access. |
| `student (auth_time ≤ 5 min)` | Recent re-authentication required. Otherwise `401 REAUTH_REQUIRED`, and the SPA re-prompts with `prompt=login`. |
| `admin:<group>` | Admin-pool access token, plus `cognito:groups` containing the group (`admin-super` satisfies any admin group). Groups: `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor`, `grader` (AI-grading human review, ADR-0036). |
| `admin:<group>+stepup` | As above, plus `auth_time` ≤ 10 min. Otherwise `401 STEP_UP_REQUIRED`. |
| `stripe-sig` | `Stripe-Signature` HMAC over the raw body (300 s tolerance), plus the WAF Stripe IP set (via CloudFront). Origin header and route throttle as for `public`. |
| `ical-token` | Opaque 256-bit token in the path, stored as SHA-256. The token is a bearer secret: it must not be retained in edge or WAF logs (W2-32, see §4.7). |
| `signed-token` | HMAC-signed token in the body (unsubscribe). |
| `rt-cookie` | Token handler only (§4.12): the `__Host-qm_rt` HttpOnly cookie, `SameSite=Strict`, same origin. Origin header and route throttle as for `public`; WAF `rl-auth` via CloudFront. |

`userId` always comes from the JWT `qm:uid` claim (internal `qmathUserId`, ADR-0026), never the Cognito `sub`. It is never read from the path or body on student routes. The claim is set only from the profile `IDMAP#sub#{sub}` item by the pre-token trigger, which fails sign-in rather than issue a token without it; `@qmath/authz` rejects any token that lacks `qm:uid` with `401 UNAUTHENTICATED` and never derives a user ID from `sub` (ADR-0028).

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
| `QUOTA_EXCEEDED` | 429 | A user or global quota is genuinely exhausted. `extra.scope` = `daily` \| `monthly` \| `deep` \| `grading` \| `global`. An exhausted **tier pool** degrades instead of returning 429 (§5, ADR-0035) |
| `RATE_LIMITED` | 429 | WAF (via CloudFront) or route throttle; `Retry-After` |
| `MAINTENANCE` | 503 | `extra: {module, until}`, bilingual message, `Retry-After` |
| `TUTOR_UNAVAILABLE` / `BILLING_UNAVAILABLE` / `AUDIT_UNAVAILABLE` / `DEPENDENCY_UNAVAILABLE` | 503 | Breaker open, kill switch, or dependency down |
| `TUTOR_BUSY` | 503 | The AI spend reservation hit a DynamoDB `TransactionConflict` and 3 jittered retries failed. `Retry-After` (a few seconds). A conflict is **never** reported as `429` (ADR-0035) |

### 2.4 Pagination
- Cursor-based: `?cursor=<opaque>&limit=<1..50>` (default 20).
- Response: `{ "items": [...], "nextCursor": "..." | null }`.

### 2.5 Idempotency
- Mutating routes accept `Idempotency-Key` (UUID or ULID, ≤ 64 chars). The key is stored with Powertools Idempotency for 24 h (Stripe operations 30 d).
- A replay with the same key and body returns the original response. The same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- **Mandatory on:** `POST /exams/v1/exams`, `POST /exams/v1/exams/{id}/submit`, `POST /billing/v1/checkout-session`, `POST /admin/v1/users/{id}/refunds`, `POST /admin/v1/users/{id}/subscription/cancel`.

### 2.6 Maintenance and versioning
- A module in maintenance mode returns `503 MAINTENANCE` on all routes except `GET /v1/health` and admin routes. The server-side flag is the SSM parameter `/qmath/{env}/maintenance/{module}` (30 s cache, no rollback monitor); `/config/client.json` stays the UI source (ADR-0030).
- Breaking changes need a new path version (`/v2`), served in parallel for at least one release.

### 2.7 Health
Every module exposes `GET /v1/health` (`public`, route throttle 5 rps). It returns `{"status":"ok","module":"...","version":"<sha>"}` and checks only a DynamoDB `GetItem` and configuration reachability. It never calls Bedrock or Stripe. The Route 53 health check does **not** probe these public origin routes: it targets the static CloudFront object `/health.json` plus an IAM-signed probe from the canary (ADR-0031).

### 2.8 Client polling and timeouts
- **Asynchronous results** (exercise attempts, exam results, exports, erasure status, admin jobs): poll with backoff 2 → 4 → 8 s, then capped at 30 s; stop after 5 min and show a "still grading / still processing" state with a manual refresh (ADR-0040).
- **Unread count:** fetched on navigation and on `visibilitychange` to visible, plus every 5 min while visible (not every 60 s) (ADR-0040).
- **Timeout budgets** (ADR-0032): integration timeout > function timeout ≥ Σ(downstream timeout × attempts) + 1 s. Student HTTP API integrations are 12 s. The admin plane uses a 30 s integration and CloudFront origin response timeout (`admin-bff` 28 s, ports ≤ 18 s); any admin operation that cannot finish inside that budget returns `202 {jobId}` (§4.11).
- **Compression:** API JSON responses larger than 1 KB are gzipped by `@qmath/shared-lambda` when `Accept-Encoding` allows it (never on SSE), because CloudFront does not compress under `CachingDisabled` (ADR-0034).

---

## 3. Caching at the edge

The student distribution is on the CloudFront flat-rate **Pro** plan: managed cache policies only, no custom origin-request policies, at most 10 cache behaviours, no regex WAF rules. No managed policy keys on `Accept-Language`, so **no API response is edge-cached by locale**; locale-dependent public data is published as static `{locale}` bundles instead (ADR-0034).

| Path | CloudFront cache |
|---|---|
| `/api/tutor/*` | Disabled, compression off (SSE) |
| `/api/planner/v1/ical/*` | 15 min (origin `Cache-Control: max-age=900`), key = URI. Token excluded from logs (§4.7) |
| `/api/content/v1/courses*`, `/api/billing/v1/plans` | **Disabled** (`CachingDisabled`). API fallbacks only; clients read the static bundles below (ADR-0034) |
| All other `/api/*` (including `/api/auth/*`) | Disabled (`CachingDisabled`, `AllViewerExceptHostHeader`). JSON > 1 KB gzipped at the origin (§2.8) |
| `/content/v1/{locale}/catalog.json`, `/content/v1/{locale}/courses/{courseId}/outline.json` | Static bundles written by the content publisher. `CachingOptimized`, short TTL (`s-maxage=300`) plus invalidation on publish |
| `/config/plans.{locale}.json` | Static bundle written by billing whenever a price changes. `CachingOptimized`, short TTL plus invalidation on change |
| `/content/v1/premium/*` | Explicit behaviour with the signed-cookie trusted key group (cookies from `GET /content/v1/access`). Immutable |
| `/content/v1/*`, `/media/*` | Immutable (`CachingOptimized`) |
| `/config/client.json` | 60 s |

Behaviour budget: 8 of 10 used on Pro (ADR-0034).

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

Sign-up, sign-in, federation, MFA and password reset go directly from the SPA to Cognito (`auth.qmath.<tld>`, OAuth 2.0 code + PKCE). The **code exchange, refresh and logout** go through the same-origin token handler (§4.12, ADR-0038), never from SPA JavaScript to the Cognito token endpoint.

### 4.2 content (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/courses` | public, not edge-cached | **Fallback.** Catalogue for a locale. Primary path: static `/content/v1/{locale}/catalog.json` (ADR-0034) |
| GET | `/v1/courses/{courseId}` | public, not edge-cached | **Fallback.** Outline: chapters, lessons, free/premium flags. Primary path: static `/content/v1/{locale}/courses/{courseId}/outline.json` (ADR-0034) |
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
| POST | `/v1/exercises/{exerciseId}/attempts` | student+tier | Submit an answer. Synchronous grading (MC, T/F, numeric with tolerance and units, symbolic via SymPy; grader 4 s < client 5 s, 1 attempt < `exams-api` 10 s < integration 12 s) returns `200 {correct, score, maxScore, feedback}`. AI-graded types return `202 {attemptId, status:"GRADING_AI"}`. A symbolic grader **timeout or throttle** returns `202 {attemptId, status:"GRADING_DEFERRED"}` and the item is queued to `exams-symbolic-q`; poll `GET /v1/exercise-attempts/{attemptId}` (§2.8). `UNDETERMINED` is returned only when the answer genuinely cannot be parsed (ADR-0032) |
| GET | `/v1/exercises/{exerciseId}/attempts` | student | Attempt history |
| GET | `/v1/exercise-attempts/{attemptId}` | student | Poll an async attempt (`GRADING_DEFERRED` / `GRADING_AI` → graded; step feedback, `provisional`) |
| GET | `/v1/exam-templates` | student | `?courseId=`. Duration, question count, premium flag |
| POST | `/v1/exams` | student+tier, Idempotency-Key | Start `{templateId \| practiceSet:{itemIds[]}, mode: timed\|adaptive}`. Returns `{attemptId, deadline, questions[]}` (randomised, no answers). Creates the auto-submit schedule. Emits `exam.started` |
| GET | `/v1/exams` | student | Attempt history |
| GET | `/v1/exams/{attemptId}` | student | Status, remaining seconds (server clock), saved answers. Lazily submits an expired attempt (same flow as submit: symbolic items queued, `PARTIAL`) |
| PUT | `/v1/exams/{attemptId}/answers/{questionId}` | student | Autosave. Returns `409 EXAM_CLOSED` after deadline + 15 s |
| POST | `/v1/exams/{attemptId}/submit` | student, Idempotency-Key | Manual submit. Conditional `ACTIVE→SUBMITTED` first; MC, T/F and numeric items graded in process; symbolic items marked `PENDING_SYMBOLIC` and sent to `exams-symbolic-q`. Returns `200 {attemptId, gradingStatus:"PARTIAL", items[{questionId, status}]}` whenever any item is still pending (ADR-0032). Auto-submit (`exams-autosubmit`) follows the same flow and never calls the grader synchronously. Emits `exam.submitted` |
| GET | `/v1/exams/{attemptId}/result` | student | Per-question score, step feedback, `gradingStatus: COMPLETE\|PARTIAL\|GRADING_AI\|PENDING_AI`. Item `status`: `GRADED` \| `PENDING_SYMBOLIC` \| `GRADING_AI` \| `PENDING_AI` \| `NEEDS_REVIEW` \| `UNDETERMINED` (parse failure only). AI-graded items carry `provisional: true` until the course and locale pass the calibration gate (≥ 200 human-labelled items, ≥ 90 % within ±10 %); provisional scores are excluded from `passed` and from mastery (ADR-0036). Poll per §2.8 |
| GET | `/v1/exams/{attemptId}/review` | student | Solutions (only after `SUBMITTED`) |
| POST | `/v1/exams/{attemptId}/review-requests` | student | Request human review of an AI-graded item `{questionId, reason}` (Art. 22 transparency). Handled by the `grader` role within 5 working days (ADR-0036) |
| GET | `/v1/health` | public | Health |

### 4.4 tutor (REST API, stage `v1`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/conversations` | student | Create `{contextType: lesson\|exercise\|examReview, contextId, locale}`. Returns `423 IN_EXAM` during an active exam |
| GET | `/v1/conversations` | student | List (`?contextId=`), paginated |
| GET | `/v1/conversations/{conversationId}` | student | Messages (questions and LaTeX answers, within the 180-day retention) |
| POST | `/v1/conversations/{conversationId}/messages` | student+tier | **Streaming** (§5). Pre-stream errors: `423 IN_EXAM`, `429 QUOTA_EXCEEDED`, `503 TUTOR_BUSY`, `503 TUTOR_UNAVAILABLE` |
| DELETE | `/v1/conversations/{conversationId}` | student | Delete a conversation |
| POST | `/v1/messages/{messageId}/feedback` | student | `{rating: helpful\|not_helpful, reasonCode?}`. Emits `tutor.feedback.given` |
| GET | `/v1/quota` | student | `{tier, daily:{used,limit,deepUsed,deepLimit,resetsAt}, monthly:{...}, grading:{used,limit}, globalState, poolState, spendSoftCapReached}`. `poolState` = the user's tier-pool ladder step (`normal`\|`pool85`\|`pool100`); `spendSoftCapReached` = the per-user monthly spend soft cap is hit (Haiku-only) (ADR-0035) |
| GET | `/v1/health` | public | Health |

### 4.5 analytics (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/events` | student | Batch `{events:[{name, ts, category: essential\|analytics\|deviceSignals, sessionId, courseId?, lessonId?, props{}, device?{}}]}` (≤ 50 events, ≤ 64 KB). Consent-gated, pseudonymised, sent to Firehose. Always returns `202 {accepted, dropped}` |
| POST | `/v1/anonymous-events` | public (route throttle 20 rps; WAF 60/5 min/IP via CloudFront) | Essential technical events with no identifiers: pre-login errors and the client telemetry beacon (errors, Web Vitals LCP/INP/CLS; `release` kept in logs only) (ADR-0040) |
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
| GET | `/v1/ical/{token}.ics` | ical-token, cacheable 15 min, route throttle 20 rps | `text/calendar; charset=utf-8`, `Referrer-Policy: no-referrer`. The token is a bearer secret: the URI path is redacted from WAF logs, edge logs for this path are not retained beyond the short `edge-logs` retention, and the token is listed in the data inventory (W2-32, ADR-0037 forensic-logging scope) |
| GET | `/v1/health` | public | Health |

### 4.8 notifications (HTTP API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/inbox` | student | Newest first, paginated |
| GET | `/v1/inbox/unread-count` | student | Badge. Fetched on navigation and visibility change, plus every 5 min while visible (§2.8, ADR-0040) |
| POST | `/v1/inbox/{notificationId}/read` | student | Mark one as read |
| POST | `/v1/inbox/read-all` | student | Mark all as read |
| GET | `/v1/preferences` | student | Per kind: reminders, digest, achievements, examResults, billing, product |
| PUT | `/v1/preferences` | student | Update |
| POST | `/v1/unsubscribe` | signed-token, route throttle 5 rps | RFC 8058 `List-Unsubscribe-Post` target |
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
| GET | `/v1/plans` | public, not edge-cached, route throttle 10 rps | **Fallback.** Plans and prices in SEK. Primary path: static `/config/plans.{locale}.json`, republished by billing on every price change (ADR-0034) |
| GET | `/v1/subscription` | student | `{tier, status, currentPeriodEnd, cancelAtPeriodEnd}` from DynamoDB. `?sync=true` (1/min) re-reads Stripe |
| POST | `/v1/checkout-session` | student, Idempotency-Key | `{priceId, locale}` → `{url}` (Stripe-hosted Checkout, `mode=subscription`) |
| POST | `/v1/portal-session` | student | `{url}` for the Stripe Customer Portal |
| POST | `/v1/webhooks/stripe` | stripe-sig, route throttle 20 rps | Raw body. Returns `200` after verify, dedup and enqueue; `400` on a bad signature. Stripe API calls elsewhere in billing use 3 s × 2 attempts inside the 10 s function (ADR-0032) |
| GET | `/v1/health` | public | Health |

### 4.11 admin (HTTP API, admin plane)

Every route writes `intent` and `outcome` audit records. A failed intent write returns `503 AUDIT_UNAVAILABLE`.

Timeouts (ADR-0032): HTTP API integration 30 s, CloudFront admin origin response timeout 30 s, `admin-bff` 28 s, port clients `requestTimeout` 18 s with 1 attempt. **Long operations** (CMS publish, event replay, DLQ and GDPR re-drive, admin export) return `202 {jobId}`; the client polls `GET /v1/jobs/{jobId}` (§2.8), and a completion handler writes the audit `outcome`. A sweeper (every 5 min) writes `outcome: UNKNOWN` for any intent with no outcome after 5 min, and alarms.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | admin:any | Identity, groups, MFA method |
| GET | `/v1/users` | admin:admin-support | Search `?q=` (email exact via hash, userId, Stripe customer). Audited as `account.search` |
| GET | `/v1/users/{userId}` | admin:admin-support | Overview: profile, tier, last activity, flags (no learning content). Audited as `pii.view` |
| POST | `/v1/users/{userId}/suspend` | admin:admin-support+stepup | `{reason}`: Cognito disable + global sign-out. Emits `user.suspended` |
| POST | `/v1/users/{userId}/reinstate` | admin:admin-support+stepup | Emits `user.reinstated` |
| POST | `/v1/users/{userId}/exports` | admin:admin-support+stepup | GDPR export on the user's behalf. Returns `202 {jobId, exportRequestId}` |
| DELETE | `/v1/users/{userId}` | admin:admin-support+stepup | GDPR erasure request `{reason}`. Pending until a second admin approves |
| POST | `/v1/gdpr/requests/{requestId}/approve` | admin:admin-super+stepup | Second-person approval (approver ≠ requester) |
| POST | `/v1/gdpr/requests/{requestId}/cancel` | admin:admin-support+stepup | Cancel an erasure during the 7-day grace. Emits `user.deletion.cancelled` |
| GET | `/v1/gdpr/requests` | admin:admin-support | Trackers with per-module status, stuck list |
| POST | `/v1/gdpr/requests/{requestId}/redrive` | admin:admin-super | Re-emit to failed modules. Returns `202 {jobId}` |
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
| POST | `/v1/cms/items/{itemId}/versions/{version}/publish` | admin:cms-reviewer | approved → published. **Asynchronous:** `content-admin-port` writes `PUBLISHJOB#` and sends to `content-publish-q`, returning `202 {jobId}`. The publisher builds the bundle (lesson, `catalog.json`, `outline.json`), packs and invalidation, then emits `content.published` (ADR-0032, ADR-0034) |
| POST | `/v1/cms/items/{itemId}/unpublish` | admin:cms-reviewer | Emits `content.unpublished` |
| POST | `/v1/cms/assets/upload-url` | admin:cms-editor | Presigned S3 PUT (5 min; content type and size limited) |
| GET / POST | `/v1/cms/question-bank` | admin:cms-editor | Questions (answer key, tolerance, units, symbolic form, AI rubric with per-step caps) |
| PUT | `/v1/cms/question-bank/{questionId}` | admin:cms-editor | Versioned update |
| GET | `/v1/flags` | admin:admin-super | Feature flags (AppConfig) |
| PUT | `/v1/flags/{flagKey}` | admin:admin-super+stepup | Set and deploy |
| GET | `/v1/maintenance` | admin:admin-support | Per-module state |
| PUT | `/v1/maintenance/{module}` | admin:admin-super+stepup | `{enabled, until, message_en, message_sv}`. Writes the SSM parameter `/qmath/{env}/maintenance/{module}` (server side) and `client.json` (UI) (ADR-0030) |
| GET | `/v1/health` | admin:admin-support | Alarm states, p95, 5xx, DLQ depths, breaker states, monthly availability SLI (cached 5 min) (ADR-0040) |
| GET | `/v1/costs` | admin:admin-super | MTD AWS cost (daily CE snapshot) by service, module and account, plus AI spend vs cap |
| GET / PUT | `/v1/ai/spend-cap` | admin:admin-super (+stepup for PUT) | Global cap, pools, tier quotas, per-user spend soft caps (AppConfig `ai-limits`). The cap is recomputed monthly by `admin-cost-snapshot` (ADR-0030); PUT is the RB-08 override, deployed to the unmonitored `prod-emergency` environment. The schema enforces global cap = Σ pool caps (ADR-0035). Emits `ai.cap.changed` |
| GET | `/v1/ai/needs-review` | admin:grader or admin:admin-support | AI-graded items in `NEEDS_REVIEW` (including guardrail interventions, never 0 points) and student review requests, with queue age (5-working-day SLA, ADR-0036) |
| POST | `/v1/ai/needs-review/{requestId}/{questionId}/decision` | admin:grader | `{score, feedback}`. Final human score; the item stops being `provisional`. Audited (ADR-0036) |
| GET | `/v1/ops/dlqs` | admin:admin-super | DLQs with depths |
| POST | `/v1/ops/dlqs/{queue}/redrive` | admin:admin-super+stepup | `StartMessageMoveTask`. Returns `202 {jobId}` |
| POST | `/v1/ops/event-replays` | admin:admin-super+stepup | Archive replay `{from, to, ruleArns[]}`. Returns `202 {jobId}`. Consumers skip side effects for replayed events (`replay-name`, ADR-0033) |
| GET | `/v1/jobs/{jobId}` | admin:any (the job's own group) | Long-operation status `{jobId, kind (publish\|replay\|redrive\|export), status (QUEUED\|RUNNING\|SUCCEEDED\|FAILED), startedAt, finishedAt?, result?, error?}` (ADR-0032) |
| GET | `/v1/audit` | admin:auditor | `?actor=&target=&action=&from=&to=` over the `AUDIT#` index. Full record on demand. The query itself is audited as `audit.query` |

### 4.12 auth token handler (same origin, `/api/auth/*`)

`auth-token-handler` Lambda (ADR-0038). It talks to the Cognito token and revocation endpoints for the `student-spa` client. The refresh token is kept only in the cookie `__Host-qm_rt` (`HttpOnly; Secure; SameSite=Strict; Path=/api/auth`); the SPA holds the access and ID tokens in memory only. The admin SPA is out of scope (keeps `sessionStorage`). WAF `rl-auth` applies via CloudFront; all routes are `CachingDisabled` and `Cache-Control: no-store`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/token` | public | PKCE code exchange `{code, codeVerifier, redirectUri}` → `200 {accessToken, idToken, expiresIn}` and `Set-Cookie: __Host-qm_rt=…`. The refresh token is never returned in the body |
| POST | `/api/auth/refresh` | rt-cookie | Refresh → `200 {accessToken, idToken, expiresIn}`; rotates the cookie (refresh-token rotation on). `401 UNAUTHENTICATED` and the cookie is cleared if the refresh token is invalid or revoked |
| POST | `/api/auth/logout` | rt-cookie | Revokes the refresh token with Cognito, clears the cookie. `204` |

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

**Pre-stream errors** come back as normal `application/problem+json` with no stream: `400`, `401`, `403 TIER_REQUIRED`, `409` (another stream is active for this user), `423 IN_EXAM`, `429 QUOTA_EXCEEDED` (`extra.scope`), `503 TUTOR_BUSY` (reservation `TransactionConflict` after 3 retries; never 429), `503 TUTOR_UNAVAILABLE`, `503 MAINTENANCE`.

**Degradation instead of 429** (ADR-0035). The ladder runs per tier pool as well as globally, and the outcome is reported in `meta.degraded`/`degradedReason`, not as an error:
- tier pool ≥ 85 %: R3 for that tier moves to Haiku at high effort (`pool85`);
- tier pool at 100 %: that tier gets Haiku-R1 only (`pool100`);
- per-user monthly spend soft cap reached (paid USD 1.50, free USD 0.30): that user is Haiku-only (`userSoftCap`);
- global ladder (ADR-0015) unchanged: `cap85`, `cap95`; at global 100 % the request fails with `429 QUOTA_EXCEEDED` (`extra.scope: global`).

**Stream** (`200`, `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store`, `X-Accel-Buffering: no`):
```
event: meta
data: {"messageId":"msg_01J...","route":"R2","model":"haiku-5.5","promptVersion":"tutor-r2@14","degraded":false,"degradedReason":null}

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
| `meta` | First frame (≤ 1 s) | `messageId`, `route` (`R1`\|`R2`\|`R3`\|`OFFTOPIC`\|`REFUSED`; an input guardrail intervention yields `REFUSED`), `model`, `promptVersion` (also stored on the Q&A record and on `tutor.question.answered`, ADR-0036), `degraded`, `degradedReason` (`cap85`\|`cap95`\|`pool85`\|`pool100`\|`userSoftCap`\|`fallback`\|`breaker`) |
| `delta` | Each text chunk | `text`: Markdown with `$…$` / `$$…$$` LaTeX. Thinking is never streamed |
| `: ping` | SSE comment **every 15 s** with no other frame | Keeps the CloudFront 60 s origin read timeout from firing |
| `done` | Normal end | `finishReason` (`end_turn`\|`max_tokens`), `usage`, `quotaRemaining`. There is no `guardrail` value: output is not screened inline; it is sampled asynchronously (ADR-0036) |
| `error` | Mid-stream failure | `{code: "MODEL_TIMEOUT"\|"MODEL_ERROR"\|"INTERNAL", retryable: bool, message{en,sv}}`. The reservation is released and the question is not counted |

Client rules:
- Use `fetch` + `ReadableStream` (not `EventSource`, which cannot POST).
- Abort if there is no frame for 45 s.
- Render KaTeX only when the delimiters are balanced, using `@qmath/render` with HTML disabled.
- The stream ends after `done` or `error`. Limits: first token ≤ 10 s, total ≤ 60 s of generation, integration timeout 120 s, `tutor-stream` function timeout 125 s (ADR-0032).
