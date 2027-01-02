# Retention enforcement

This page shows how each period in the README retention schedule ([README §11.5](../architecture/README.md#115-retention-schedule-prv-04-dpo-to-confirm), PRV-04, ADR-0019) is enforced and where that is checked. The DPO has not yet approved the schedule (README §16, item 8).

- **Postgres:** `supabase/tests/retention/schedule.test.sql` runs each purge job's own `cron.job` command against rows just inside and just outside the period. A job that is missing, renamed or inactive fails `pnpm run db:test`.
- **S3:** `ops/aws/test/policies.test.mjs` checks the lifecycle and Object Lock JSON.
- **Platform dashboards:** settings that cannot be code are recorded below (CLAUDE.md §2.11).

## Schedule and enforcement

| Data | Period | Enforced by | Checked by |
|---|---|---|---|
| Account and profile | Account lifetime; inactive 24 months → warning → erasure | `profile-inactivity` (03:10, `profile.inactivity_job()`, which runs `profile.inactivity_run`; `inactivity_sweep` is only a wrapper): warns an account with `last_active_at` over 24 months old (`user.inactivity.warned`, one email and one inbox message), clears the warning when the student has been active since, and 30 days after the warning starts the normal erasure ([README §11.4](../architecture/README.md#114-gdpr-rights-adr-0019-adr-0029-intent)) with its 7-day grace. `last_active_at` moves at sign-in and token refresh, at most once per UTC day; a sign-in that Auth recorded (`auth.users.last_sign_in_at`) also counts as activity, in case that write failed. Suspended accounts are never erased by this job, and neither is an account on a paid plan (`profile.users.tier`, from `subscription.changed`): the erasure would cancel the plan, so it is neither warned nor erased and a warning it has is dropped. The warning and erasure steps run each account in its own sub-transaction: one that fails is skipped and counted, and the others go on (an alert reaches the profile alert through the `profile-inactivity` job route). Clearing warnings is one bulk update. The warning and the erasure take the same locks in the same order (advisory lock, Auth row, profile row) | schedule.test.sql; `profile/inactivity.test.sql` |
| Account that was never confirmed (email, name, date of birth and study details in Supabase Auth) | 30 days after the last confirmation link | `profile-retention` (`profile.purge_retention()`) deletes the Auth user and its rows in the Auth log. Invited accounts stay | schedule.test.sql |
| Learning profile, exam attempts and feedback (an exercise attempt keeps the seconds the student spent with the page visible, 0 to 3600, and the hints opened, 0 to 3: `exams.exercise_attempts.duration_sec` and `hints_used`, erased with the attempt), planner, islands, focus sessions, daily goal; the old city until its tables are dropped | Account lifetime | Erasure handlers. `adaptive-`, `exams-`, `planner-` and `gamification-retention` delete what is left for tombstoned users | schedule.test.sql (jobs scheduled); module tests |
| **Planned, not stored yet** (ADR-0065, Proposed): `confidence` and `mistake_kind` on `exams.exercise_attempts`, `seen_sec` on `exams.attempt_items` | *Proposed:* account lifetime, like the answer. The DPO decides (DPIA §8 question 12) | They go with their attempt: columns on its row, no job of their own. See [below](#planned-signals-with-an-answer) | Each task that stores one adds the proof |
| Study map (ADR-0070): `gamification.presence`, one row per student with the course and, with consent, the university | At most 2 hours | `gamification-presence-purge` (every hour at :20) deletes rows older than 1 hour; the erasure handler; `gamification.purge_retention()` for erased users | supabase/tests/gamification/study_map.test.sql |
| Study map: the choice to be counted at a university (`gamification.campus_sharing`) | Account lifetime, also after it is withdrawn, as proof | The erasure handler; `gamification.purge_retention()` for erased users | the same test |
| Lesson notes and bookmarks (`content.lesson_notes`) | Account lifetime, also for an unpublished lesson | A row with no note and no bookmark is deleted at once; the erasure handler deletes the rest; `content-publish-jobs-purge` (03:30, `content.purge_expired()`) deletes notes left for tombstoned users | `content/lesson_notes.test.sql` |
| Marks and reading positions in books (`content.book_annotations`, `content.book_positions`) | Account lifetime, also when the book gets a new edition | A mark that the student deletes goes at once, with its comment; the erasure handler deletes the rest; `content-publish-jobs-purge` (03:30) deletes what is left for tombstoned users | `content/book_marks.test.sql` |
| Completed planner items | 12 months | `planner-retention` (04:30) | schedule.test.sql |
| Planner: cancellation of an erasure request (`planner.erasure_cancellations`) | 35 days after the cancellation | `planner-retention` (04:30) | `planner/reminder_pauses.test.sql` |
| Tutor Q&A text | 180 days | `tutor.messages.expires_at` (capped at +180 d by a check); `tutor-retention` (04:15) deletes messages, then emptied conversations | schedule.test.sql |
| Raw analytics events and device signals | 30 days | `analytics-retention` (03:45) on `analytics.events_raw` | schedule.test.sql |
| Curated analytics | 24 months | `analytics-retention` on `daily_activity`, `ux_funnel` and `tutor_topics` | schedule.test.sql |
| Anonymous aggregates | Indefinite | Not purged (`analytics.daily_aggregates`) | schedule.test.sql |
| In-app notifications | 90 days | `notifications.inbox.expires_at` (capped at +90 d); `notifications-retention` (04:45) | schedule.test.sql |
| Notifications: erasure requests and their cancellations (`notifications.erasure_events`) | 35 days after each is stored | `notifications-retention` (04:45) | `notifications/erasure_events.test.sql` |
| Billing invoice references | 7 years | `billing.invoices.expires_at` (default +7 y); `billing-retention` (04:30) | schedule.test.sql |
| Billing: cancellation of an erasure request (`billing.erasure_cancellations`) | 35 days after the cancellation | `billing-retention` (04:30) | `billing/erasure_cancellations.test.sql` |
| Outbox / processed events / tombstones | 30 / 7 / 35 days | `event-tables-purge` (03:15), which refuses shorter windows | `events/retention.test.sql`; schedule.test.sql |
| Queue dead letters / archives (all queues except notifications' own) | 14 / 7 days | `event-queues-purge` (03:20) on the DLQ and archive of every pgmq queue, new ones included, except `notifications_email` and `notifications_feedback`. Notifications purges those itself: archives 7 days, `notifications_email_dlq` and `notifications_feedback_dlq` 30 days (D-08) | `events/queue_purge.test.sql`; schedule.test.sql |
| pg_cron run log (`cron.job_run_details`, no personal data) | 3 days | `cron-log-purge` (03:25). Keeps dev under the Free plan's 500 MB (ADR-0053) | schedule.test.sql |
| Application logs | Plan default, at most 30 days | Platform settings, below | Dashboard |
| Admin audit | 2 years | `admin.audit_log.retain_until` (+2 y); `admin-retention` (03:45) deletes rows only once they are copied off-site. S3 `audit/`: 731 days | schedule.test.sql; `admin/schema.test.sql` (unexported rows stay); policies.test.mjs |
| Erasure ledger | ≈ 100 days | S3 `erasure-ledger/`: Object Lock 100 days, expiry 101 days. The database copy `profile.erased` is deleted after 100 days by `profile-retention` (03:30) | policies.test.mjs; schedule.test.sql |
| Supabase daily backups / off-site dumps / PITR | 7 / 35 / 7 days | Supabase plan (below). S3 `qmath-prod-offsite` lifecycle: 35 days | Dashboard; policies.test.mjs |
| GDPR exports | 7 days | `gdpr-exports` (every minute while there is work, `platform.call_job`): zips the parts, sets `READY` with `expires_at` = +7 d, then after 7 days deletes the parts and archive through the Storage API and marks the tracker `EXPIRED`. An export still unfinished 7 days after the request loses its parts and is marked `FAILED`. Erasure finalisation deletes all of a user's export objects first | `retention/schedule.test.sql`; unit tests in `profile/gdpr-orchestrator/exports.test.ts`; `tests/e2e/gdpr/choreography.spec.ts` |
| Bedrock invocation logs | Disabled in prod | Bedrock account setting (ADR-0016) | Checklist in [bedrock-account-setup.md](bedrock-account-setup.md) |

Times are UTC (the pg_cron default) and come from the migrations. The architecture docs name a single nightly `retention-sweep` job (README §7 line 327, README §4.3 line 140, `contracts/events.md` line 67, `traceability.md` line 80). The code runs one job per module instead, between 03:15 and 05:15 UTC.

The 7-day erasure grace ([README §11.4](../architecture/README.md#114-gdpr-rights-adr-0019-adr-0029-intent)) is a deadline, not a retention period. `erasure-execute` enforces it, and the profile tests cover it.

### Planned: signals with an answer

ADR-0065 is Proposed, and none of its three signals is stored yet. The flag `exams.answer-signals` is not built yet; it will be off by default, and in production it stays off until the DPO has signed the DPIA with the signals.

- **Export:** exams' export (`packages/modules/src/exams/events/privacy.ts`) lists its columns by name, so a new column is left out until it is added there. It must name `confidence` and `mistake_kind` for exercise attempts and `seen_sec` for exam questions.
- **Erasure:** no step of its own. The handler deletes the rows of `exams.exercise_attempts` and `exams.attempts`, `exams.attempt_items` go with their attempt, and `exams-retention` deletes what is left for tombstoned users.
- **Proof:** each task that stores a signal tests both: the column is in the export, and nothing is left after the erasure.

## Log and backup settings

None of these were confirmed in a dashboard for this page. "To confirm" means: read the value in the dashboard and record it here.

| Platform | Setting | Required | Value | Status |
|---|---|---|---|---|
| Vercel (`qmath-web`, `qmath-admin`, `qmath-grader`) | Runtime log retention | At most 30 days, no personal data (README §11.5, §13) | Plan default. Logs are JSON from `@qmath/server` with `email`, `name`, `prompt`, `answer` and `Authorization` redacted | To confirm in the dashboard |
| Vercel | Log drains | None (proposed, for the DPO) | None in the repo | To confirm in the dashboard |
| Supabase (`qmath-dev`, `qmath-prod`) | Log retention (API, Postgres, Auth, Storage) | At most 30 days (proposed, for the DPO; README §11.5 names only Vercel and Sentry) | Plan default | To confirm in the dashboard |
| Supabase `qmath-dev` | Daily backups | None needed | Free plan: no daily backups ([platform-setup.md](platform-setup.md)) | From the repo |
| Supabase `qmath-prod` | Daily backups / PITR | 7 days / 7 days from about 10k students | Pro plan: 7 days. PITR is not on yet | Set at prod creation |
| Sentry (EU region) | Event data retention | At most 30 days, no personal data | Plan default (Developer plan for development). The SDK sends no default PII and scrubs events (`packages/server/src/obs/sentry.ts`) | To confirm in the dashboard |
| PostHog (EU Cloud) | Event and session-replay retention | No row in README §11.5 (gap 3) | Not set up yet ([platform-setup.md](platform-setup.md), "Later") | Set when the project is created |
| AWS Bedrock | Model invocation logging | Off in prod | Off (ADR-0016) | Checklist in bedrock-account-setup.md |

If a plan's retention cannot be lowered to 30 days, record the actual value here. Ask the DPO whether README §11.5 needs to change: ADR-0019 states 14–90 days for logs.

## Gaps

These were found by XCT-02 and are not fixed in it.

1. **Inactive accounts.** The sweep scans `profile.users` once a day without an index on `last_active_at`, which is fine at launch scale; the first thing to add when the table grows is a partial index on `last_active_at where status = 'active' and inactivity_warned_at is null`. A dead-lettered or bounced warning does not stop the erasure: support should check `notifications_events_dlq` for `user.inactivity.warned` before `deleted_after` (RB-07 block 1): the purge deletes dead letters after 14 days, well before the erasure starts about 30 days after the warning. Closed by PRF-03b: the `profile-inactivity` job warns, then starts the erasure 30 days later if the account stays inactive (table above). Support can cancel a started erasure; if the account is still inactive, the next daily run warns it again.
2. **GDPR exports.** Closed by D-05: the `gdpr-exports` job assembles, expires and deletes exports, and erasure deletes a user's export objects (table above). A tracker whose parts never all arrive is alerted by `gdpr-tracker-check` after 72 h, and after 7 days its parts are deleted and it is `FAILED`. Finished trackers go after 100 days (`profile-retention`).
3. **PostHog** stores consented UX analytics, but README §11.5 gives it no retention period.

When a gap is closed, replace its `todo` and `fail` in `supabase/tests/retention/schedule.test.sql` with a real test, and update the row above.
