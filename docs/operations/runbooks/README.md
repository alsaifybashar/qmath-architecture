# Qmath — Runbook and playbook catalogue

> Platform: Vercel + Supabase + one AWS account for Bedrock and off-site storage ([ADR-0043](../../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md), [architecture README](../../architecture/README.md) §12–§14). This catalogue replaces the v1.1 catalogue (RB-01..RB-15, PB-01..PB-06 as SSM Automation documents), which is at tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/README.md). The numbers below are new; do not map them to the old ones.

Each runbook states its trigger, diagnosis, actions, rollback and escalation, and every critical alert names its runbook ID in its description. Runbooks that change prod data are scripts in `ops/runbooks/` (TypeScript or SQL, run from GitHub Actions with the `prod` environment approval) once they are written; until then the steps below are the procedure. **Break-glass:** RB-01, RB-02, RB-03 and RB-06 may be run by one operator when no second reviewer answers within 60 min: written reason, audit record, review within 2 working days (README §14.3).

Roles: **owner** = platform owner (primary on-call); **backup** = backup operator; **PO** = product owner; **DPO** = data protection officer.

## Index

| ID | Name | Typical trigger | Break-glass |
|---|---|---|---|
| RB-01 | Database restore | Data loss or corruption, failed migration with data damage | ✔ |
| RB-02 | Maintenance mode | Planned work or a module incident | ✔ |
| RB-03 | Vercel instant rollback | Bad deploy: error spike or failed smoke test | ✔ |
| RB-04 | Secret rotation | 90-day schedule, staff change, suspected leak (with RB-10) | |
| RB-05 | GDPR erasure ledger replay | After any restore, before cut-over | |
| RB-06 | AI cap override | AI spend ladder blocks a legitimate need, or spend must stop now | ✔ |
| RB-07 | Dead-letter re-drive and event replay | Dead-letter queue non-empty, consumer bug fixed | |
| RB-08 | Bedrock outage or throttling | Breaker open, Bedrock 5xx or throttle alerts | |
| RB-09 | Personal-data breach | Suspected unauthorised access to personal data | |
| RB-10 | Credential or secret exposure | Secret in a commit, log or screenshot; vendor leak notice | |
| RB-11 | Supabase region outage | Supabase `eu-north-1` unavailable for > 30 min | |

| ID | Playbook | Use when |
|---|---|---|
| PB-01 | Exam-deadline readiness | A known exam cluster is coming |
| PB-02 | Incident command | Any SEV1 or SEV2 |
| PB-03 | Cost spike | A vendor spend alert at 80 %, or an unexplained jump |
| PB-04 | Abuse and rate-limit response | Sign-up spam, scraping, credential stuffing |
| PB-05 | Post-incident review | After every SEV1/SEV2 and every break-glass use |

---

## RB-01 Database restore

- **Trigger:** data loss or corruption in prod; a migration damaged data and a forward fix is not possible; a restore drill (quarterly).
- **Diagnosis:** identify the affected schemas and tables and the last known-good time (Sentry, audit log, `platform.job_runs`). Decide the scope: one module schema, or the whole database.
- **Actions:**
  1. Declare the incident (PB-02). Turn on maintenance for the affected modules (RB-02).
  2. Pick the restore point: PITR timestamp (if enabled), the Supabase daily backup, or the latest off-site dump in `qmath-prod-offsite`.
  3. **Whole database:** restore into a **new** Supabase project in `eu-north-1` (dashboard "Restore to new project", or `pg_restore` of the off-site dump into a fresh project with the same migrations applied). **One module:** `pg_restore --schema=<module>` of the dump into a side schema `<module>_restore`, then copy the rows back by SQL.
  4. Run **RB-05** (erasure ledger replay) for every ledger entry newer than the restore point. Mandatory before any cut-over.
  5. Re-import admin audit rows newer than the restore point from the Object Lock copy.
  6. Smoke-test against the restored project from a Vercel preview deployment.
  7. Cut over: update the Supabase environment variables in the Vercel prod projects and redeploy (whole database), or swap the side schema in (one module). Re-point `pg_cron` consumer and job secrets if the project changed.
  8. Clear maintenance (RB-02). Write an audit record. Keep the old project for 7 days.
- **Rollback:** before cut-over, discard the new project or side schema. After cut-over, revert the environment variables to the old project (it is kept 7 days).
- **Escalation:** owner → backup → Supabase support (Pro ticket, mark as production down). DPO if personal data was lost (RB-09).

## RB-02 Maintenance mode

- **Trigger:** planned work on a module; a module is failing and must stop taking writes; RB-01, RB-11.
- **Diagnosis:** decide which modules (one or several) and the expected end time.
- **Actions:**
  1. `PUT /admin/v1/maintenance/{module}` with `{enabled: true, until, message_en, message_sv}` (step-up). Effective on the server within 30 s and in the UI within 60 s.
  2. If the admin app or the database is down: set the Vercel environment variable `QMATH_MAINTENANCE=<module,...>|all` in the affected project and redeploy (about 1 min); `@qmath/server` honours it without a database read.
  3. Confirm with a request to a module route: `503 MAINTENANCE`; `GET /v1/health` still answers.
