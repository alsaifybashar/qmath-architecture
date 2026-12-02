# ADR-0034: No API edge caching on the Pro plan; catalogue, outlines and plans become static locale bundles

- **Status:** Accepted (2026-12-02). Amends ADR-0012 (more static bundles) and ADR-0004 (cache-behaviour budget and WAF rule types).
- **Sources:** Well-Architected review v2 W2-20: PERF-02, COST-10

## Context
`contracts/api.md` §3 cached `/api/content/v1/courses*` (5 min) and `/api/billing/v1/plans` (1 h), with the locale taken from `Accept-Language`. The CloudFront flat-rate Pro plan cannot support this:
- Pro allows **managed cache policies only**, and no custom origin-request policies.
- No managed policy puts `Accept-Language` in the cache key, so English and Swedish responses would be cross-served.
- The policies that honour origin `Cache-Control` key on all cookies, so the hit rate would be about zero.
- Pro allows **10 cache behaviours**, and the design needed 10, leaving no headroom.
- The `/content/v1/premium/*` behaviour was not listed.
- Pro excludes regex-based WAF rules.

## Decision
- **New static bundles.** The publisher writes `/content/v1/{locale}/catalog.json` and `/content/v1/{locale}/courses/{id}/outline.json`. Billing publishes `/config/plans.{locale}.json` whenever a price changes. These are served like lessons (immutable or short TTL, `CachingOptimized`).
- **API routes are fallbacks only.** The API routes keep working but use `CachingDisabled`.
- **Premium behaviour.** The `/content/v1/premium/*` behaviour is explicit, with the signed-cookie trusted key group. Behaviour budget: **8 of 10**.
- **Compression.** `@qmath/shared-lambda` gzips API JSON responses larger than 1 KB when `Accept-Encoding` allows it, never on SSE. This is needed because CloudFront does not compress under `CachingDisabled`.
- **WAF rules.** The student WAF uses no `RegexMatchStatement` or `RegexPatternSetReferenceStatement`, so `rl-exams-ai` uses STARTS_WITH/CONTAINS byte matches. A cfn-guard rule enforces this.
- **S3 credit.** Pro's 50 GB S3 credit is counted in the cost estimate.

## Consequences
- More content work moves to publish time, in line with ADR-0012 and the sustainability guidance.
- Two behaviours of headroom remain for the tutor and future needs.
