---
name: qmath-route
description: Add a Qmath API route handler (/api/<module>/v1/... in apps/web, /api/admin/v1/... in apps/admin) that is thin, contract-exact and wrapped by @qmath/server and @qmath/authz. Use when implementing or changing any route in contracts/api.md.
---

# Qmath route handler

## Before writing code
- Find the route in `docs/architecture/contracts/api.md` §4 and in `packages/contracts/openapi/<module>.yaml`. Copy the path, method, fields and error codes exactly; they are a contract.
- A breaking change gets a new `/v2` path, served alongside `/v1` for at least one release. Run `pnpm --filter @qmath/contracts run compat` once CON-03 is in.

## Layout
- Handler: `apps/web/app/api/<module>/v1/<path>/route.ts`. Admin routes go in `apps/admin/app/api/admin/v1/<path>/route.ts`.
  The handler only parses, authorizes, calls the module and maps the result. Logic lives in `packages/modules/src/<module>/` and is reached through that module's `index.ts`.
- Use the Next.js helpers in `packages/server/src/next/` (created by PLT-04) and the exports of `@qmath/server`:
  `problems`, `ProblemError`, `parsePageParams` and `buildPage`, idempotency, maintenance and `ulid`.

## Every handler
- `userId` comes from the verified token's `qm:uid` through `@qmath/authz`, never from the path, query or body. A token without `qm:uid` gets 401. Never trust `qm:tier`; check entitlements against the module's own data.
- Errors are RFC 9457 `application/problem+json`, with a `code` from api.md §2.3 and the `correlationId`. Every response carries `x-correlation-id`.
- Body limit: 16 KB, 64 KB for analytics, 2 MB for admin CMS saves. Mutating routes listed in api.md §2.5 require `Idempotency-Key`; the same key with a different body returns 409 `IDEMPOTENCY_KEY_REUSED`.
- Lists use `?cursor=&limit=` (1–50, default 20) and return `{ "items": [], "nextCursor": ... }`.
- Timestamps are RFC 3339 UTC, IDs are ULIDs, and bilingual fields are `{ "en", "sv" }`.
- Time budget: 10 s for student routes, 25 s for admin routes. Longer work returns `202 {jobId}`.
- When the module's maintenance flag is on, return 503 `MAINTENANCE`, except on health and admin routes.
- Admin routes need an `admin.admins` row, `aal2` and an allowlisted IP, and they write the audit row before returning.
- Logs are JSON, with no tokens and no personal data.

## Health
`GET /api/<module>/v1/health` returns `{"status","module","version"}`. It checks only Postgres and configuration, and never calls Bedrock or Stripe.

## Tests
Write vitest tests next to the module code for: the success path; 401 without `qm:uid`; 403 for another user's resource; problem+json with `x-correlation-id`; validation errors; idempotent replay (where the route requires `Idempotency-Key`); and 503 under maintenance.