- **Rollback:** the same route with `enabled: false`, or remove the environment variable and redeploy.
- **Escalation:** owner → backup. Tell the PO for any student-visible window longer than 30 min.

## RB-03 Vercel instant rollback

- **Trigger:** error-rate spike in Sentry after a deploy; failed post-deploy smoke test; a broken user journey reported.
- **Diagnosis:** compare the current deployment with the previous one (Vercel deployments list, Sentry release tag). Check whether the deploy shipped a migration.
- **Actions:**
  1. Vercel dashboard → project → Deployments → previous production deployment → **Instant Rollback** (or `vercel rollback <deployment-url>`). About 1 min.
  2. If a migration shipped with it: it is backward compatible by rule (expand → backfill → contract), so leave it in place. If it is not, write a forward fix migration; never restore the database to undo a schema change.
  3. Freeze further prod promotions until the fix is merged.
- **Rollback:** promote the newer deployment again once fixed.
- **Escalation:** owner → backup. Vercel support only if rollback itself fails.

## RB-04 Secret rotation

- **Trigger:** the 90-day schedule (Stripe restricted key 180 days); a person leaves; RB-10.
- **Diagnosis:** list the secret, where it is used (Vercel project and environment, Supabase, GitHub secret) and whether a second value can be active at the same time.
- **Actions** (per secret):
  - **Stripe restricted key / webhook secret:** create the new key in Stripe, add it to Vercel (`STRIPE_*`), redeploy, verify a webhook, then revoke the old key.
  - **Consumer secret** (`pg_net` → `/api/internal/*`): the route accepts `CONSUMER_SECRET` and `CONSUMER_SECRET_PREVIOUS`. Set the new value as current in Vercel, redeploy, update the secret in the Supabase Vault, then remove the previous value.
  - **Entitlement cookie key, unsubscribe HMAC key:** same current/previous pattern.
  - **Resend API key, Sentry DSN, IdP client secrets (Google, Microsoft, Apple):** create new, update Vercel or Supabase Auth settings, verify sign-in or send, revoke old.
  - **Supabase `service_role` key / JWT secret:** rotate in Supabase (this signs out every user if the JWT secret changes); plan a maintenance window.
- **Rollback:** restore the previous value while it is still valid.
- **Escalation:** owner → backup. Record every rotation in the admin audit log.

## RB-05 GDPR erasure ledger replay

- **Trigger:** any database or Storage restore (RB-01, RB-11) before cut-over; a restore drill.
- **Diagnosis:** list `erasure-ledger/` objects in `qmath-prod-audit` with `LastModified` after the restore point.
- **Actions:** for each `qmathUserId` in those objects, against the **restored** project:
  1. delete the user's rows in every module schema (the same erasure functions the modules use);
  2. delete the user's Storage objects (`exam-artifacts/{userId}/*`, exports);
  3. delete the auth user if the restored `auth` schema still holds it;
  4. write the tombstones **before** any outbox replay (RB-07).
  Record the count of replayed users in the incident log.
- **Rollback:** none needed (deletions repeat what the user already asked for).
- **Escalation:** owner → DPO if any user cannot be erased.

## RB-06 AI cap override

- **Trigger:** the global or a pool ladder blocks a legitimate need (for example an exam week); or spend must stop immediately (abuse, runaway cost).
- **Diagnosis:** `GET /admin/v1/ai/spend-cap` and the admin cost view: spend per pool, the current ladder step, and the trend.
- **Actions:**
  1. Raise or lower: `PUT /admin/v1/ai/spend-cap` (step-up) with the new cap and pools (pools must sum to the cap). This writes a new `tutor.ai_limits` version and emits `ai.cap.changed`, which re-drives `PENDING_AI`.
  2. Stop AI now: set the cap to the current spend, or set the feature flag `tutor.enabled=false`.
  3. Never raise above the formula maximum (USD 120 at launch) without PO approval in writing; update AWS Budgets to 1.1 × the new cap.
- **Rollback:** `PUT` the previous version's values.
- **Escalation:** owner → PO (approval for any raise).

## RB-07 Dead-letter re-drive and event replay

- **Trigger:** any `{module}_events_dlq` or internal dead-letter queue is non-empty; a consumer bug was fixed and missed events must be re-applied.
- **Diagnosis:** `GET /admin/v1/ops/dlqs`; read sample messages and the consumer's Sentry errors. Fix the cause first.
- **Actions:**
  1. Re-drive: `POST /admin/v1/ops/dlqs/{queue}/redrive` (step-up) moves messages back to the source queue.
  2. Replay from the outbox: `POST /admin/v1/ops/event-replays {from, to, sources[], consumers[]}` (step-up). Replayed messages carry `replay-name`, so consumers skip external side effects.
  3. Watch the queue drain and the dead-letter queue stay empty.
- **Rollback:** none; consumers are idempotent. Stop a replay by deleting its remaining messages from the target queue.
- **Escalation:** owner → module owner.

## RB-08 Bedrock outage or throttling

