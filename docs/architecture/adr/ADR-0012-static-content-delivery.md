# ADR-0012: Published content as immutable JSON on S3/CloudFront; signed cookies for premium; exams keep their own projection

- **Status:** Accepted (2026-12-01). Amended by [ADR-0034](ADR-0034-edge-caching-on-pro.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 5; working/03 ADR-C9, working/04 ADR 4–5

## Context
Lessons must stay readable through backend outages (NFR-02) at near-zero cost per view. The freemium tier limits content (C-02). Answer keys must never be public.

## Decision
- The publisher pre-renders content into content-hashed immutable bundles under `/content/v1/{locale}/...`. Only `catalog.json` is invalidated on publish.
- Premium bundles live under `/content/v1/premium/*` and require **CloudFront signed cookies** (24 h), issued by `GET /content/v1/access` after an entitlement check.
- Exams build their own question-bank projection from `content.published`, and answer keys never go to public paths.
- The publisher also emits tutor context packs and grading packs (private prefixes).

## Alternatives considered
- A content API per lesson view (Lambda cost; couples lessons to API health).
- Premium gating at the API only (agent 01 assumption).

## Consequences
- Cookie revocation lags by up to 24 h after a downgrade, which is accepted for lesson text.
- The cookie-signing key is a new secret to rotate.
