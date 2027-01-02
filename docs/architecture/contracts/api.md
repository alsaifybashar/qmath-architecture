# Qmath — REST API contract

> Normative route catalogue for every module. The machine-readable form is OpenAPI 3.1 per module in `packages/contracts/api/{module}.yaml`. CI fails a PR that removes a route or field, or adds a required field, without a new version (`/v2`).
> Platform: Next.js route handlers on Vercel (functions in `fra1`) over Supabase in `eu-central-1` ([ADR-0043](../adr/ADR-0043-managed-platform-vercel-supabase.md), [ADR-0050](../adr/ADR-0050-region-frankfurt.md), [README](../README.md) §4.2). Route names, auth values, codes and payloads are unchanged from design v1.1; only the mechanisms behind them changed.

## 1. Base URLs and topology

| App | Public base URL | Served by | Auth |
|---|---|---|---|
| Student | `https://app.qmath.<tld>/api/{module}/v1/...` | Vercel project `qmath-web` (`apps/web`), route handlers at `app/api/{module}/v1/...` | Supabase JWT with `qm:uid` |
| Admin | `https://admin.qmath.<tld>/api/admin/v1/...` | Vercel project `qmath-admin` (`apps/admin`), Vercel Firewall IP allowlist | Supabase JWT at `aal2` + row in `admin.admins` |

- `{module}` ∈ `profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`.
- The UI and the API share one origin per app, so there is no CORS. The browser talks directly to Supabase Auth for sign-in (§4.1); that is the only cross-origin call.
- Every route handler runs inside the `@qmath/server` wrapper: correlation ID, body limit, maintenance check, auth check (`@qmath/authz`), idempotency, problem+json.
- Internal routes `POST /api/internal/consumers/{module}` and `POST /api/internal/jobs/{job}` are called only by `pg_cron`/`pg_net` with the shared consumer secret (`Authorization: Bearer <secret>`), return `401` otherwise, and are not part of the public contract.
- Rate limits are Vercel Firewall rules keyed on IP. They replace the AWS route throttles and WAF rate rules (gap G3).
- All traffic uses TLS 1.2+ with HSTS.
- Dev uses `app.dev.qmath.<tld>` and `admin.dev.qmath.<tld>`; Vercel preview deployments use their `*.vercel.app` URLs against the dev Supabase project.

## 2. Conventions

### 2.1 Auth values

| Value | Meaning |
|---|---|
| `public` | No JWT. A Vercel Firewall rate limit applies (requests per minute per IP): health 300, plans 600, anonymous-events 1,200, iCal 1,200, unsubscribe 300, Stripe webhook 1,200, Resend webhook 1,200. |
| `student` | Supabase **access token** (`Authorization: Bearer`, or the Supabase SSR session cookie set by `@supabase/ssr`, `HttpOnly`, `Secure`, `SameSite=Lax`). `@qmath/authz` verifies the signature (project JWKS), `iss`, `aud = authenticated`, `exp`, and requires `qm:uid`. Tokens live 1 h; refresh-token rotation is on. |
| `student+tier` | `student` plus a server-side entitlement check against the module's own entitlement copy. The JWT `qm:tier` claim is never trusted for access. |
| `student (auth_time ≤ 5 min)` | Recent re-authentication required: the session's last sign-in or MFA verification (`amr` timestamps) is ≤ 5 min old. Otherwise `401 REAUTH_REQUIRED`, and the UI re-prompts for the password or a social sign-in. For an account with a verified second factor these routes, and the download link of `GET /v1/me/exports/{exportRequestId}`, also need `aal = aal2`; otherwise `401 STEP_UP_REQUIRED`. |
| `admin:<group>` | Supabase access token at `aal = aal2`, plus a row in `admin.admins` whose `roles` contain the group (`admin-super` satisfies any admin group). Roles: `admin-super`, `admin-support`, `admin-finance`, `cms-editor`, `cms-reviewer`, `auditor` (`grader` is retired with human review, ADR-0047). Served only by the admin app. A caller without an `admin.admins` row gets `403 FORBIDDEN` first, so a student never reaches step-up; an admin token without `aal2` gets `401 STEP_UP_REQUIRED`. |
| `admin:<group>+stepup` | As above, plus a TOTP verification in the last 10 min (`amr` method `totp`). Otherwise `401 STEP_UP_REQUIRED`. |
| `stripe-sig` | `Stripe-Signature` HMAC over the raw body (300 s tolerance). Firewall rate limit as for `public`. |
| `ical-token` | Opaque 256-bit token in the path, stored as SHA-256. The token is a bearer secret: the path is redacted from application logs (see §4.7). |
| `resend-sig` | Email-provider (Resend) webhook signature: Svix headers `svix-id`, `svix-timestamp`, `svix-signature` over the raw body, verified with the Svix scheme: HMAC-SHA256 over `<svix-id>.<svix-timestamp>.<raw body>`, keyed with the base64 part of the `whsec_` secret; any `v1` signature in the header may match; `svix-timestamp` within ±300 s. Firewall rate limit as for `public`. |
| `signed-token` | HMAC-signed token in the `?token=` query or in the body (unsubscribe). The token is a bearer secret: the query string is redacted from application logs and Sentry. |

`userId` always comes from the JWT `qm:uid` claim (internal `qmathUserId`, ADR-0026), never the Supabase auth user ID (`sub`). It is never read from the path or body on student routes. The claim is set only by the Supabase custom access-token hook from `profile.identity_map`, which fails token issuance rather than issue a token without it; `@qmath/authz` rejects any token that lacks `qm:uid` with `401 UNAUTHENTICATED` and never derives a user ID from `sub` (ADR-0028).

### 2.2 Requests and responses
- Bodies use `application/json; charset=utf-8` unless noted. Timestamps are RFC 3339 UTC. IDs are ULIDs, including `userId` (`qmathUserId`).
- Locale comes from `Accept-Language` (`en` or `sv`), with the profile locale as fallback. Bilingual fields are `{ "en": "...", "sv": "..." }`.
- Every response carries `x-correlation-id` (accepted from the client or generated). It propagates into events as `meta.correlationId`.
- Body limits, enforced by `@qmath/server` before parsing: 16 KB for most routes, 64 KB for analytics, 2 MB for admin CMS saves, 256 KB for the Stripe webhook (`POST /api/billing/v1/webhooks/stripe`; Stripe event payloads can exceed 16 KB, ADR-0047).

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
| `FORBIDDEN` | 403 | |
| `TIER_REQUIRED` | 403 | Premium feature on the free tier |
| `NOT_FOUND` | 404 | |
| `CONFLICT` / `EXAM_CLOSED` / `IDEMPOTENCY_KEY_REUSED` | 409 | |
| `IN_EXAM` | 423 | Tutor locked during an active exam |
| `QUOTA_EXCEEDED` | 429 | A user or global quota is genuinely exhausted. `extra.scope` = `daily` \| `monthly` \| `deep` \| `grading` \| `global`. An exhausted **tier pool** degrades instead of returning 429 (§5, ADR-0035) |
| `RATE_LIMITED` | 429 | Vercel Firewall rate limit or an in-app limit; `Retry-After` |
| `MAINTENANCE` | 503 | `extra: {module, until}`, bilingual message, `Retry-After` |
| `TUTOR_UNAVAILABLE` / `BILLING_UNAVAILABLE` / `AUDIT_UNAVAILABLE` / `DEPENDENCY_UNAVAILABLE` | 503 | Breaker open, kill switch, or dependency down |
| `TUTOR_BUSY` | 503 | The AI spend reservation hit a Postgres serialization failure or lock timeout and 3 jittered retries failed. `Retry-After` (a few seconds). A conflict is **never** reported as `429` (ADR-0035) |

### 2.4 Pagination
- Cursor-based: `?cursor=<opaque>&limit=<1..50>` (default 20).
- Response: `{ "items": [...], "nextCursor": "..." | null }`.

