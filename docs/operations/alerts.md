# Alerts and dashboards

This page is the full alert set of [README §13](../architecture/README.md) and the three dashboards (ops, AI, cost). Each alert has a threshold, a route and a runbook ID from the [runbook catalogue](runbooks/README.md) (ADR-0040 intent, CLAUDE.md §5). How errors, logs, metrics, uptime checks and spend limits are set up is in [monitoring.md](monitoring.md); this page builds on it and uses no other vendor (ADR-0043).

The alert definitions are code: `ALERTS` in [`packages/server/src/obs/alerts/index.ts`](../../packages/server/src/obs/alerts/index.ts). Its unit test fails when:

- a metric alert names a metric, dimension or value that is not in the fixed metric table (`METRICS`, `METRIC_DIMENSIONS`), or aggregates a metric the wrong way for its kind (gauge `max`, counter `sum`, histogram `p95`);
- an alert names no runbook, or a runbook ID that is not in the catalogue;
- the table in §2 differs from `ALERTS` in its IDs, sources, thresholds or runbooks;
- this page names a metric that is not in the fixed table.

To add or change an alert, change `ALERTS` and §2 in the same PR.

## 1. Routes

Every alert goes to **email and the on-call phone**: owner first, then backup after 15 min without an acknowledgement (ADR-0040 intent, escalation per [PB-02](runbooks/README.md#pb-02-incident-command)). Each alert's description in its tool starts with its primary runbook ID, for example `RB-07: dead-letter queue not empty (dead-letter-depth)`.

| Source | Where it is evaluated | Route |
|---|---|---|
| `uptime` | the external uptime monitor of monitoring.md §4 | the monitor's email and SMS/phone contacts |
| `sentry` | a Sentry alert rule in `qmath-web` and `qmath-admin` (EU) | Sentry email and the Sentry mobile app of the on-call person |
| `metric` | the metric samples (`type: "metric"` log lines, later `platform.metrics_daily`) checked by a scheduled job; on a breach the job sends a Sentry message with the tag `alert=<id>` and the `module` tag | one Sentry alert rule: "a new event with tag `alert` is set" → email and phone |
| `job` | the same scheduled job reads `platform.job_runs` (README §7: each job records its last success there) and the breaker states of the admin health view; on a breach a Sentry message with `alert=<id>` (and the job name in the message for `stale-job`) | the same Sentry rule |
| `event` | the tutor event in the outbox, consumed by notifications (`ai.spend.threshold.crossed` only: ops email to the on-call address, `opsAddress`) and admin (health and cost views) | ops email; an on-call mail rule forwards subjects starting `AI spend` to the phone |
| `vendor` | Vercel Spend Management, Supabase usage email, AWS Budgets ([`ops/aws/budget-notification-*.json`](../../ops/aws/)) | the owner email and phone given to each vendor |

### 1.1 Not wired yet

- `dead-letter-depth` is wired: the `queue-metrics` job (pg_cron every 5 min, `apps/web/app/api/internal/jobs`) reads every module's dead-letter queues and, for each module with depth > 0, sends the Sentry message `RB-07: dead-letter queue not empty (dead-letter-depth, <module>)` (one issue per module) with the tags `alert=dead-letter-depth` and `module`. Without `SENTRY_DSN` it sends nothing; the depth still shows in the admin health view.
- The rest of the scheduled check behind the `metric` and `job` rows does not exist yet, and `platform.job_runs` has no migration yet. Until they do, `outbox-lag`, `stale-job` and `bedrock-breaker-open` show only as `ALARM` in the admin health view, and `no-exam-submissions` is not evaluated.
- The ops email subject (`AI spend 85% of the paid cap for 2026-12`) does not name RB-06; the runbook is linked here and in the Sentry and mail rule names.

## 2. Alert set

| ID | Alert | Source | Threshold | Route | Runbook |
|---|---|---|---|---|---|
| `availability-check` | Availability check failing (static `/health.json`, profile and billing health) | `uptime` | any of the 3 checks fails for 5 consecutive minutes | uptime monitor | RB-03; RB-11 if Supabase `eu-central-1` is down |
| `module-error-rate` | Error-rate spike per module | `sentry` | errors > 5 % of transactions per module tag for 5 min | Sentry metric alert, split by `module` | RB-03 |
| `admin-new-issue` | New issue in the admin app | `sentry` | first event of a new issue with app=admin | Sentry issue alert | RB-03 |
| `dead-letter-depth` | Dead-letter queue not empty | `metric` | dead_letter_depth > 0 for any module | job → Sentry `alert` rule; per module, `max` over 5 min | RB-07 |
| `outbox-lag` | Outbox lag | `metric` | outbox_lag_seconds > 900 for any module | job → Sentry `alert` rule; per module, `max` over 5 min | RB-07 |
| `stale-job` | Stale scheduled job (pg_cron, Vercel cron and GitHub Actions jobs alike) | `job` | a platform.job_runs entry has no success for 2 of its intervals | job → Sentry `alert` rule | RB-07 |
| `ai-spend-ladder` | AI spend ladder step | `event` | ai.spend.threshold.crossed at 70, 85, 95 or 100 % | notifications ops email; admin cost view | RB-06; PB-03 |
| `bedrock-breaker-open` | Bedrock breaker open | `job` | the tutor breaker state is OPEN (ai.circuit.changed) | job → Sentry `alert` rule; admin health view | RB-08 |
| `bedrock-throttles` | Bedrock throttles | `sentry` | any ThrottlingException with module=tutor | Sentry issue alert filtered on the exception type | RB-08 |
| `no-exam-submissions` | No exam submissions | `metric` | exam_submissions_total{outcome=ok} == 0 for 2 h between 08:00 and 22:00 | job → Sentry `alert` rule; `sum` over 120 min, Europe/Stockholm hours | PB-02 |
| `vercel-spend` | Vercel spend at 80 % | `vendor` | on-demand usage at 80 % of the Spend Management limit | Vercel email and push | PB-03 |
| `supabase-spend` | Supabase spend at 80 % | `vendor` | organization cost at 80 % of the monthly ceiling | read from the daily cost snapshot in the admin cost view (Supabase has no configurable cost alert; its usage emails are a second signal) | PB-03 |
| `aws-budget` | AWS budget at 80 % | `vendor` | actual > 80 %, actual > 100 % or forecast > 100 % of a budget | AWS Budgets email to `ALERT_EMAIL` | PB-03; RB-06 for `qmath-bedrock-monthly` |

The limits behind the vendor alerts (Vercel USD 50 on-demand, Supabase USD 70, AWS `qmath-bedrock-monthly` USD 132 and `qmath-aws-account-monthly` USD 150) are in monitoring.md §6. They lag by hours: the real-time AI cap in the tutor module is the control, and these alerts are the backstop (CLAUDE.md §2.9).

Lesson completions: README §13 and ADR-0040 also want an alert on zero lesson completions. The fixed metric table has no lesson-completion metric, so `no-exam-submissions` covers exams only until one is added to `METRICS` (and to monitoring.md §3) and a matching row is added here.

## 3. Dashboards

No dashboard holds a user ID, an e-mail or a release string as a dimension; a release is only a Sentry tag (README §13).

### 3.1 Ops

| Panel | Data | Where |
|---|---|---|
| Module health: alarm state, dead-letter depth, breaker, p95, 5xx | `GET /api/admin/v1/health` (FR-ADM-05) | admin app, health view |
| Monthly availability SLI | uptime success × per-module 2xx ratio (`http_requests_total` by `status_class`) | admin app, health view |
| Errors per module | Sentry events grouped by the `module` tag | Sentry dashboard `Qmath ops` |
| p95 latency per route against the SLOs of README §13.1 | Sentry transactions, p95 by transaction | Sentry dashboard `Qmath ops` |
| Dead-letter depth and outbox lag per module | `dead_letter_depth`, `outbox_lag_seconds` (`max`, by `module`) | admin health view; Vercel logs query `type:metric` |
| Exam submissions per hour by outcome | `exam_submissions_total` (`sum`, by `outcome`) | Vercel logs query `type:metric` |
| Grading duration p95, symbolic and AI | `grading_duration_seconds` (`p95`, by `grading_kind`) | Vercel logs query `type:metric` |

### 3.2 AI

| Panel | Data | Where |
|---|---|---|
| Live AI spend against the cap | `GET /api/admin/v1/costs` | admin app, cost view |
| Cap, pools and tier quotas in force | `GET /api/admin/v1/ai/spend-cap` | admin app, cost view |
| AI cost per day by model class and pool | `ai_cost_usd_micros_total` (`sum`, by `model_class`, `pool`) | admin cost view; Vercel logs query `type:metric` |
| Tokens per day, input and output | `ai_tokens_total` (`sum`, by `direction`, `model_class`, `pool`) | Vercel logs query `type:metric` |
| Quota rejections by scope | `quota_rejections_total` (`sum`, by `scope`, `pool`) | Vercel logs query `type:metric` |
| `TUTOR_BUSY` answers | `tutor_busy_total` (`sum`) | Vercel logs query `type:metric` |
| Breaker state and throttles | `ai.circuit.changed`; Sentry `ThrottlingException` events with module=tutor | admin health view; Sentry |

### 3.3 Cost

| Panel | Data | Where |
|---|---|---|
| Daily cost per vendor and module | `admin.cost_snapshots` (Vercel, Supabase, Bedrock), written by the `cost-snapshot` job at 07:00 | admin app, cost view |
| Month to date against each limit of monitoring.md §6 | `GET /api/admin/v1/costs` (the same snapshots, summed per month) | admin app, cost view |
| AWS budgets | `qmath-bedrock-monthly`, `qmath-aws-account-monthly`, dev and CI cap | AWS Budgets console (EU billing view) |
| Vercel and Supabase usage | vendor usage pages | Vercel → Usage; Supabase → Organization → Usage |

## 4. Setup checklist for the platform owner

Settings that can't be code (CLAUDE.md §2.11). Tick each in the PR that records it.

- [ ] Sentry alert rules in both projects: `module-error-rate` (metric alert, error rate > 5 % for 5 min, split by `module`), `admin-new-issue` (issue alert, `qmath-admin`), `bedrock-throttles` (issue alert, exception type `ThrottlingException`, tag module=tutor), and the `alert` tag rule for every `metric` and `job` alert (issue alert; condition "an event is seen", not "a new issue is created", so a recurring alert fires again; filter "tag `alert` is set"; action interval 60 min). Each rule's name starts with its runbook ID; actions: email and the on-call phone.
- [ ] Sentry dashboard `Qmath ops` with the two Sentry panels of §3.1.
- [ ] Uptime monitor alerts for `availability-check` (monitoring.md §4), description `RB-03`.
- [ ] `opsAddress` for the notifications ops email set to the on-call address, and a mail rule that forwards subjects starting with `RB-` or `PB-` to the phone.
- [ ] Vercel Spend Management 80 % notification, Supabase spend cap, AWS Budgets via `ops/aws/setup.sh` (monitoring.md §6).
- [ ] Saved Vercel log queries for the `type:metric` panels of §3.
- [ ] Fire each route once in dev (a test Sentry message with `alert=dead-letter-depth`, a paused uptime check) and confirm both phones ring.
