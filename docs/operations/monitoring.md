# Monitoring: errors, logs, metrics, uptime, alerts and spend limits

This page records how Qmath is observed and which hard limits are set on the dashboards that can't be code (CLAUDE.md §2.11). The code part lives in `packages/server/src/obs/` and in `apps/{web,admin}/instrumentation.ts`. A human sets up the dashboard parts; tick each item off in the PR that does it. Sources: [README §13](../architecture/README.md), [ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md), [ADR-0040](../architecture/adr/ADR-0040-operations-readiness.md) (paging intent). Runbook IDs are those of the [runbook catalogue](runbooks/README.md).

## 1. Errors: Sentry (EU)

- Sentry organization with data storage in the **EU** region ([platform-setup.md §4](platform-setup.md)); projects `qmath-web` and `qmath-admin`.
- Each app's `instrumentation.ts` calls `createInstrumentation` from `@qmath/server/obs`. It initialises Sentry on the server and wires `onRequestError`; route handlers wrapped in `route()` report unexpected errors (the 500s) with the module and correlation id.
- **EU only.** The DSN must be an EU ingest URL (`https://<key>@o<id>.ingest.de.sentry.io/<project>`). A DSN on any other host disables Sentry and logs `sentry disabled` at `error` level; a missing DSN disables it at `info` level (local runs).
- **No personal data.** Every error and every trace is rebuilt from a short list of fields before it is sent (`scrubSentryEvent`): method, route, status, times, the error with its stack trace and our source lines around it, breadcrumbs of outgoing requests, versions, and the tags below. Left out are the user, IP address, request headers, cookies, body, query string, local variables, console lines and anything not on the list. A database span keeps only the first word of its statement. A user ID is never sent; `pseudo_uid` (an HMAC) may be added as a tag for grouping.
  - **Paths.** The request shows the route of Next.js, such as `/[locale]/(app)/courses/[courseId]`, when the SDK knows it. Any other URL (in the middleware, on the error page, in outgoing requests, in an error message) loses its user name, password and query, and each segment of its path becomes `[id]`, except: lowercase letters and hyphens (at most 40), a version such as `v1`, a name in square brackets or parentheses, `_error` and `_not-found`. A calendar link or an ID is therefore not sent, but a lowercase name in a path (`/en/people/anna-svensson`) is. Never put a name in a URL.
  - **Error messages.** E-mail and IP addresses, tokens, ULIDs, UUIDs and prefixed IDs such as `cus_...` are masked, and URLs as above. Other text is sent as it is, so never put a name or a student's text in one.
- **What else is sent.** Two kinds of data from the SDK do not pass `scrubSentryEvent`, and hold only counts: `sessions` (Node.js only: per minute, how many requests ended well, with an error or in a crash, with `release` and `environment`) and `client_report` (how many events the SDK dropped, and why). The SDK's session per process has a field for the user, so it is switched off.
- **The SDK must not bypass this.** By default the SDK streams traces past `beforeSendTransaction` and collects headers, bodies and variables whatever `sendDefaultPii` says. `buildSentryOptions` therefore sets `traceLifecycle: 'static'`, turns off `dataCollection` except for `x-correlation-id`, and sends no trace headers to other services. `instrumentation.test.ts` in each app runs the installed SDK, for Node.js and edge, and fails when one of the made-up secrets in its requests, or a new kind of data, would leave the process. Run it when you upgrade `@sentry/nextjs`; do not weaken it to get an upgrade through.
- **Tags:** `app` (`web` or `admin`) is on every error and trace. `module` is there when the path is `/api/{module}/v1/...`. `correlationId` is on errors whose request carries a valid `x-correlation-id`; the middleware sets one. The SDK reads a request before our middleware runs, so a trace has a `correlationId` only when the request arrived with a valid one: normally it has none. To get from a trace to the logs, use the route and the time, or the error with the same trace ID. Errors that a route handler turns into a 500 reach Sentry through `reportError` with `module` and `correlationId`.
- **Alert messages** (`reportAlert`) are sent without a stack trace (`attachStacktrace: false`), so Sentry groups them by their text: one issue per alert and module. Errors keep their own stack trace and are grouped by it.
- Environment variables, set per environment in each Vercel project:

  | Name | Value |
  |---|---|
  | `SENTRY_DSN` | the project's EU DSN (never committed) |
  | `SENTRY_TRACES_SAMPLE_RATE` | optional, 0 to 1, default `0.1` |

  `VERCEL_ENV` becomes the Sentry `environment` and `VERCEL_GIT_COMMIT_SHA` the `release`. A release is a Sentry tag, never a metric dimension.