### 2.5 Idempotency
- Mutating routes accept `Idempotency-Key` (UUID or ULID, ≤ 64 chars). The key is stored in the module's `idempotency_keys` table (key, request hash, response, `expires_at`) for 24 h (Stripe operations 30 d); `@qmath/server` handles it.
- A replay with the same key and body returns the original response. The same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- **Mandatory on:** `POST /exams/v1/exams`, `POST /exams/v1/exams/{id}/submit`, `POST /billing/v1/checkout-session`, `POST /admin/v1/users/{id}/refunds`, `POST /admin/v1/users/{id}/subscription/cancel`.

### 2.6 Maintenance and versioning
- A module in maintenance mode returns `503 MAINTENANCE` on all routes except `GET /v1/health` and admin routes. The server-side flag is the module's own copy in `<module>.maintenance_state`, kept from `config.deployed` events (30 s cache; modules never read `admin.maintenance`). `/api/config/client.json` is the UI source and is derived from `admin.maintenance` (FR-ADM-06). `config.deployed` carries no end time yet, so `extra.until` is `null` and `Retry-After` is the default.
- Breaking changes need a new path version (`/v2`), served in parallel for at least one release.
- **Pre-launch retirement** (ADR-0047): while no client is released, a route or schema property that is already marked `deprecated` on `main`, or an enum value listed in its schema's `x-deprecated-values`, may be removed without a `/v2`. The contract compatibility check (`compat`) enforces this: the deprecation must already be on the base branch the PR is compared with. It covers OpenAPI only; event schemas still need a `.v2` (events.md §1). The check cannot tell when launch happens, so this rule is taken out of `compat` before the first public release.

### 2.7 Health
Every module exposes `GET /v1/health` (`public`, firewall rate limit). It returns `{"status":"ok","module":"...","version":"<sha>"}` and checks only a `select 1` on the module's schema and configuration (environment variables present). It never calls Bedrock or Stripe. The external uptime monitor checks the static `/health.json` plus the profile and billing health routes (README §13).

### 2.8 Client polling and timeouts
- **Asynchronous results** (exercise attempts, exam results, exports, erasure status, admin jobs): poll with backoff 2 → 4 → 8 s, then capped at 30 s; stop after 5 min and show a "still grading / still processing" state with a manual refresh (ADR-0040).
- **Unread count:** fetched on navigation and on `visibilitychange` to visible, plus every 5 min while visible (not every 60 s) (ADR-0040).
- **Timeout budgets** (ADR-0032 intent): Vercel function timeout > route budget ≥ Σ(downstream timeout × attempts) + 1 s. Student routes: budget 10 s, function `maxDuration` 15 s. Admin routes: budget 25 s, `maxDuration` 30 s, calls into module admin interfaces ≤ 18 s; any admin operation that cannot finish inside that budget returns `202 {jobId}` (§4.11). The tutor stream has `maxDuration` 120 s (§5).
- **Compression:** Vercel compresses API JSON responses when `Accept-Encoding` allows it (never SSE). `@qmath/server` does not compress.

---

## 3. Caching

Vercel's CDN caches only responses whose `Cache-Control` allows it. API responses are `private, no-store` by default, so **no API response is shared-cached by user or locale**; locale-dependent public data is published as static `{locale}` bundles instead (ADR-0012, ADR-0034 intent).

| Path | Cache |
|---|---|
| `/api/tutor/*` | `no-store`, no compression (SSE) |
| `/api/planner/v1/ical/*` | `public, s-maxage=900` (15 min), key = URI. Path redacted from logs (§4.7) |
| `/api/content/v1/courses*`, `/api/billing/v1/plans` | `no-store`. API fallbacks only; clients read the static bundles below |
| All other `/api/*` | `private, no-store`. Compressed by Vercel (§2.8) |
| `/content/v1/{locale}/catalog.json`, `/content/v1/{locale}/search.json`, `/content/v1/{locale}/courses/{courseId}/outline.json`, `/content/v1/{locale}/courses/{courseId}/formulas.json` | Static bundles written by the content publisher, served by the `/content/v1/[...path]` route from Supabase Storage. `public, s-maxage=300, stale-while-revalidate=600, stale-if-error=86400`, purged on publish. Each course in `catalog.json` (and in `GET /api/content/v1/courses`) lists `topics[]` `{topicId, title, hasExercises, bookSections?}`, which names the `topicId`s of adaptive: only topics of an item that is published in at least one language, so a draft's topic stays private and a topic whose items are all unpublished drops out. `hasExercises` is true when a free exercise on the topic is live in this locale, in a free live lesson of the course, so every student can open it. False covers a topic with only premium exercises too. A file written before the field existed lacks it: then it is not known. `bookSections` (absent when empty) holds up to 5 `{bookId, sectionId, title}`: sections of the library that explain the topic. One can be gone from its book, so a page may show the links at once, and removes one when `book.json` does not list the section or cannot be read. `search.json` is `{locale, lessons[]}` with `{lessonId, courseId, title, premium, topics[], headings[]}` for every lesson published in the locale: the topic names of the lesson and its published exercises, and the lesson's `#` headings as Markdown, never other lesson text. It is rewritten together with `catalog.json`: when a lesson, exercise or exam question is published or unpublished, and when the `bookSections` of a topic are saved. A renamed topic reaches both files then. `formulas.json` is `{locale, courseId, title, lessons[], premiumFormulas}` with `{lessonId, title, markdown}` for each published free lesson that has formulas, in outline order: `markdown` is its `:::formula` blocks and nothing else. `premiumFormulas` says that premium lessons have more. It is rewritten when a lesson of the course is published or unpublished. `outline.json` has `formulas: true` when any published lesson, free or premium, has a formula |
| `/config/plans.{locale}.json` | Written by billing whenever a price changes. Same headers, purged on change |
| `/content/v1/premium/*` | Immutable; the edge middleware checks the HMAC entitlement cookie from `GET /content/v1/access` before serving. `private, max-age=31536000, immutable` |
| `/content/v1/*`, `/media/*` | `public, max-age=31536000, immutable` (content-hashed paths) |
| `/api/config/client.json` | `public, s-maxage=60` |
| `/health.json` | Static file |

---

## 4. Route catalogue

### 4.1 profile — auth/profile module

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | student | Profile: displayName, firstName, lastName, dateOfBirth, university, studyYear (1–6, 6 is year 6 or later), program, locale, timezone, theme, tier, consent summary, createdAt. The six student details are absent until given |
| PATCH | `/v1/me` | student | Update displayName, the student details, locale (`en`/`sv`), timezone, theme. displayName, locale and timezone emit `user.updated` |
| GET | `/v1/me/consent` | student | Current consent categories and policy version |
| PUT | `/v1/me/consent` | student | `{analytics, deviceSignals, marketingEmail, policyVersion, bannerHash}`. Appends to the ledger. Emits `user.consent.changed` |
| POST | `/v1/me/exports` | student (auth_time ≤ 5 min) | Request a GDPR export. Returns `202 {exportRequestId}` |
| GET | `/v1/me/exports` | student | The caller's exports, newest first, paginated (§2.4): `{items, nextCursor}`. Items are export statuses without `downloadUrl` |
| GET | `/v1/me/exports/{exportRequestId}` | student | Status. When ready, returns a 15-minute signed download URL (Supabase Storage) |
| DELETE | `/v1/me` | student (auth_time ≤ 5 min) | Self-service erasure, with typed confirmation in the body `{confirm:"DELETE"}`. Returns `202 {erasureRequestId, executeAt}` (7-day grace). The auth user is banned and its sessions revoked immediately |
| GET | `/v1/me/erasure/{erasureRequestId}` | student | Erasure status (works until finalisation) |
| GET | `/v1/health` | public | Health |

