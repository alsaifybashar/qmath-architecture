# ADR-0053: Dev runs on the Supabase Free plan

- **Status:** Accepted (2026-12-25). Decided by the maintainer. Supersedes only "Supabase Pro" for the dev project in [ADR-0043](ADR-0043-managed-platform-vercel-supabase.md). Prod stays on Pro.
- **Sources:** ADR-0043; README §3.3; [platform-setup.md](../../operations/platform-setup.md); [Supabase compute billing](https://supabase.com/docs/guides/platform/manage-your-usage/compute); [changes after a project transfer](https://supabase.com/docs/guides/platform/project-transfer/what-changes); [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

## Context
- A Pro organization includes compute credit for one small project. With `qmath-dev` and `qmath-prod` in the same organization, dev adds about USD 10 a month.
- Supabase sets the plan per organization, so projects on different plans need separate organizations.

## Decision
1. `qmath-dev` is in its own Free organization, `qmath-free`. `qmath-prod` stays in the Pro organization.
2. Dev stays within the Free limits: 500 MB of database per organization and 5 GB of egress a month. `cron-log-purge` keeps the pg_cron run log to 3 days, because without it the log alone passes 500 MB in about two months.

## Alternatives
- **Keep both projects on Pro.** No pausing and daily backups for dev, for about USD 10 a month. Not needed for synthetic data.
- **Delete dev.** Rejected: every release first passes the dev job (ADR-0052).

## Consequences
- **Accepted risk:** dev has no Supabase backups. It holds synthetic data only and can be rebuilt from the migrations and the seed.
- **Accepted risk:** Supabase can pause dev after about a week of low activity. Its docs don't say whether `pg_cron` counts as activity. While dev is paused, the dev job fails and no release can run. Resuming is manual (platform-setup §1).
- Dev runs on smaller compute (Nano) than prod, so a load test on dev does not measure prod.
- **Revert:** transfer `qmath-dev` back to the Pro organization. The project ref, keys and connection strings do not change.