- **Sentry alert rules** (to email and the on-call phone): error rate per `module` tag above 5 % of requests for 5 min, and any new issue in `admin`. Both name RB-03 in their description.

## 2. Logs

- `createLogger` writes one JSON object per line: `ts`, `level`, `msg`, `service`, optional `module`, then the fields. Vercel keeps the lines per plan (at most 30 days, README §11.4); Supabase logs stay in its dashboard.
- Fields are redacted deeply: `email`, `name`, `prompt`, `answer`, `message`, `Authorization`, `cookie`, `set-cookie`, tokens, passwords, secrets, `ip` and `phone` become `[redacted]`; e-mail addresses, JWTs and bearer tokens inside strings are masked; an `Error` is reduced to its name. Pass IDs and codes, not text.
- Always log `correlationId`. `release` may go in logs; it may not be a metric dimension.

## 3. Metrics

`createMetrics` accepts only the metrics and dimensions in this table; anything else throws in tests and development and is dropped with a warning in prod. Samples go to a sink; `logMetricSink` writes them as JSON log lines (`type: "metric"`). The daily rollup in `platform.metrics_daily` (README §13) uses the same names.

| Metric | Kind | Dimensions |
|---|---|---|
| `http_requests_total` | counter | `module`, `status_class` |
| `ai_tokens_total` | counter | `direction`, `model_class`, `pool` |
| `ai_cost_usd_micros_total` | counter | `model_class`, `pool` |
| `quota_rejections_total` | counter | `scope`, `pool` |
| `tutor_busy_total` | counter | none |
| `exam_submissions_total` | counter | `outcome` |
| `grading_duration_seconds` | histogram | `grading_kind` |
| `signups_total` | counter | `auth_provider` |
| `analytics_events_dropped_total` | counter | `drop_reason` |
| `dead_letter_depth` | gauge | `module` |
| `outbox_lag_seconds` | gauge | `module` |

| Dimension | Allowed values |
|---|---|
| `module` | the 11 modules |
| `outcome` | `ok`, `error`, `rejected` |
| `status_class` | `2xx`, `3xx`, `4xx`, `5xx` |
| `direction` | `input`, `output` |
| `model_class` | `haiku`, `sonnet`, `nova` |
| `pool` | `free`, `paid` |
| `scope` | `daily`, `monthly`, `deep`, `grading`, `global` |
| `grading_kind` | `symbolic`, `ai` |
| `auth_provider` | `email`, `google`, `microsoft`, `apple` |
| `drop_reason` | `invalid`, `oversized`, `rate_limited`, `no_consent` |

User IDs, release strings, correlation IDs, paths and free text are never dimensions. To add a dimension or value, change `METRIC_DIMENSIONS` and this table together; the unit test fails if a dimension name looks like an identifier.

## 4. Uptime checks

An external uptime monitor (EU-hosted provider chosen by the platform owner; it must support 1-minute checks from at least two locations and phone or SMS alerts) runs these checks **every minute, all day, including exam windows** (README §13, api.md §2.7):

| Check | URL | Passes when |
|---|---|---|
| Static health | `https://<web domain>/health.json` | 200 |
| Profile health | `https://<web domain>/api/profile/v1/health` | 200 and `"status":"ok"` |
| Billing health | `https://<web domain>/api/billing/v1/health` | 200 and `"status":"ok"` |

A check raises an alert after **5 consecutive minutes** of failure. The health routes check only Postgres and configuration, so a failure means the platform is down, not a vendor such as Bedrock. The admin plane sits behind an IP allowlist and is watched through Sentry and the Vercel deployment status, not the external monitor. The monthly availability figure for the admin health view is uptime-check success times the per-module 2xx ratio.

## 5. Alert routes

Every alert goes to **email and the on-call phone** (owner first, then backup; escalation per [PB-02](runbooks/README.md)) and names a runbook ID in its description (ADR-0040).