Sign-up, sign-in, federation (Google, Microsoft, Apple), MFA enrolment and verification, password reset, refresh and sign-out use Supabase Auth directly through `@supabase/ssr` (OAuth 2.0 code + PKCE; the code exchange runs in the app's `/auth/callback` route so the session lands in `HttpOnly` cookies). There are no Qmath routes for them.

### 4.2 content

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/courses` | public, not cached | **Fallback.** Catalogue for a locale. Primary path: static `/content/v1/{locale}/catalog.json` |
| GET | `/v1/courses/{courseId}` | public, not cached | **Fallback.** Outline: chapters, lessons, free/premium flags. Primary path: static `/content/v1/{locale}/courses/{courseId}/outline.json` |
| GET | `/v1/courses/{courseId}/lessons/{lessonId}` | student+tier | API fallback for the published lesson body (the primary path is the static bundle) |
| GET | `/v1/lessons/{lessonId}/exercises` | student+tier | Exercise stems, `hints` and metadata (no answers). `grid` `{rows, cols}` is the size of a matrix or basis answer, written `1;2\|3;4` (ADR-0064). An exercise with random numbers has `randomNumbers: true` and an empty `stem`: its text, with the student's numbers, comes from exams (`GET /exams/v1/exercise-draws`, or an attempt) |
| GET | `/v1/exercises` | student+tier | `?ids=` (1–50 exercise IDs, separated by commas). The same shape, random numbers included, in the order of `ids`. Exercises that are not published, or that are premium (themselves or their lesson) for a caller without the entitlement, are left out (ADR-0055) |
| GET | `/v1/access` | student | Issues the HMAC-signed entitlement cookie `__Host-qm_ent` for `/content/v1/premium/*`, scoped to the tier (24 h). `204` with `Set-Cookie` |
| PUT | `/v1/progress/lessons/{lessonId}` | student | `{status: started\|completed, timeSpentSec, lastSection}`. The first `completed` emits `lesson.completed` |
| GET | `/v1/progress` | student | Progress per course |
| GET | `/v1/progress/courses/{courseId}` | student | Per-lesson progress |
| GET | `/v1/notes` | student | On all four notes routes the optional header `x-qmath-page-owner` holds the `qmathUserId` that the page was made for. It is a check, never the identity (§2.1), and is not logged: when it differs from `qm:uid`, because another student has signed in since, the answer is `401 UNAUTHENTICATED`. The caller's notes and bookmarks in lessons, last changed first; `?cursor=&limit=`. Also of lessons that are unpublished or premium. Of the lesson it holds only the title, `null` while it is not published in this language |
| GET | `/v1/notes/lessons/{lessonId}` | student | `{lessonId, text, version, bookmarked}`: the caller's own note, empty when there is none |
| PUT | `/v1/notes/lessons/{lessonId}` | student | `{text, version}`: plain text, at most 4,000 characters; an empty text removes the note. `409 CONFLICT` when the note has changed since `version`. An `Idempotency-Key` is ignored: a repeat changes nothing, and the stored response would be a copy of the note |
| PUT | `/v1/notes/lessons/{lessonId}/bookmark` | student | `{bookmarked}`. An `Idempotency-Key` is ignored: a repeat changes nothing |
| GET | `/v1/annotations` | student | The caller's marks in the books of the library, last changed first: `?bookId=&sectionId=&kind=&cursor=&limit=`, each optional, `sectionId` only with `bookId`. The rules for marks are below this table |
| PUT | `/v1/annotations/{annotationId}` | student | Make a mark, change its colour, or save its comment: one of the three in one request |
| DELETE | `/v1/annotations/{annotationId}` | student | `?version=`. `204`, also when there is no such mark. `409 CONFLICT` when the mark has a comment with another version |
| GET | `/v1/reading-positions/{bookId}` | student | `{bookId, sectionId}`: the last section read, `null` when there is none |
| PUT | `/v1/reading-positions/{bookId}` | student | `{sectionId}`. The last one wins; the same again changes nothing. Returns `{bookId, sectionId}`. `409 CONFLICT` with `extra.reason` `POSITION_LIMIT` for a new book when the student has a position in 200 books; a position that exists can always move |
| GET | `/v1/health` | public | Health |

**Marks in books** (ADR-0067). The five routes above take the header `x-qmath-page-owner` like the notes routes. They ignore an `Idempotency-Key`, because a stored response would be a copy of the text. The server does not know the books: it checks the form of an ID (`docs/plans/library/format.md`), never that it exists. A path ID of another form is `404`.

A mark in a response always has all of these fields: `{annotationId, kind, bookId, edition, sectionId, startBlock, startOffset, endBlock, endOffset, quote, colour, comment, version}`. `version` belongs to the comment only: a new one for each saved text, `null` without a comment. For a `bookmark` the place, `quote` and `colour` are `null` and `comment` is `""`. `quote` and `comment` are plain text, never HTML. A character is a Unicode code point, in every limit and every offset, not a UTF-16 unit as in `String.length`. In offsets and in `quote` a formula is one character; `quote` writes it as U+FFFC. Half a surrogate pair is stored as U+FFFD.

| To | Send | Rules |
|---|---|---|
| highlight | `PUT` `{kind:"highlight", bookId, edition, sectionId, startBlock, startOffset, endBlock, endOffset, quote, colour}` | The page makes `annotationId`: a new ULID in capital letters. All fields are required. Offsets are 0 to 1,000,000, and `endOffset` is the first character after the mark. The server checks that the end comes after the start only within one block. `quote` is 1 to 500 characters: the page cuts a longer passage, never within a character. `colour` is `important`, `unsure` or `learned` |
| bookmark | `PUT` `{kind:"bookmark", bookId, edition, sectionId}` | One per student and section. When another device made it already, the answer is that bookmark, so **go on with the `annotationId` of the response** |
| change the colour | `PUT` `{colour}` | No version. The last choice wins, and the comment is not touched |
| save a comment | `PUT` `{comment, version}` | At most 4,000 characters. `version` is that of the comment the text was written on, `null` when there was none. An empty text removes the comment. The colour is not touched. A new highlight with a comment is two requests: first the highlight, then the comment with `version: null` |
| delete | `DELETE` `?version=` | `version` is that of the mark as the page shows it, and is left out when it is `null` |

So a colour changed on one device and a comment on another are both kept: a page sends only what the student changed. The place, `quote` and `edition` of a mark never change; to move a mark, make a new one and delete the old. A repeat right after the first request changes nothing: creating again with the same place answers `200` with the mark as it is now, also when its colour or comment has changed since, and the comment that is stored already is not saved again.

**One after another.** A page sends the requests for one mark one after another: the next one goes when the one before is answered or given up, never beside it. An old copy that arrives late, after a later change, is a new request to the server: a create brings back a deleted mark, a comment with `version: null` brings back a cleared comment, and a colour brings back the older colour.

**The list** is ordered by the last change. A mark that is changed while a page loads the next part can move past it and be missing until the next load. So a page never takes "not in the list" for deleted; only its own `DELETE`, or a `404` to a change, says that.

Answers other than `200` and `204`:

- `404` to `{colour}` or `{comment}`: the student does not have this mark, for example because another device deleted it. The ID of another student's mark gives the same. A page that still holds the text can create the mark again and then save the comment.
- `409 CONFLICT` with `extra.reason`. `COMMENT_CHANGED`: the comment has another version and another text, or a delete did not name its version. The answer never holds a text, so the page reads the list of the section again and lets the student choose. `ID_USED`: the student has a mark with this ID in another place; make a new ID. `MARK_LIMIT`: the student has 2,000 marks in this book or 20,000 in all books, bookmarks included; `extra.limit` holds the number, and `message` says which in both languages and can be shown. A page shows these three at once and never sends the request again by itself: the same request gets the same answer. `POSITION_LIMIT` (`extra.limit` 200) is only for a reading position; its `message` can be shown too.
- `400` names the wrong field in `extra.errors[]` and never repeats a value. A colour or a comment on a bookmark is `400`.

### 4.3 exams

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/exercise-draws` | student+tier | `?ids=` (1–50 exercise IDs, separated by commas). For each published exercise with random numbers: `{exerciseId, draw, stem}`, the question with the numbers of the caller's next draw, in the order of `ids`. `draw` names the version of the question and the number of the draw. Exercises without random numbers are left out, and so are premium exercises without a premium entitlement (exams' own copy). Nothing is stored; the same draw comes back until the caller has another attempt with random numbers or the question gets a new version. The same `draw` always means the same numbers |
| POST | `/v1/exercises/{exerciseId}/attempts` | student+tier | Submit `{answer, draw?, durationSec?, hintsUsed?}`. `durationSec` (0 to 3600) is the seconds from the first sight of the exercise to the send, counted only while the page is visible, and `hintsUsed` (0 to 3) the hints opened since the last accepted answer. A value out of range is clamped, one that is not a number is `400`, and a missing one is 0 (an old browser). They are stored with the attempt and come out in `exercise.attempted` and the export; neither changes the grade, `durationSec` never changes mastery, and `hintsUsed` lowers the evidence of a fully right first attempt (README §5.6). The exam autosave route takes no such field: it still refuses unknown fields. An exercise with random numbers needs `draw`: the next one of `GET /v1/exercise-draws`, or one that the caller already has an attempt with, which is graded against the question of that attempt. Without it the answer is `400`; any other is `409 CONFLICT` with the present `{draw, stem}` in `extra` (only `stem` when the exercise has no random numbers any more), and nothing is stored. An attempt with random numbers comes back with its `stem` and `draw` here and on the three routes below. Synchronous grading (MC, T/F, numeric with tolerance and units, symbolic via SymPy; grader 4 s < client 5 s, 1 attempt < route budget 10 s < `maxDuration` 15 s) returns `200 {status, correct, score, maxScore, feedback, solution}`, with `status` `GRADED`, or `UNDETERMINED` for an answer that cannot be read (0 points, not retried, ADR-0047); the step-by-step `solution` comes with every attempt, right or wrong (ADR-0047). `feedback` is the author's text when a wrong answer is a typical error of the question, and says when only the constant of an antiderivative is missing or a matrix has another size (ADR-0064); no field says which error it was. The final answer is always checked in code first; a correct one gets full marks with no AI call. An AI-graded type whose final answer is wrong or cannot be checked returns `202 {attemptId, status:"GRADING_AI", solution}` (ADR-0047). A symbolic grader **timeout or throttle** returns `202 {attemptId, status:"GRADING_DEFERRED"}` and the item is queued to `pgmq` queue `exams_symbolic`; poll `GET /v1/exercise-attempts/{attemptId}` (§2.8). `UNDETERMINED` is returned only when the answer genuinely cannot be parsed (ADR-0032) |
| GET | `/v1/exercises/{exerciseId}/attempts` | student | Attempt history. `solution` is the one of the question that was answered, also after a new version; it is omitted for a premium exercise when the caller has no premium entitlement (exams' own copy) |
| GET | `/v1/exercise-attempts/{attemptId}` | student | Poll an async attempt (`GRADING_DEFERRED` / `GRADING_AI` → `GRADED` or `NOT_GRADED`). Returns the step-by-step `solution` on every attempt and the AI step feedback (`steps[]`) when AI-graded. `NOT_GRADED` means the AI could not grade the answer within the retry window (ADR-0047 point 7), or the symbolic check did not finish within its expiry window (7 days). AI grades are final (ADR-0047). `solution` is omitted for a premium exercise when the caller has no premium entitlement (exams' own copy) |
| GET | `/v1/lessons/{lessonId}/exercise-attempts/latest` | student+tier | The caller's latest attempt at each published exercise of the lesson, so a grade and its feedback survive a reload. A page per §2.4, ordered by `exerciseId`; each item is the attempt as `GET /v1/exercise-attempts/{attemptId}` returns it (status, score, feedback including the AI's, `steps[]`, `solution`, `submittedAt`). Exercises without an attempt are left out, and so are premium exercises without a premium entitlement (exams' own copy). An unknown lesson returns an empty list. The lesson page calls it after render; a lesson never needs it to render (README §2) |
| GET | `/v1/mistakes` | student+tier | The exercises whose newest graded attempt of the caller was wrong (an unreadable answer too), newest first, a page per §2.4. Each item is that attempt as `GET /v1/exercise-attempts/{attemptId}` returns it, with the `topicIds[]` of the exercise. A right answer takes the exercise off the list; an attempt that waits for its grade, or is `NOT_GRADED`, does not. Unpublished exercises are left out, and so are premium ones without a premium entitlement (exams' own copy). The page asks `GET /content/v1/exercises` for the exercises, which also leaves out those of a lesson that is offline, so a page can come out shorter |
| GET | `/v1/exam-templates` | student | `?courseId=`. Duration, question count, pass ratio (ADR-0045), premium flag |
| POST | `/v1/exams` | student+tier, Idempotency-Key | Start `{templateId, mode: timed\|adaptive}`; `adaptive` is practice on the student's weak topics (weak-topic questions first, no pass mark, no `exam.graded`), and the response says `weakTopicsUnavailable: true` when the normal draw was used instead. The body field `practiceSet` is deprecated and always refused with `400` (ADR-0055). Returns `{attemptId, deadline, questions[]}` (randomised, no answers; a question's random numbers are already in its `stem`; `grid` `{rows, cols}` is the size of the answer when that is a matrix or a basis, sent as one string with `;` between cells and `|` between rows, ADR-0064). Stores `deadline`; the `exam-autosubmit` job (every minute) submits it after `deadline + 15 s`. Emits `exam.started` |
| GET | `/v1/exams` | student | Attempt history |
| GET | `/v1/exams/{attemptId}` | student | Status, remaining seconds (server clock), saved answers. Lazily submits an expired attempt (same flow as submit: symbolic items queued, `PARTIAL`). `403 TIER_REQUIRED` when the attempt is no longer `ACTIVE`, has a premium question and the caller has no premium entitlement (exams' own copy); a running attempt is always served; `GET /v1/exams/{attemptId}/result` stays available |
| PUT | `/v1/exams/{attemptId}/answers/{questionId}` | student | Autosave `{answer, typedAgoMs?}`. `typedAgoMs` (default 0) is how long before sending the answer was typed. Returns `409 EXAM_CLOSED` after deadline + 15 s, and `409 CONFLICT` with `extra.answer` when the server holds a different answer that was typed later; nothing is stored then |
| POST | `/v1/exams/{attemptId}/submit` | student, Idempotency-Key | Manual submit. Conditional `ACTIVE→SUBMITTED` first; MC, T/F and numeric items graded in process; symbolic items marked `PENDING_SYMBOLIC` and sent to `exams_symbolic`. Returns `200 {attemptId, gradingStatus:"PARTIAL", items[{questionId, status}]}` whenever any item is still pending (ADR-0032). Auto-submit (`exam-autosubmit`) follows the same flow and never calls the grader synchronously. Emits `exam.submitted` |
| GET | `/v1/exams/{attemptId}/result` | student | Per-question score, step feedback, `gradingStatus: COMPLETE\|PARTIAL\|GRADING_AI\|PENDING_AI`. Item `status`: `GRADED` \| `PENDING_SYMBOLIC` \| `GRADING_AI` \| `PENDING_AI` \| `NOT_GRADED` \| `UNDETERMINED` (parse failure only, 0 points). AI grades are final and count toward `passed` and mastery when they arrive. AI grading is retried for at most about 7 days (errors: 5 queue reads, then parked; no budget: parked at once; parked requests get up to 7 daily re-drives, `ai.cap.changed` re-drives not counted); meanwhile the item stays `GRADING_AI`/`PENDING_AI`. Only then does it become `NOT_GRADED` (the AI could not grade it). A `PENDING_SYMBOLIC` item becomes `NOT_GRADED` when the symbolic check did not finish within its expiry window (7 days after submission). A `NOT_GRADED` item is left out of `score` and `maxScore`; an attempt left with `maxScore` 0 is not passed (ADR-0047). Poll per §2.8 |
| GET | `/v1/exams/{attemptId}/review` | student | Per question: the step-by-step `solution` (Markdown + LaTeX, from the attempt's own copy of the question; from exams' question-bank projection for items older than that copy), the student's answer and, for AI-graded items, the AI step feedback (`steps[]`) stored by exams (only after `SUBMITTED`, ADR-0047). `403 TIER_REQUIRED` when the attempt has a premium question and the caller has no premium entitlement (exams' own copy); `GET /v1/exams/{attemptId}/result` stays available |
| GET | `/v1/health` | public | Health |

### 4.4 tutor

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

### 4.5 analytics

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/v1/events` | student | Batch `{events:[{name, ts, category: essential\|analytics\|deviceSignals, sessionId, courseId?, lessonId?, props{}, device?{}}]}` (≤ 50 events, ≤ 64 KB). Consent-gated, pseudonymised, inserted into `analytics.events_raw`. Always returns `202 {accepted, dropped}` |
| POST | `/v1/anonymous-events` | public (firewall rate limit 60 per 5 min per IP) | Essential technical events with no identifiers: pre-login errors and the client telemetry beacon (errors, Web Vitals LCP/INP/CLS; `release` kept in logs only) (ADR-0040) |
| GET | `/v1/health` | public | Health |

### 4.6 adaptive

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/dashboard` | student | Progress over time, strengths and weaknesses per topic, study habits, streak summary, `examResults` (`{date, share, passed}`, the last 10 final exam results, oldest first) and `examTopics` (`{topicId, lostPoints}`, at most 3 topics that lost most points over those exams; exams stored before the points per topic count only in `examResults`), both absent until the student has a final result, top recommendation, and `reviewToday`: the topics `{topicId, courseId, exerciseIds[]}` whose review is due, longest due first, at most 50. The page asks `GET /content/v1/exercises` which exercises the student can open; the island page counts the topics that have one. The review page makes one set from the first 5. Without a `topRecommendation`, `recommendationSnoozed: true` says that a still published one is snoozed |
| GET | `/v1/recommendations` | student | Ranked "study next" exercises, never the next lesson: the page takes that from the static outline (README §5.6). Items are `{type, id, courseId?, topicId?, reasonCode, reason{en,sv}}`. `topicId` is the topic an exercise is recommended for. `reasonCode` is `WEAK_TOPIC`, `EARLIER_TOPIC` (weak, and another weak topic builds on it, so it comes before that one) or `REVIEW_DUE` or `LESSON_FIRST`; more can come. `LESSON_FIRST` means two misses in a row on the topic and no new easy exercise left, so the student should read the lesson again first (`EARLIER_TOPIC` wins when both apply) |
| POST | `/v1/recommendations/{recommendationId}/dismiss` | student | `{snoozeDays?}` |
| GET | `/v1/mastery` | student | `?courseId=`. Mastery 0–1 per topic |
| GET | `/v1/insights` | student | Patterns and counts from the student's newest 1,000 exercise answers, computed on request and never stored (ADR-0063). `findings`: at most 3, in a fixed order, codes and numbers without text: `kind: claim` (`IMPROVING`, `FORGETTING`, `TOO_FAST`, `HINTS`) passed a test, `kind: fact` (`REVIEW_DUE`, `OPEN_MISTAKES`) is a count, given from 10 first tries. Also `firstTries`, `levels[]` `{difficulty, firstTries, right, groups[]}` with the right first tries in groups of 20, `mistakes` `{open, repaired}`, `reviewToday` as in the dashboard, and `topics[]` `{topicId, mastery, reviewOn?, lastPractisedOn?, answers, firstTries, right, rightWithHint, mistakes{open, repaired}, lastFive[]}` (Stockholm dates). A topic was never practised when it has no `reviewOn` and `answers` is 0 or absent; its mastery is then only the starting value. An exercise that moved to another topic can give that topic `answers` without a `reviewOn`. A finding can name a topic that is not in `topics[]`. `mistakes` counts only exercises the student can open now (published, and not premium without access). `open` counts the exercises of `GET /exams/v1/mistakes`, however old the answer; `repaired` those answered wrong, right now and not open. The page `/mistakes` can show fewer, as it leaves out the exercises of a lesson that is offline, which only content knows. An unreadable answer is left out of everything but `open`, and an exercise without a level counts as medium. When exams cannot be read within 1.5 s: `200` with `answersAvailable: false`, no findings, and without the fields that need the answers |
| POST | `/v1/practice-sets` | student | `{courseId, topicId?, size, focus: weak\|mixed}` → `{itemIds[], unattemptedCount}`: exercises to solve one by one with `POST /exams/v1/exercises/{exerciseId}/attempts`, the ones never attempted first. With `focus: weak` on a course, the new ones start with those whose topics the student has all met, one per topic in turn and the weakest first, and go on with the others. Both follow the order of the course's outline, or the order in which the exercises were created when that cannot be read. When more new ones exist than `size`, a fifth of a set of 10 or more is taken at random from further on and comes last. The repeats start with what went wrong, the longest ago first (README §5.6). Free for every student. The list can hold premium exercises; `GET /content/v1/exercises` leaves out those the caller cannot open (ADR-0055) |
| GET | `/v1/health` | public | Health |

### 4.7 planner

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/items` | student | `?from=&to=&type=`: tasks, deadlines, exam dates, study sessions |
| POST | `/v1/items` | student | `{type, title, dueAt, courseId?, reminders:[{offsetMin, channels:[email\|inapp]}]}`. Creates rows in `planner.reminders` (fired by the `planner-reminders` job) |
| PATCH | `/v1/items/{itemId}` | student | Update (recomputes reminders) |
| DELETE | `/v1/items/{itemId}` | student | Delete the item and its reminders |
| POST | `/v1/items/{itemId}/complete` | student | Emits `planner.item.completed` |
| GET | `/v1/habits` | student | Daily activity calendar, current and longest streak |
| GET | `/v1/ical-feed` | student | Whether a feed exists (the token is never shown again) |
| POST | `/v1/ical-feed` | student | Create or rotate. Returns the URL **once** |
| DELETE | `/v1/ical-feed` | student | Revoke |
| GET | `/v1/ical/{token}.ics` | ical-token, cacheable 15 min, firewall rate limit | `text/calendar; charset=utf-8`, `Referrer-Policy: no-referrer`. The token is a bearer secret: `@qmath/server` redacts the path from application logs and Sentry, and the token is listed in the data inventory |
| GET | `/v1/health` | public | Health |

### 4.8 notifications

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/inbox` | student | Newest first, paginated |
| GET | `/v1/inbox/unread-count` | student | Badge. Fetched on navigation and visibility change, plus every 5 min while visible (§2.8, ADR-0040) |
| POST | `/v1/inbox/{notificationId}/read` | student | Mark one as read |
| POST | `/v1/inbox/read-all` | student | Mark all as read |
| GET | `/v1/preferences` | student | Per kind: reminders, digest, achievements, examResults, billing, product |
| PUT | `/v1/preferences` | student | Update |
| POST | `/v1/unsubscribe` | signed-token, firewall rate limit | RFC 8058 `List-Unsubscribe-Post` target. The token comes in the `?token=` query string of the `List-Unsubscribe` URL (body `List-Unsubscribe=One-Click`), or in the body `{token}`. The query string is redacted from application logs and Sentry |
| POST | `/v1/webhooks/resend` | resend-sig (Svix headers), firewall rate limit | Raw body. Returns `200` after verifying the provider signature on the raw body, dedup on the provider event ID and enqueue to `notifications_feedback` (bounce or complaint); `400` on a bad signature. Logs provider event IDs only, never addresses |
| GET | `/v1/health` | public | Health |

### 4.9 gamification

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/island` | student | The island of this week (ADR-0059): `{weekStart, biome, xp, xpPerLevel, level, topics[{topicId, xp, strong}], today{date, xp, focusMin, selfReportedXp, selfReportedMax}, dailyGoal, focus?, reviewWeek?}`. Before the first XP of the week it is an empty level-1 island. Settles a focus session whose time is up. `reviewWeek` is the newest finished island, when the student has not reviewed it |
| GET | `/v1/islands` | student | Finished islands, newest first, paginated |
| GET | `/v1/islands/{weekStart}` | student | Week in review: the island, its topics, and XP and number by source. `404` when that week has no island |
| POST | `/v1/islands/{weekStart}/review` | student | Mark a finished island as reviewed. Repeating it changes nothing. `404` for this week or a week without an island |
| PUT | `/v1/goal` | student | `{dailyXp: 20\|40\|70}`. Counts from the next island |
| POST | `/v1/focus-sessions` | student | `{minutes: 15\|25\|45\|60\|90, topicId?}` → `201`. `409` while another one runs. It ends by itself |
| POST | `/v1/focus-sessions/{sessionId}/end` | student | End early → `{minutes, xp}`. Repeating it returns the same |
| PUT | `/v1/presence` | student | `{courseId}`: the student is on the course now → `{others, campuses[{campus: liu\|kth, students}], sharing, campus?}`. `campus` is where the student is counted now. Numbers are rounded down to 5; `others: 0` means fewer than 10, and a university below 10 is left out (ADR-0070). `404` where the study map is off |
| GET | `/v1/presence/sharing` | student | → `{share}`: whether the student chose to be counted at their university. `404` where the study map is off |
| PUT | `/v1/presence/sharing` | student | `{share, policyVersion}` → `{share}`. Be counted at the university whose network the student is on, or stop, which also removes the stored university. `404` where the study map is off |
| GET | `/v1/progress` | student | The last 371 days with study `{date, xp, focusMin}`, and XP and focus minutes by topic in that time |
| GET | `/v1/city` | student | **Deprecated** (ADR-0059). Level, buildings, population, available build points |
| POST | `/v1/city/placements` | student | **Deprecated** (ADR-0059). `{buildingType, x, y}`, validated server-side (points, grid) |
| GET | `/v1/achievements` | student | Unlocked and next attainable, with progress |
| GET | `/v1/points` | student | Ledger summary by source |
| GET | `/v1/health` | public | Health |

### 4.10 billing

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/plans` | public, not cached, firewall rate limit | **Fallback.** Plans and prices in SEK. Primary path: static `/config/plans.{locale}.json`, republished by billing on every price change |
| GET | `/v1/subscription` | student | `{tier, status, currentPeriodEnd, cancelAtPeriodEnd, complimentaryUntil}`: the effective tier from `billing.subscriptions` and live complimentary grants; `complimentaryUntil` is the grant's end or `null`. `?sync=true` (1/min) re-reads Stripe |
| POST | `/v1/checkout-session` | student, Idempotency-Key | `{priceId, locale}` → `{url}` (Stripe-hosted Checkout, `mode=subscription`) |
| POST | `/v1/portal-session` | student | `{url}` for the Stripe Customer Portal |
| POST | `/v1/webhooks/stripe` | stripe-sig, firewall rate limit | Raw body. Returns `200` after verify, dedup (`billing.stripe_events`) and enqueue (`billing_stripe`); `400` on a bad signature. Stripe API calls elsewhere in billing use 3 s × 2 attempts inside the 10 s route budget (ADR-0032) |
| GET | `/v1/health` | public | Health |

### 4.11 admin (admin app)

Every route writes `intent` and `outcome` audit records. A failed intent write returns `503 AUDIT_UNAVAILABLE`.

Timeouts (ADR-0032 intent): function `maxDuration` 30 s, route budget 25 s, module admin-interface calls ≤ 18 s with 1 attempt. **Long operations** (CMS publish, event replay, DLQ and GDPR re-drive, admin export) return `202 {jobId}`; the client polls `GET /v1/jobs/{jobId}` (§2.8), and a completion handler writes the audit `outcome`. A sweeper (every 5 min) writes `outcome: UNKNOWN` for any intent with no outcome after 5 min, and alarms.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/v1/me` | admin:any | Identity, roles, MFA factors |
| GET | `/v1/users` | admin:admin-support | Search `?q=` (email exact via hash, userId, Stripe customer). Audited as `account.search` |
| GET | `/v1/users/{userId}` | admin:admin-support | Overview: profile, tier, last activity, flags (no learning content). Audited as `pii.view` |
| POST | `/v1/users/{userId}/suspend` | admin:admin-support+stepup | `{reason}`: bans the Supabase auth user and revokes all sessions. Emits `user.suspended` |
| POST | `/v1/users/{userId}/reinstate` | admin:admin-support+stepup | Emits `user.reinstated` |
| POST | `/v1/users/{userId}/exports` | admin:admin-support+stepup | GDPR export on the user's behalf. Returns `202 {jobId, exportRequestId}` |
| DELETE | `/v1/users/{userId}` | admin:admin-support+stepup | GDPR erasure request `{reason}`. Pending until a second admin approves (or the requester after 24 h while there is one admin, ADR-0048) |
| POST | `/v1/gdpr/requests/{requestId}/approve` | admin:admin-super+stepup | Second-person approval (approver ≠ requester; while there is one admin, the requester may approve 24 h after creation, ADR-0048) |
| POST | `/v1/gdpr/requests/{requestId}/cancel` | admin:admin-support+stepup | Cancel an erasure during the 7-day grace. Emits `user.deletion.cancelled` |
| GET | `/v1/gdpr/requests` | admin:admin-support | Trackers with per-module status, stuck list |
| POST | `/v1/gdpr/requests/{requestId}/redrive` | admin:admin-super | Re-emit to failed modules. Returns `202 {jobId}` |
| GET | `/v1/users/{userId}/billing` | admin:admin-finance | Subscription (effective tier, `complimentaryUntil`), `source` (`stripe` \| `complimentary` \| `none`), `stripeStatus`, invoices and charges (through Stripe). Audited as `user.billing.view` |
| POST | `/v1/users/{userId}/refunds` | admin:admin-finance+stepup, Idempotency-Key | `{chargeId, amount?, reason}`. Emits `refund.issued` |
| POST | `/v1/users/{userId}/subscription/cancel` | admin:admin-finance+stepup, Idempotency-Key | `{at: now\|period_end, reason?}`. The reason is kept in the audit row only |
| POST | `/v1/users/{userId}/complimentary` | admin:admin-super+stepup | Grant premium until a date at most 12 months ahead (else `400 VALIDATION_FAILED`) |
| POST | `/v1/users/{userId}/complimentary/revoke` | admin:admin-super+stepup | `{reason}`: revokes the user's live grants. Emits `subscription.changed` when no Stripe subscription keeps premium. `404` without a live grant |
| GET / POST | `/v1/cms/courses` | admin:cms-editor | List (all states) or create (bilingual `title.en`/`title.sv`) |
| GET / PUT | `/v1/cms/courses/{courseId}` | admin:cms-editor | Metadata and structure. Reads also list `lessons[]` `{lessonId, title}`: every lesson of the course in order, in a chapter or not; and `topics[]` `{topicId, title, buildsOn, bookSections}`. `PUT` takes `expectedUpdatedAt?`, the `updatedAt` that was read: `409 CONFLICT` when the course has changed since |
| GET | `/v1/cms/courses/{courseId}/review` | admin:cms-editor | `?step=submit\|approve\|publish`. The newest version of each item and locale that still needs a step: `{itemId, itemType, questionId?, title?, version, locales[], state, authorId, publishJob?}`, cursor-paginated. Lessons, exercises, exam questions, then exam templates; an item's lowest version first. `?versions=` (1–50 of `itemId.version`, comma-separated) returns exactly those versions in any state, to follow a publish |
| POST | `/v1/cms/courses/{courseId}/topics` | admin:cms-editor | Create a topic `{title: {en, sv}, buildsOn?, bookSections?}` (1–200 characters each). `buildsOn` holds the IDs of up to 10 earlier topics of the course, and `bookSections` up to 5 `{bookId, sectionId, title}` (title 1–250 characters) of the library (README §5.2). Returns `201` `{topicId, title, buildsOn, bookSections}`. `topicIds` of the course's exercises, exam questions and exam templates must be its topics, else `400 VALIDATION_FAILED` |
| PUT | `/v1/cms/courses/{courseId}/topics/{topicId}` | admin:cms-editor | Rename a topic and set what it builds on and its sections of books `{title, buildsOn?, bookSections?}`; without `buildsOn` or `bookSections` those links stay, an empty list removes them. The form of a book or section ID is checked, not that it exists. A topic of another course and a cycle, also through other topics, are `400 VALIDATION_FAILED` at `buildsOn`. Links have no review and no version and count at once. `bookSections` make the publisher write the catalogue again; a new name alone reaches it at the next publish of a lesson, exercise or exam question. Topics are never deleted |
| POST | `/v1/cms/courses/{courseId}/lessons` | admin:cms-editor | Create a lesson `{title, chapterIndex?, premium?, expectedUpdatedAt?}`; `409 CONFLICT` as for the course `PUT` |
| PUT | `/v1/cms/courses/{courseId}/lessons/{lessonId}` | admin:cms-editor | Rename or move a lesson `{title, position?}`. `position` is its new place from 0 (the other lessons are renumbered). Students see a new title once a version saved after it is published, and a new order when a lesson of the course is next published |
| GET | `/v1/cms/items/{itemId}` | admin:cms-editor | Any item (lesson, exercise, visualization, examQuestion, examTemplate). `publishJob` `{version, status: queued\|running\|succeeded\|failed, error?}` is its latest publish; `error` is the publisher's code when it failed |
| GET / POST | `/v1/cms/items/{itemId}/versions` | admin:cms-editor | History, or save a new draft `{locale, body (Markdown+LaTeX), widgets[], tutorMode, changeNote}` (sanitised on write). A lesson too long for its tutor context pack is refused with `400 VALIDATION_FAILED`, `extra.tooLongBy` (characters to cut). `examQuestion` and `exercise` items get versions only from the question-bank `PUT`; a `POST` here returns `409 CONFLICT` (ADR-0049). For these items, submit, approve, reject and publish below move both locales of the version together |
| GET | `/v1/cms/items/{itemId}/versions/{version}` | admin:cms-editor | Read a version (diffable) |
| GET | `/v1/cms/items/{itemId}/versions/{version}/preview` | admin:cms-editor | Rendered preview payload |
| POST | `/v1/cms/items/{itemId}/versions/{version}/submit` | admin:cms-editor | draft → review |
| POST | `/v1/cms/items/{itemId}/versions/{version}/approve` | admin:cms-reviewer | review → approved (reviewer ≠ author; while there is one active admin, the author may approve, ADR-0054) |
| POST | `/v1/cms/items/{itemId}/versions/{version}/reject` | admin:cms-reviewer | review → draft `{comments}` |
| POST | `/v1/cms/items/{itemId}/versions/{version}/publish` | admin:cms-reviewer | approved → published. **Asynchronous:** the content admin interface writes a `content.publish_jobs` row and sends it to `pgmq` queue `content_publish`, returning `202 {jobId}`. The publisher builds the bundle (lesson, `catalog.json`, `search.json`, `outline.json`, `formulas.json`) and packs, purges the changed paths from the Vercel cache, then emits `content.published` (ADR-0032). An item whose question lacks an `answerKey`, a `solution` in either locale, or (for `mc`) its `options` is refused with `409 CONFLICT`, `extra.missing[]` (ADR-0047). A question with random numbers is refused the same way with `variables` when its definition is invalid or some drawn values could not be shown or graded exactly (README §5.3), and with `answerRule` or `typicalErrors` when its rule or typical errors are invalid (ADR-0064). A `symbolic` question saved with a tolerance or units before they were refused is refused in the same way, with `emptyToleranceAndUnits` in `extra.missing[]` |
| POST | `/v1/cms/items/{itemId}/unpublish` | admin:cms-reviewer | Emits `content.unpublished` |
| POST | `/v1/cms/assets/upload-url` | admin:cms-editor | Signed Supabase Storage upload URL to `content-assets` (5 min; content type and size limited) |
| GET / POST | `/v1/cms/question-bank` | admin:cms-editor | Questions (answer key, multiple-choice `options` (2–10 strings, the same in both locales, may contain inline maths; each is its own option ID and `answerKey` lists exactly one of them; required for `mc`, `400` for other types), step-by-step `solution` `{en, sv}` in Markdown + LaTeX, tolerance and units (`400` for `symbolic`, on every route that saves a question: the grader would read the answer as a number), symbolic form, AI rubric with per-step caps, and for a `numeric` or `symbolic` question optional random numbers `variables[]` `{name, min, max, step, exclude?}`, for an exercise optional `difficulty` (`easy`\|`medium`\|`hard`; `400` on an exam question and on the deprecated `POST` here, `409` when a question that has one is attached as an exam question; never returned to students), and for every type optional `hints[]` `{en, sv}`: 1 to 3, Markdown + LaTeX, not blank, at most 2,000 characters in each language; `{{...}}` in one is `400`, also with `variables`). Optional too are `answerRule` `{kind: antiderivative\|matrix\|basis, variable?}` for `symbolic` and `typicalErrors[]` `{answer, feedback: {en, sv}}`, 1 to 5 for `mc`, `numeric` and `symbolic` (README §5.3): a faulty one is `400` on every route that saves a question, and neither is ever returned to students. With `variables` the answer key is an expression in their names, as text, and the publish check of README §5.3 runs on every save: `400 VALIDATION_FAILED` with `extra.errors[]` `{path, message}`. Without `variables`, a `numeric` or `symbolic` question with `{{name}}` in its stem or solution is `400` on every route that saves one, the import too, and the entry in `extra.errors[]` also has `placeholder`. An import takes at most 10 questions with `variables`, exercises and exam questions together. The solution is optional on save and required to publish (ADR-0047). `POST` here creates a question without a course and is **deprecated** (one more release, §2.6); use the course route below (ADR-0045) |
| POST | `/v1/cms/courses/{courseId}/exam-questions` | admin:cms-editor | Create an exam question `{type, stem, answerKey, options?, solution?, tolerance?, units?, symbolicForm?, rubric?, variables?, hints?, answerRule?, typicalErrors?, topicIds[], premium?}`: the question row (version 1) and its `examQuestion` item (`itemId = questionId`, draft version 1 in both locales) in one transaction (ADR-0045) |
| POST | `/v1/cms/courses/{courseId}/exercises` | admin:cms-editor | Create a practice exercise `{type, stem, answerKey, options?, solution?, tolerance?, units?, symbolicForm?, rubric?, variables?, hints?, answerRule?, typicalErrors?, difficulty?, topicIds?, premium?, lessonId, position?}`: the question row (version 1) and its `exercise` item (`itemId = questionId`, draft version 1 in both locales) in one transaction. `lessonId` must be a lesson of the course (else `400 VALIDATION_FAILED`) and is kept in every item version; `position` (≥ 0) orders the lesson's exercises, default after the last one. `topicIds` defaults to the lesson's topics; `400` when both are empty (ADR-0049) |
| POST | `/v1/cms/courses/{courseId}/import` | admin:cms-editor | One course file as drafts, in one transaction, all or nothing: `{topics?: [{title, buildsOn?}], lesson?: {title, chapter?, versions: {en, sv}}, exercises?, examQuestions?, examTemplate?}`, with chapters and topics by name. `topics` lists at most 50 topics in any order, each once, with the earlier ones they build on: its links are no drafts but count at once, replace those of the topics that have `buildsOn` and leave all others, so the same list can be imported again. A cycle is `400 VALIDATION_FAILED` at `topics.N.buildsOn`. Both names must match, else both must be new and the chapter or topic is created; any other shared name, also with the languages swapped, is `400 VALIDATION_FAILED`, as are more than 50 different topics. A lesson title, exam template title or question text that the course already has in either language, or that the file repeats, is `409 CONFLICT` with `extra.existing[]` `{path, name}`. `aiGraded` is refused. An exercise may have `difficulty`; an exam question with one is `400`. Returns `201` `{lessonId?, exercises, examQuestions, examTemplateId?, newChapter?, newTopics[]}` |
| POST | `/v1/cms/question-bank/{questionId}/exercise` | admin:cms-editor | Attach an existing question as an exercise `{lessonId, position?}` (same rules as above). Returns `201` `CmsItem`: a new `exercise` item with its own `itemId` and `questionId`, `topicIds` and `premium` copied from the existing item, draft versions in both locales at the question's latest version. `409` when the question already has an exercise item or has no item at all (ADR-0049) |
| POST | `/v1/cms/question-bank/{questionId}/exam-question` | admin:cms-editor | Attach an existing question as an exam question (no body), as above with an `examQuestion` item. Exam templates draw any question with a published `examQuestion` item (ADR-0049) |
| GET | `/v1/cms/question-bank/{questionId}` | admin:cms-editor | The latest version of one question. Questions with an item also carry `courseId` and `topicIds[]`, here and in the list |
| PUT | `/v1/cms/question-bank/{questionId}` | admin:cms-editor | Versioned update `{…QuestionWrite, topicIds?, premium?, lessonId?, position?}`. Writes version N of the question and of both locales' versions of every item it backs (`examQuestion`, `exercise` or both); `topicIds`/`premium` apply to all of them: `premium` at once, `topicIds` when version N is published. `lessonId`/`position` move or reorder the exercise item within the course (`lessonId` with version N; `position` at once when sent alone, else with `lessonId`; `400` without an exercise item) (ADR-0049). A question without an item (deprecated course-less create) gets only the row, and the item fields return `400` (ADR-0045) |
| GET | `/v1/cms/exam-templates` | admin:cms-editor | `?courseId=`. Exam templates (all states), cursor-paginated |
| POST | `/v1/cms/courses/{courseId}/exam-templates` | admin:cms-editor | Create an exam template `{title, durationSec, questionCount, selection?, passRatio, premium?}`: the `content.exam_templates` row and its `examTemplate` item (`itemId = templateId`) at version 1 in one transaction (ADR-0045) |
| PUT | `/v1/cms/exam-templates/{templateId}` | admin:cms-editor | Versioned update, same version rule as questions. Publishing uses the item workflow routes above |
| GET | `/v1/flags` | admin:admin-super | Feature flags (`admin.flags`) |
| PUT | `/v1/flags/{flagKey}` | admin:admin-super+stepup | Set; effective within 30 s. Emits `config.deployed` |
| GET | `/v1/maintenance` | admin:admin-support | Per-module state |
| PUT | `/v1/maintenance/{module}` | admin:admin-super+stepup | `{enabled, until, message_en, message_sv}`. Writes `admin.maintenance` and emits `config.deployed`; module server code (its `maintenance_state` copy) and `client.json` pick it up within about 30 s / 60 s |
| GET | `/v1/health` | admin:admin-support | Uptime check states, error rates from Sentry, dead-letter queue depths, outbox lag, stale jobs, breaker states, monthly availability figure (cached 5 min) |
| GET | `/v1/costs` | admin:admin-super | Month-to-date cost from the daily `cost-snapshot` job (Vercel, Supabase and AWS billing APIs) by vendor and service, plus AI spend vs cap |
| GET / PUT | `/v1/ai/spend-cap` | admin:admin-super (+stepup for PUT) | Global cap, pools, tier quotas, per-user spend soft caps per tier (`perUserSoftCaps.free`/`.paid`, ADR-0035; the single `perUserSoftCap` is deprecated) (versioned rows in `tutor.ai_limits`). The cap is recomputed monthly by `ai-cap-recompute` (ADR-0030); PUT is the RB-06 override and writes a new version. The schema enforces global cap = Σ pool caps (ADR-0035). Emits `ai.cap.changed` |
| GET | `/v1/ops/dlqs` | admin:admin-super | Dead-letter queues (`{module}_events_dlq`, `{module}_config_dlq` (ADR-0046) and internal queues' DLQs) with depths and oldest message age. **Not built yet:** use RB-07 |
| POST | `/v1/ops/dlqs/{queue}/redrive` | admin:admin-super+stepup | Moves messages from the dead-letter queue back to its source `pgmq` queue. Returns `202 {jobId}`. **Not built yet:** use RB-07 |
| POST | `/v1/ops/event-replays` | admin:admin-super+stepup | Outbox replay `{from, to, sources[], consumers[]}`: re-enqueues matching rows from the producers' `outbox` tables (30-day window) with a `replay-name` marker. Returns `202 {jobId}`. Consumers skip external side effects for replayed events. **Not built yet:** use RB-07 |
| GET | `/v1/jobs/{jobId}` | admin:any (the job's own group) | Long-operation status `{jobId, kind (publish\|replay\|redrive\|export), status (QUEUED\|RUNNING\|SUCCEEDED\|FAILED), startedAt, finishedAt?, result?, error?}` (ADR-0032) |
| GET | `/v1/audit` | admin:auditor | `?actor=&target=&action=&from=&to=` over `admin.audit_log`. Full record on demand. The query itself is audited as `audit.query` |

### 4.12 auth token handler (removed)

The v1.1 same-origin token handler (`/api/auth/token`, `/refresh`, `/logout`) is not needed: Supabase Auth with `@supabase/ssr` keeps the session in `HttpOnly` cookies and rotates refresh tokens (§4.1). The paths are not served.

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

**Pre-stream errors** come back as normal `application/problem+json` with no stream: `400`, `401`, `403 TIER_REQUIRED`, `409` (another stream is active for this user), `423 IN_EXAM`, `429 QUOTA_EXCEEDED` (`extra.scope`), `503 TUTOR_BUSY` (reservation conflict after 3 retries; never 429), `503 TUTOR_UNAVAILABLE`, `503 MAINTENANCE`.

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
| `: ping` | SSE comment **every 15 s** with no other frame | Keeps proxies and the client's 45 s idle abort from closing the stream |
| `done` | Normal end | `finishReason` (`end_turn`\|`max_tokens`), `usage`, `quotaRemaining`. There is no `guardrail` value: output is not screened inline; it is sampled asynchronously (ADR-0036) |
| `error` | Mid-stream failure | `{code: "MODEL_TIMEOUT"\|"MODEL_ERROR"\|"INTERNAL", retryable: bool, message{en,sv}}`. The reservation is released and the question is not counted |

Client rules:
- Use `fetch` + `ReadableStream` (not `EventSource`, which cannot POST).
- Abort if there is no frame for 45 s.
- Render KaTeX only when the delimiters are balanced, using `@qmath/render` with HTML disabled.
- The stream ends after `done` or `error`. Limits: first token ≤ 10 s, total ≤ 60 s of generation, function `maxDuration` 120 s (ADR-0032 intent).
