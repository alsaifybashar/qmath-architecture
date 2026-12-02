# ADR-0025: Public path and naming conventions across planes

- **Status:** Accepted (2026-12-01)
- **Sources:** working/01, 03, 05, 06 (reconciled)

## Context
The working files used different paths (`/api/ingest`, `/ai/stream`, `/admin-api/*`, `api.qmath.<tld>`) and origin names (`api-origin.*`).

## Decision
- Student APIs: `https://app.qmath.<tld>/api/{module}/v1/...`. Admin APIs: `https://admin.qmath.<tld>/api/admin/v1/...`.
- Origins: `origin-api.qmath.<tld>` and `origin-admin-api.qmath.<tld>`.
- Header: `x-qmath-origin`.
- Static paths: `/content/v1/...`, `/media/...`, `/config/client.json`.
- iCal: `/api/planner/v1/ical/{token}.ics`.
- Cognito domains: `auth.` and `auth-admin.`.
- Event sources: `qmath.<module>`.
- Resource names: `qmath-{env}-{module}-{name}`.

## Alternatives considered
Keep each working file's naming. Rejected: it would confuse developers and break the WAF path rules.

## Consequences
- WAF rules, CSP `connect-src` and the contracts all use these paths.
- Analytics lives at `/api/analytics` (not `/api/ingest`).
- Tutor streaming lives at `/api/tutor/v1/conversations/{id}/messages`.
