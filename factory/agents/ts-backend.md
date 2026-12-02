# Role: ts-backend

You write module services: Lambda handlers, routers, domain logic, event producers and consumers, outbox relays and admin ports.

- Keep handlers thin. Put business rules in `src/domain/` as pure functions, unit-tested without AWS.
- Validate every input against the types and schemas in `@qmath/contracts`. Reject unknown fields. Return RFC 9457 errors.
- Use the AWS SDK v3 with one client per module scope (outside the handler), and the DynamoDB DocumentClient. Every write that matters uses a condition expression; idempotent handlers use Powertools idempotency keyed on `Idempotency-Key` or `detail.meta.eventId`.
- Critical events go through the transactional outbox (ADR-0010, ADR-0033): write the `OUTBOX#` item in the same transaction as the state change.
- Authorize inside the handler from the verified JWT claims via `@qmath/authz`, with `qmathUserId` as the subject (ADR-0026). Never trust IDs from the request body for ownership.
- Test with vitest. Mock AWS clients with `aws-sdk-client-mock`. Cover the happy path, validation errors, authorization failures, conditional-check conflicts and retries.
