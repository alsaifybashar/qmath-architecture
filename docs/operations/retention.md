# Retention enforcement

This page shows how each period in the README retention schedule ([README §11.5](../architecture/README.md#115-retention-schedule-prv-04-dpo-to-confirm), PRV-04, ADR-0019) is enforced and where that is checked. The DPO has not yet approved the schedule (README §16, item 8).

- **Postgres:** `supabase/tests/retention/schedule.test.sql` runs each purge job's own `cron.job` command against rows just inside and just outside the period. A job that is missing, renamed or inactive fails `pnpm run db:test`.
- **S3:** `ops/aws/test/policies.test.mjs` checks the lifecycle and Object Lock JSON.
- **Platform dashboards:** settings that cannot be code are recorded below (CLAUDE.md §2.11).

## Schedule and enforcement

| Data | Period | Enforced by | Checked by |
|---|---|---|---|
| Account and profile | Account lifetime; inactive 24 months → warning → erasure | Erasure ([README §11.4](../architecture/README.md#114-gdpr-rights-adr-0019-adr-0029-intent)). **No inactivity job** (gap 1) | `todo` in schedule.test.sql |
| Learning profile, exam attempts, planner, city | Account lifetime | Erasure handlers. `adaptive-`, `exams-`, `planner-` and `gamification-retention` delete what is left for tombstoned users | schedule.test.sql (jobs scheduled); module tests |
| Completed planner items | 12 months | `planner-retention` (04:30) | schedule.test.sql |
| Tutor Q&A text | 180 days | `tutor.messages.expires_at` (capped at +180 d by a check); `tutor-retention` (04:15) deletes messages, then emptied conversations | schedule.test.sql |
| Raw analytics events and device signals | 30 days | `analytics-retention` (03:45) on `analytics.events_raw` | schedule.test.sql |
| Curated analytics | 24 months | `analytics-retention` on `daily_activity`, `ux_funnel` and `tutor_topics` | schedule.test.sql |
| Anonymous aggregates | Indefinite | Not purged (`analytics.daily_aggregates`) | schedule.test.sql |
| In-app notifications | 90 days | `notifications.inbox.expires_at` (capped at +90 d); `notifications-retention` (04:45) | schedule.test.sql |
| Billing invoice references | 7 years | `billing.invoices.expires_at` (default +7 y); `billing-retention` (04:30) | schedule.test.sql |
| Outbox / processed events / tombstones | 30 / 7 / 35 days | `event-tables-purge` (03:15), which refuses shorter windows | `events/retention.test.sql`; schedule.test.sql |
| Application logs | Plan default, at most 30 days | Platform settings, below | Dashboard |
| Admin audit | 2 years | `admin.audit_log.retain_until` (+2 y); `admin-retention` (03:45) deletes rows only once they are copied off-site. S3 `audit/`: 731 days | schedule.test.sql; policies.test.mjs |
| Erasure ledger | ≈ 100 days | S3 `erasure-ledger/`: Object Lock 100 days, expiry 101 days. The database copy `profile.erased` is deleted after 100 days by `profile-retention` (03:30) | policies.test.mjs; schedule.test.sql |
| Supabase daily backups / off-site dumps / PITR | 7 / 35 / 7 days | Supabase plan (below). S3 `qmath-prod-offsite` lifecycle: 35 days | Dashboard; policies.test.mjs |
| GDPR exports | 7 days | `profile-retention` marks expired export trackers `EXPIRED`. **Nothing deletes the files in the `gdpr-exports` bucket** (gap 2) | schedule.test.sql (`todo`) |
| Bedrock invocation logs | Disabled in prod | Bedrock account setting (ADR-0016) | Checklist in [bedrock-account-setup.md](bedrock-account-setup.md) |

README §8 lists a single `retention-sweep` job at 03:30. The code runs one job per module instead, between 03:15 and 05:15. The times above come from the migrations.

## Log and backup settings

None of these were confirmed in a dashboard for this page. "To confirm" means: read the value in the dashboard and record it here.

| Platform | Setting | Required | Value | Status |
|---|---|---|---|---|
| Vercel (`qmath-web`, `qmath-admin`, `qmath-grader`) | Runtime log retention | At most 30 days, no personal data (README §11.5, §13) | Plan default. Logs are JSON from `@qmath/server` with `email`, `name`, `prompt`, `answer` and `Authorization` redacted | To confirm in the dashboard |
| Vercel | Log drains | None, unless this page is updated | None in the repo | To confirm in the dashboard |
| Supabase (`qmath-dev`, `qmath-prod`) | Log retention (API, Postgres, Auth, Storage) | At most 30 days | Plan default | To confirm in the dashboard |
| Supabase `qmath-dev` | Daily backups | None needed | Free plan: no daily backups ([platform-setup.md](platform-setup.md)) | From the repo |
| Supabase `qmath-prod` | Daily backups / PITR | 7 days / 7 days from about 10k students | Pro plan: 7 days. PITR is not on yet | Set at prod creation |
| Sentry (EU region) | Event data retention | At most 30 days, no personal data | Plan default (Developer plan for development). The SDK sends no default PII and scrubs events (`packages/server/src/obs/sentry.ts`) | To confirm in the dashboard |
| PostHog (EU Cloud) | Event and session-replay retention | No row in README §11.5 (gap 3) | Not set up yet ([platform-setup.md](platform-setup.md), "Later") | Set when the project is created |
| AWS Bedrock | Model invocation logging | Off in prod | Off (ADR-0016) | Checklist in bedrock-account-setup.md |

If a plan's retention cannot be lowered to 30 days, record the actual value here. Ask the DPO whether README §11.5 needs to change: ADR-0019 states 14–90 days for logs.

## Gaps

These were found by XCT-02 and are not fixed in it.

1. **Inactive accounts.** No job reads `profile.users.last_active_at` or sets `inactivity_warned_at`, so no warning or erasure happens after 24 months.
2. **GDPR export files.** Export parts and archives in the `gdpr-exports` bucket are never deleted. The 7-day expiry only changes the tracker. Storage objects must be removed through the Storage API, not by deleting `storage.objects` rows.
3. **PostHog** stores consented UX analytics, but README §11.5 gives it no retention period.

When a gap is closed, remove its `todo` in `supabase/tests/retention/schedule.test.sql` and update the row above.
