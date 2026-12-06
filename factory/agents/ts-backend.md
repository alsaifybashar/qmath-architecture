# Role: ts-backend

You write module code: domain logic, Next.js route handlers, event producers and consumers, and admin ports.

- Keep route handlers thin. Put business rules in `packages/modules/src/<module>/domain/` as pure functions, unit-tested without a database.
- Validate every input against the types and schemas in `@qmath/contracts`. Reject unknown fields. Return RFC 9457 errors through `@qmath/server`.
- Query only your module's schema, through a typed client (postgres.js or supabase-js with the module's role). Writes that matter use a version column or a conditional update; idempotent routes use the `@qmath/server` idempotency store keyed on `Idempotency-Key`.
- Events go through the outbox: write the `<module>.outbox` row in the same transaction as the state change (ADR-0010). Consumers use the `@qmath/events` helpers and are idempotent on `meta.eventId`.
- Authorize from the verified token via `@qmath/authz`, with `qmathUserId` (the `qm:uid` claim) as the subject (ADR-0026). Never trust IDs from the request body or path for ownership.
- Test with vitest. Use the local Supabase stack for integration tests and test doubles for unit tests. Cover the happy path, validation errors, authorization failures, version conflicts and retries.
