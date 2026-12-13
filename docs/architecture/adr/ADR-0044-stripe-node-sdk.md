# ADR-0044: Billing uses the official Stripe Node SDK

- **Status:** Accepted (2026-12-13). Decided by the project owner *(PO)*.
- **Sources:** README §5.10; `contracts/api.md` §4.10 (`POST /v1/webhooks/stripe`, raw body, 3 s × 2 attempts); ADR-0032 (timeout budgets); ADR-0043 (managed platform).

## Context
- The billing module talks to Stripe in two directions. Outbound, it creates Checkout and Customer Portal sessions, refunds and cancellations, and runs the nightly reconcile. Inbound, it receives webhooks at `POST /api/billing/v1/webhooks/stripe`.
- A webhook is trusted only after its `Stripe-Signature` header is verified: HMAC-SHA256 over the timestamp and the raw body, compared in constant time, with a timestamp tolerance against replay. Hand-written checks often get one of these wrong (string compare, a parsed body, no tolerance).
- Outbound calls must be safe to retry. Stripe supports this through idempotency keys and retries on network errors and `409`/`429`/`5xx`.
- `packages/modules/src/billing` has no Stripe client yet; the `StripeGateway` port in the web app answers `503 BILLING_UNAVAILABLE` until one exists.

## Decision
- Billing uses the official `stripe` npm package for every Stripe call and for webhook verification.
- Webhooks are verified only with `stripe.webhooks.constructEvent` (or its async variant) on the **raw** request body, with the SDK's default timestamp tolerance. Payment code never hand-rolls a signature check.
- Outbound calls set an idempotency key per operation and use the SDK's retries within the ADR-0032 budget (3 s timeout × 2 attempts inside the 10 s student-route budget).
- Only `packages/modules/src/billing/` imports `stripe`. Other modules and the apps reach Stripe through billing's exported interface or its events.

## Alternatives
- **Hand-written REST client and signature check.** No dependency, but it re-implements security-critical code and retry logic. Rejected.
- **A third-party Stripe wrapper.** Adds a dependency without an official maintainer. Rejected.

## Consequences
- One new runtime dependency in `@qmath/modules`, scanned by OSV-Scanner in `ci.yml` like every other dependency.
- The major version is pinned in `package.json` (a caret range on one major); a major upgrade is its own PR.
- The Stripe API version is pinned in code (`apiVersion` on the client), not taken from the account default, so a dashboard change cannot change payloads.
- The webhook route must pass the unparsed body to the SDK: it reads `await request.text()` and never parses JSON first. The body limit of api.md §2.2 still applies.
