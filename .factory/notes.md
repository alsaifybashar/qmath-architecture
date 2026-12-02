# CON-02 notes

- api.md says the OpenAPI files live at `packages/contracts/api/{module}.yaml`. CON-02 owns `packages/contracts/openapi/**`, so they are there. A docs owner should update the path in api.md.
- Twelve documents exist, not eleven: the 11 modules plus `auth.yaml` for the token handler (api.md section 4.12). All share `openapi/shared.yaml` (problem+json responses, `Problem`/`ProblemCode`, cursor/limit, `Idempotency-Key`, `x-correlation-id`, security schemes).
- `x-qmath-auth` carries the api.md auth string verbatim; `security` carries the machine-readable scheme (`studentJwt`, `adminJwt`, `originHeader`, `stripeSignature`, `refreshCookie`). Tier, group and step-up checks are enforced in handlers via `@qmath/authz`, not by OpenAPI.
- Request/response body schemas for routes whose body api.md only describes in prose (for example admin DLQ, cost and health payloads, tutor SSE frames) are best-effort and should be tightened by the module owner tasks when the handlers land. Route names and methods are exact.
- Generated types are committed under `packages/contracts/src/api/generated/` (`pnpm run openapi:generate`). `src/api/routes.test.ts` fails when they are stale (`openapi:check`).
- Consumers can import types from `@qmath/contracts/api`. The package `exports` entry points at `dist/`, as for `./events`.
