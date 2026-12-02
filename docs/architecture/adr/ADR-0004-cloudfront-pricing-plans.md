# ADR-0004: CloudFront flat-rate Pro for the student distribution, pay-as-you-go for admin

- **Status:** Accepted (2026-12-01). Amended by [ADR-0034](ADR-0034-edge-caching-on-pro.md) (2026-12-02; Well-Architected review v2).
- **Sources:** Binding decision 2; working/01 ADR-E3/E5

## Context
CloudFront flat-rate plans bundle the distribution, the WAF ACL (up to 25 rules) with its request fees, log ingestion and one hosted zone, with no overage charges. Pro costs USD 15/month and allows 10M requests, 10 behaviours and no custom header policies. The expected volume is about 3–4M requests/month at 1k students and about 35M at 10k.

## Decision
- Prod student distribution: **Pro** flat-rate plan.
- Admin distribution: **pay-as-you-go** (≈ USD 11/month including its WAF), so it can use custom response-header policies.
- Apex redirect and dev distributions: **Free** plans.
- Use only Pro-compatible features on the student distribution: managed cache and origin policies, and CloudFront Functions for headers.
- Switch the student distribution to pay-as-you-go (not Business) when it sustains more than 8M requests/month (alarm at 70 % of the allowance), roughly at 2.5–3k students.

## Alternatives considered
- Pay-as-you-go everywhere (≈ USD 22 for student at 1k, and unbounded during attacks).
- Business plan (USD 200).

## Consequences
- Denial-of-wallet protection at launch.
- Bot Control is not available on Pro; it is deferred anyway.
- The switch is a billing setting with no redesign.
- At 10k the student edge costs about USD 80/month on pay-as-you-go.
