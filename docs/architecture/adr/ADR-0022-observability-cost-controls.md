# ADR-0022: EMF metrics, selective tracing, cheap uptime checks and layered cost controls

- **Status:** Accepted (2026-12-01). Amended by [ADR-0030](ADR-0030-cost-rebase-observability-config.md), [ADR-0040](ADR-0040-operations-readiness.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/07 ADR-OBS-01..04, ADR-COST-02/05

## Context
NFR-09 and FR-ADM-05 require errors, latency, uptime, cost and AI-token visibility with alarms. Logs and metric cardinality are the hidden cost drivers.

## Decision
- Powertools JSON logs with an explicit retention per log group (the CDK Aspect fails synth otherwise).
- About 40 fixed-cardinality EMF metrics.
- X-Ray active only on the tutor, exams, billing webhook and notifications.
- A Route 53 health check plus one Synthetics canary every 30 min.
- A composite paging alarm.
- A daily Cost Explorer snapshot for the admin view.
- Cost controls in four layers: the app AI cap; Budgets (org 300 / prod 250 / dev 50 / Bedrock + Marketplace); Budgets actions; Cost Anomaly Detection per tag.
- Tagged application inference profiles for AI cost attribution.

## Alternatives considered
- Canary every 5 min.
- X-Ray everywhere or ADOT.
- Cost Explorer per page view.
- CUR now (deferred to about 10k).

## Consequences
- About USD 20/month in prod at 1k.
- Cost alerts lag by up to 24 h, so the app cap is the real-time control.