| Alert | Source | Threshold | Runbook |
|---|---|---|---|
| Availability check failing | uptime monitor | 5 min | RB-03; RB-11 if Supabase is down |
| Error-rate spike per module | Sentry | > 5 % for 5 min | RB-03 |
| Dead-letter queue not empty | `dead_letter_depth` | > 0 | RB-07 |
| Outbox lag | `outbox_lag_seconds` | > 15 min | RB-07 |
| Stale scheduled job | `platform.job_runs` | a named job misses 2 runs | RB-07 |
| AI spend ladder | tutor module | 70 / 85 / 95 / 100 % of the cap | RB-06 |
| Bedrock throttles or breaker open | tutor module, AWS Health | any `ThrottlingException`; breaker `OPEN` | RB-08 |
| No exam submissions or lesson completions | `exam_submissions_total`, lesson events | 0 for 2 h between 08:00 and 22:00 | PB-02 |
| Vendor spend | Vercel, Supabase, AWS Budgets | 80 % of the limit in §6 | PB-03 |

## 6. Hard spend limits

Set each limit before the first production traffic and re-check it in PB-03. The Vercel, Supabase and AWS-account ceilings add up to USD 290, inside the C-06 envelope of USD 300 a month. They are ceilings, not forecasts: the expected platform cost at 1k students is USD 91.5, and AI is held to its USD 120 cap (README §13.2, ADR-0043; the USD 91.5 and USD 120 figures are background estimates from hosting-alternatives §7).

| Vendor | Setting | Where | Limit | Alert at 80 % |
|---|---|---|---|---|
| Vercel | **Spend Management**, hard limit that pauses the projects | Team → Settings → Billing → Spend Management | USD 50 a month of on-demand usage on top of the Pro seat and its USD 20 credit (USD 70 in all). Expected at 1k: inside the credit. Raise it only by PO decision when growing towards 10k (expected USD 150) | USD 40 on-demand, to email and phone |
| Supabase | **Spend cap on** (Pro organization) | Organization → Billing | The cap blocks overage on disk, egress and the other usage lines. Compute, PITR and the custom auth domain are add-ons it does not cover, so the monthly ceiling for the organization is USD 70 (expected at 1k: about USD 40, being the organization fee 25, prod compute 5 and custom domain 10; dev is on the Free plan, ADR-0053; a compute upgrade needs a PO decision and a new limit here) | USD 56, from the daily cost snapshot in the admin cost view and the Supabase usage emails |
| AWS Budgets | **Bedrock budget** `qmath-bedrock-monthly` | [`ops/aws/budget-bedrock.json`](../../ops/aws/budget-bedrock.json) | USD 132 (1.1 × the USD 120 AI cap; RB-06 requires updating it with every cap change) | actual > 80 %, actual > 100 %, forecast > 100 % ([`budget-notification-*.json`](../../ops/aws/)) |
| AWS Budgets | **Account total** `qmath-aws-account-monthly` | [`ops/aws/budget-account-total.json`](../../ops/aws/budget-account-total.json) | USD 150 (Bedrock, off-site backup bucket, audit copy) | same three notifications |
| AWS Budgets | **Dev and CI cap** (dev Vercel role and `qmath-gh-ai-eval`) | AWS Budgets console, [bedrock-account-setup.md §3](bedrock-account-setup.md) | USD 15 | email at 80 % |

Notes:

- The vendor limits and AWS Budgets lag by hours. The real-time AI cap in the tutor module (README §5.4, ADR-0015) is the control; these limits are the backstop (CLAUDE.md §2.9).
- Alerts from Vercel, Supabase and AWS go to the same owner email and phone as §5. The AWS Budgets subscriber is the `ALERT_EMAIL` given to [`ops/aws/setup.sh`](../../ops/aws/setup.sh).
- The admin cost view (FR-ADM-05) shows the daily snapshot of all three vendors next to the live AI spend.

## 7. Checklist for the platform owner

- [ ] Sentry organization in the EU region; both projects created; `SENTRY_DSN` set in each Vercel project and environment; a test error appears with `module` and `correlationId` tags.
- [ ] Sentry alert rules from §1 created, naming RB-03.
- [ ] Uptime monitor with the three checks from §4; the phone alert tested.
- [ ] Vercel Spend Management hard limit and the 80 % alert set (§6).
- [ ] Supabase spend cap on; the 80 % alert from §6 recorded.
- [ ] AWS Budgets applied through `ops/aws/setup.sh`; the dev and CI cap created (§6).
