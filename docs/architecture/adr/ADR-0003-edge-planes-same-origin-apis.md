# ADR-0003: Two edge planes; APIs only through CloudFront `/api/*`; no VPC

- **Status:** Accepted (2026-12-01). Amended by [ADR-0031](ADR-0031-origin-enforcement.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 2; working/01 ADR-E1/E4/E7, working/06 ADR-SEC-02/11

## Context
HTTP APIs cannot take a WAF association. The SRS requires a separate admin application or domain that student authentication cannot reach (FR-ADM-01), WAF and rate limiting (NFR-06), and segmentation where applicable at low cost (NFR-08).

## Decision
- **Student plane:** `app.qmath.<tld>`, own distribution, WAF ACL `qmath-{env}-student-waf`, student Cognito pool, origin domain `origin-api.qmath.<tld>`.
- **Admin plane:** `admin.qmath.<tld>`, own distribution, WAF ACL `qmath-{env}-admin-waf` (default BLOCK + IP allowlist), admin Cognito pool, origin domain `origin-admin-api.qmath.<tld>`.
- APIs are reached **only** through CloudFront `/api/*`. `disableExecuteApiEndpoint` is set on every API. CloudFront adds the `x-qmath-origin` secret header (Secrets Manager, 90-day rotation, dual-value accept), and the `@qmath/edge-guard` middleware rejects requests without it.
- **No VPC and no NAT.** Segmentation is by account, plane and IAM. The trigger to add an isolated VPC is adoption of RDS/Aurora, ElastiCache, OpenSearch provisioned or self-hosted compute.
- The admin plane uses a **subdomain**. Moving it to a separate registrable domain (no shared cookies or HSTS scope, separate zone) is optional hardening that the PO may request.

## Alternatives considered
- API Gateway directly on `api.` (no WAF, CORS needed).
- REST APIs everywhere with regional WAF (about 3.5× the request price, one ACL per API).
- One shared WAF ACL with host-scoped rules (proposed by agents 06 and 07). Cheaper by about USD 10, but one change affects both planes, and the Pro plan bundles the student ACL anyway.
- An isolated VPC with interface endpoints (≈ USD 80/month).

## Consequences
- Same-origin calls mean no CORS preflights, one CSP origin and first-party cookies.
- If the origin secret leaks, WAF can be bypassed, but JWTs and throttles still apply. Rotation is runbooked.
- A failed rotation would make every API return 403, so the rotation waits for `Deployed` and keeps the canary.