- **Trigger:** `ai.circuit.changed` to `OPEN`; Bedrock 5xx or `ThrottlingException` alerts; TTFT SLO burn.
- **Diagnosis:** AWS Health Dashboard for Bedrock in eu-north-1 and the source regions of the `eu.` profiles; throttles vs errors; which model and route.
- **Actions:**
  1. Confirm the breaker opened and the UI hides the tutor (`client.json` `tutor.available=false`). Lessons and exams are unaffected.
  2. Throttling only: lower `deep` routing (flag `tutor.r3.enabled=false`) and AI-grading concurrency; request a quota increase for the profile.
  3. Outage: leave the breaker open; AI grading stays queued and parks as `PENDING_AI`. Post a status message.
  4. After recovery the breaker half-opens on its own; `ai-pending-redrive` and `ai.cap.changed` re-drive parked grading.
- **Rollback:** re-enable flags.
- **Escalation:** owner → AWS Support (Bedrock). Vertex AI EU is the documented fallback only once GA and DPIA-approved.

## RB-09 Personal-data breach

- **Trigger:** suspected unauthorised access to, or loss of, personal data (alert, vendor notice, report).
- **Diagnosis:** scope: which data, which users, since when, which vector. Preserve evidence: export Vercel and Supabase logs, Sentry events, audit rows and the GitHub audit log before they age out.
- **Actions:**
  1. Declare SEV1 (PB-02). Contain: rotate exposed credentials (RB-10), block the vector (Firewall rule, revoke sessions, disable the feature by flag or RB-02).
  2. Start the breach register entry with times. The DPO decides on notification to IMY **within 72 h** of awareness (GDPR Art. 33) and on notifying students (Art. 34).
  3. Notify affected subprocessors or receive their report (Vercel, Supabase, AWS, Stripe, Resend, Sentry, PostHog).
  4. Eradicate and recover; run PB-05.
- **Rollback:** not applicable.
- **Escalation:** owner (incident manager) → DPO (notification decision) → PO (communications).

## RB-10 Credential or secret exposure

- **Trigger:** gitleaks or GitHub secret-scanning alert; a secret seen in a log, screenshot or chat; a vendor leak notice.
- **Diagnosis:** which secret, where exposed, since when; check the vendor's access logs for use (Stripe, Supabase, AWS CloudTrail for the Bedrock account, Vercel audit log).
- **Actions:**
  1. Rotate immediately (RB-04); revoke the old value even if it breaks something briefly.
  2. Remove it from the source (rewrite history only for a public leak; otherwise revoke is enough).
  3. If the logs show use: treat as RB-09.
- **Rollback:** not applicable.
- **Escalation:** owner → backup → DPO if personal data may have been reached.

## RB-11 Supabase region outage

- **Trigger:** Supabase status shows `eu-north-1` degraded or down for > 30 min; Postgres or Auth unreachable from all functions.
- **Diagnosis:** Supabase status page and support; Vercel functions healthy? Static lessons still served (they should be).
- **Actions:**
  1. RB-02 with the environment variable (`all`), so students see the bilingual maintenance page; lessons keep rendering from the CDN.
  2. Wait if Supabase gives an ETA within the RTO (2–4 h).
  3. Otherwise, with PO approval (C-09): create a project in `eu-central-1`, restore the latest off-site dump (RB-01 step 3), run RB-05, re-point Vercel, and record the residency exception.
  4. When `eu-north-1` returns, plan the move back as a scheduled RB-01.
- **Rollback:** re-point to the original project.
- **Escalation:** owner → Supabase support → PO (region decision) → DPO (residency exception).

---

## PB-01 Exam-deadline readiness

- One week before a known exam cluster: freeze prod deploys for the window (README §14.2); check Bedrock quota headroom and the AI cap; confirm the symbolic-grading queue alert; run a load test on `POST /exams/v1/exams/{id}/submit` at 10× the expected peak in dev; confirm the on-call rota and phones.

## PB-02 Incident command

- Assign the incident manager (owner by default) and the communications lead (PO). Set the severity (SEV1/2/3, README §14.3). Open an incident log (GitHub issue, label `incident`) with times. Update every 30 min for SEV1. Decide on maintenance (RB-02) and rollback (RB-03) early. Close with PB-05.

## PB-03 Cost spike

- Find the vendor and line item (Vercel usage, Supabase usage, AWS Cost Explorer for the Bedrock account). Common causes: function loops or retries, a scraper, a stuck queue, AI abuse. Contain with a Firewall rule, a flag, or RB-06. Check that the spend limits (Vercel Spend Management, Supabase spend cap, AWS Budgets) are still set.

## PB-04 Abuse and rate-limit response

- Identify the pattern in Vercel Firewall and Supabase Auth logs (IPs, ASNs, user agents, routes). Add a Firewall custom rule or tighten a rate limit; enable Supabase Auth CAPTCHA for sign-up if needed; ban abusing accounts through the admin suspend route. Record changes in the incident log.

## PB-05 Post-incident review

- Within 5 working days: timeline, impact (students, minutes, data), root cause, what went well, what to change. Blameless. Each action is a GitHub issue labelled `coe` with an owner and date. Update the affected runbook.
