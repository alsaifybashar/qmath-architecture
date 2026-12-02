# ADR-0031: Reject requests that bypass CloudFront before they reach Lambda

- **Status:** Accepted (2026-12-02). Amends ADR-0003 (the origin secret is no longer checked only inside the function) and ADR-0007 (admin origin).
- **Sources:** Well-Architected review v2 W2-04: v1 F-03, SLS-04, and the F-03 re-checks in the SEC and PERF reports; challenger conflicts a and d

## Context
`origin-api` and `origin-admin-api` are public custom domains, and HTTP APIs cannot use WAF. The origin secret is checked inside each Lambda. A direct request therefore skips every WAF rule. It still consumes the stage throttles, the shared account-level API Gateway bucket and Lambda invocations, and it can flood `/health`, which the Route 53 check probes, causing false pages.

CloudFront origin mTLS would close this. But the feature table lists it for Business, Premium and pay-as-you-go only, **not Pro**, and the student distribution is on Pro (ADR-0004).

## Decision
- **Route-level throttles on every `public` route,** set well below the stage limit:

  | Route | Rate (rps) |
  |---|---|
  | health | 5 |
  | plans | 10 |
  | anonymous-events | 20 |
  | iCal | 20 |
  | unsubscribe | 5 |
  | Stripe webhook | 20 |

  These throttles are the control that actually limits a flood.
- **Lambda REQUEST authorizer on public routes:**
  - identity source `$request.header.x-qmath-origin`, cache TTL 300 s, 128 MB arm64;
  - the authorizer compares the value in constant time with the current and previous secret;
  - a request **without** the header gets a 401 from API Gateway and the authorizer is not invoked;
  - JWT routes keep the JWT authorizer, so unauthenticated bypass traffic never reaches Lambda;
  - the in-function `@qmath/edge-guard` check stays as a second layer.
- **Admin plane, now:** CloudFront origin mTLS to `origin-admin-api`. The admin distribution is pay-as-you-go, and the API Gateway custom domain uses an mTLS truststore with a client certificate from a self-managed CA (not AWS Private CA, which costs about USD 50–400/month). The CA key and the client certificate are stored in Secrets Manager. The admin IP allowlist can then no longer be bypassed at the origin.
- **Student plane, later:** origin mTLS is enabled when the distribution moves off Pro (ADR-0004 trigger, about 10k students). The authorizer is then retired. Until then, a **risk acceptance** applies: a direct request with a random header value can still invoke the authorizer, but only up to the route throttle.
- **Route 53 health check:** it targets a static CloudFront object (`/health.json`) plus an IAM-signed probe from the canary. It no longer targets a public origin route.
- **Contract:** the `public` row in `contracts/api.md` §2.1 reads "origin header required (authorizer); route throttle applies; WAF applies only via CloudFront".

## Alternatives considered
- **Keep the origin hostname unpublished.** Rejected: public certificates appear in Certificate Transparency logs.
- **REST API with a regional WAF per module.** Rejected: higher cost and it loses the HTTP API JWT authorizer.
- **Upgrade the student distribution to Business (USD 200) for mTLS.** Rejected on cost (C-06).

## Consequences
- Adds one small authorizer function per public API, at negligible cost because of the authorizer cache.
- The admin plane gains a client certificate that must be rotated yearly (maintenance plan).
