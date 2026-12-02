# MONO-04 notes (for the orchestrator)

- **Maintenance source:** the task text says "AppConfig", but README §4.5, api.md §2.6 and ADR-0030 (higher number wins) put the server-side flag in SSM `/qmath/{env}/maintenance/{module}`, read through the Parameters and Secrets extension. `@qmath/shared-lambda` follows the docs. Infra needs: the extension layer on every module Lambda, `SSM_PARAMETER_STORE_TTL=30`, `ssm:GetParameter` on that parameter path, and env var `QMATH_ENV`.
- **Idempotency table (module `-Data` stacks):** Powertools DynamoDB layer defaults: partition key `id` (string), TTL attribute `expiration`. Lambdas need `dynamodb:GetItem/PutItem/UpdateItem/DeleteItem` on it. Pass the name via `createHandler({ idempotency: { tableName } })`.
- **Problem `type` URI:** base is read from `QMATH_PROBLEM_BASE_URL` (default `https://qmath.invalid/problems`) because api.md leaves the TLD as `<tld>`. Infra should set it once the domain is fixed.
- **`@qmath/contracts` / `@qmath/authz` do not exist yet:** the toolkit defines local types and reads the `qm:uid` JWT claim only to scope idempotency keys per caller; it does no authorization.
- **500s:** api.md §2.3 has no code for unexpected errors; the toolkit emits `INTERNAL_ERROR` (500) with no internal detail. Consider adding it to api.md.
