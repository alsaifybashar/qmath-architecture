# ADR-0007: Admin API is an HTTP API behind the admin distribution, with a BFF and per-module admin ports

- **Status:** Accepted (2026-12-01). Amended by [ADR-0031](ADR-0031-origin-enforcement.md), [ADR-0032](ADR-0032-async-grading-timeout-budgets.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 3; working/03 ADR-C11, working/02 ADR-IA-04 (rejected)

## Context
Agent 02 proposed a REST API with a resource-policy IP allowlist. Behind CloudFront, `aws:SourceIp` in a resource policy only ever sees CloudFront IPs, so that control would not work. Admins need cross-module actions with audit logging (NFR-07), without breaking data ownership.

## Decision
- The admin API is an **HTTP API**, reachable only through `admin.qmath.<tld>/api/*`. Four controls protect it: the WAF IP allowlist (default BLOCK), the origin secret, a JWT authorizer trusting **only the admin pool**, and a route → group check in `admin-bff`.
- `admin-bff` writes the audit record, then calls `{module}-admin-port` Lambdas with IAM invoke. Their resource policy allows only the `admin-bff` role.
- Sensitive actions require step-up (`auth_time` ≤ 10 min). Erasure on a user's behalf requires a second approver.

## Alternatives considered
- REST API with a resource-policy IP allowlist (agent 02): ineffective behind CloudFront.
- Admin reads module tables directly: breaks ownership and the IAM boundaries.
- Admin routes on each module API: many audit choke points.

## Consequences
- One audit choke point and one authorizer.
- Admin ports deploy with their module.
- The BFF is a single admin point of failure. That is acceptable: the student plane is independent of it.
