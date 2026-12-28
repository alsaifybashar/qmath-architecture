# Data protection impact assessment (DPIA), free launch: draft for DPO signature

- **Status:** Draft, 2026-12-21. Not valid until the DPO signs §10. The DPIA is a launch gate (ADR-0037, README §11.6, traceability G-1).
- **Controller:** the Qmath operator (the platform owner). **DPO:** to be named in §10.
- **Scope:** the free launch of the student app (`qmath-web`) and the admin app (`qmath-admin`), as built at commit `8704b26`. **The tutor and billing modules are off** (per-module maintenance), so no data goes to Amazon Bedrock, Anthropic or Stripe at launch. Turning either on needs a revision of this DPIA (§9).
- **Sources:** README §2, §5, §10–§11; [`retention.md`](../../operations/retention.md); [`prelaunch-review.md`](../prelaunch-review.md); [`stride.md`](stride.md); ADR-0019, ADR-0037, ADR-0043, ADR-0047, ADR-0048, ADR-0050, ADR-0051.
- Lawful bases marked *proposed* are the authors' proposal. The DPO decides them.

## 1. Why a DPIA

ADR-0037 makes it mandatory. The processing also meets several Art. 35 and IMY criteria: students may be minors (13–17); the adaptive module builds a learner profile (per-skill mastery, recommendations); device signals are collected with consent; data is processed at scale over time.

## 2. Processing and purposes

| # | Processing | Purpose | Lawful basis (*proposed*) | Module |
|---|---|---|---|---|
| P1 | Account, sign-in, optional TOTP | Provide the service; secure access | Art. 6(1)(b) contract | profile, Supabase Auth |
| P2 | Lessons, exercises, exams, progress, the student's own notes and bookmarks in lessons | Provide the service | Art. 6(1)(b) | content, exams |
| P3 | Learner model, recommendations, dashboard | Personalised practice (profiling, no legal effect) | Art. 6(1)(b); DPO to confirm (README §16 Q14) | adaptive |
| P4 | Planner, habits, iCal feed | Study planning the student sets up | Art. 6(1)(b) | planner |
| P5 | Points, achievements, weekly islands, focus sessions (start, end and chosen topic), daily goal; the old city until its tables are dropped | Motivation | Art. 6(1)(b) | gamification |
| P6 | In-app inbox and email | Service messages; reminders the student turns on | Art. 6(1)(b); marketing email only with consent (Art. 6(1)(a)) | notifications, Resend |
| P7 | Product analytics, device signals | Improve the product | Art. 6(1)(a) consent, per category (README §11.3) | analytics |
| P8 | Admin support actions and the admin audit log | Support, GDPR requests on a student's behalf, accountability | Art. 6(1)(c) and (f) | admin |
| P9 | GDPR export and erasure, erasure ledger | Data subject rights; prove erasure after a restore | Art. 6(1)(c) | profile and every module |
| P10 | Logs, error reports, backups | Security, operations, recovery | Art. 6(1)(f) | Vercel, Supabase, Sentry, AWS |
| Off at launch | AI tutor and AI grading (Bedrock); paid plans (Stripe) | — | — | tutor, billing |

AI grading needs the tutor module, so it is off too: exam questions that need AI grading stay pending until it is on. AI grades are final with no human review (ADR-0047); that Art. 22 position (README §16 Q6, Q13) is for the revision that turns the tutor on.

## 3. Data categories and data subjects

**Data subjects:** students (including minors 13–17), admins.

| Category | Examples | Where | Special or sensitive |
|---|---|---|---|
| Identity and contact | Email, password hash, auth user ID, `qmathUserId`, TOTP factor | Supabase Auth; `profile.identity_map`, `profile.users` | No |
| Preferences and consent | Locale, timezone, theme; consent ledger | `profile` | No |
| Learning data | Lesson progress, notes (free text) and bookmarks in lessons, exercise and exam attempts and answers, the questions of each exam and exercise as shown, scores | `content`, `exams`, Storage `exam-artifacts` | No; exam results of minors |
| Learner profile | Per-skill mastery, dates of practice per topic and whether an exercise or the topic's part of an exam gave less than half of its points that date, exercises attempted with the time of the last wrong (less than half of the points) and the last right answer to each, recommendations, study habits | `adaptive`, `planner` | Profiling |
| Gamification | Points with day and topics, achievements, weekly islands, focus sessions (when a student studied, minutes and chosen topic), daily goal; the old city until its tables are dropped | `gamification` | No |
| Notifications | Inbox items, preferences, hashed suppressed addresses | `notifications`; Resend | No |
| Analytics | Raw events and device signals (network type, battery, orientation, resolution, timezone, theme), pseudonymous curated rows | `analytics` (pseudonym `pseudo_id`, README §11.3) | Device data, consent only |
| Usage analytics and recordings (proposed, ADR-0060) | Page and feature events under the pseudonym; with a separate consent, recordings of what a student does on a page (typed text masked; account, sign-in, notes and running exams never recorded); heatmaps with positions only | PostHog EU Cloud, Frankfurt (processor) | Behavioural data of minors 13–17; consent only |
| Admin data | Admin roles; audit rows with truncated IP, action, target | `admin`; S3 Object Lock copy | No |
| Technical data | IP addresses and user agents in platform logs; error reports | Vercel, Supabase, Sentry | No |

No special-category data (Art. 9) is asked for. Free-text answers and lesson notes could contain any text a student types. A note is only for its student: Row-Level Security limits it to them, no page or tool shows it to other students or admins, and it never enters events, logs, error reports or analytics (README §5.2). The form asks for no personal data. Text that is not saved stays in the browser tab, and the browser can bring it back when it opens a closed tab or its last session again; signing out or another student's lesson page in that tab removes it (README §11.5).

Events between modules carry IDs only (README §2). PostHog has no code yet, so no data goes there until USG-02..USG-04 are built and ADR-0060 is approved (prelaunch EU-08). Then it receives events and, only with the separate recording consent, recordings, all under the pseudonym, never an email, a name or typed text.

## 4. Retention

From README §11.5, enforced as described in [`retention.md`](../../operations/retention.md). The DPO has not yet approved the schedule (README §16 Q8).

| Data | Period | Enforcement |
|---|---|---|
| Account and profile | Account lifetime; inactive 24 months → warning → erasure | Erasure flow. The date of last activity is recorded at sign-in and token refresh, at most once a day. The daily `profile-inactivity` job warns, and starts the erasure 30 days later if the account stays inactive; it skips suspended accounts (open question). Activity counts from `last_active_at` or the Auth last sign-in (D-07, PRF-03b) |
| Learning data (with lesson notes and bookmarks), learner profile, planner, islands, focus sessions, daily goal; the old city until its tables are dropped | Account lifetime (completed planner items 12 months) | Erasure handlers; module retention jobs |
| Reminder pause / cancellation of an erasure request (IDs and times only) | Until the erasure or its cancellation / 35 days | Erasure and cancellation handlers; `planner-retention` |
| Raw analytics and device signals | 30 days | `analytics-retention` |
| Curated pseudonymous analytics | 24 months | `analytics-retention` |
| Anonymous aggregates (k ≥ 10) | Indefinite | Not purged |
| In-app notifications | 90 days | `notifications-retention` |
| Outbox / processed events / tombstones | 30 / 7 / 35 days | `event-tables-purge` |
| Application logs (Vercel), error reports (Sentry) | At most 30 days (D-09) | Platform settings; to confirm in the dashboards (retention.md) |
| PostHog events and recordings (ADR-0060) | 30 days each; expired events go at PostHog's monthly clean-up | Custom events window and recording retention in PostHog; deletion per student by its API on `user.deleted` |
| PostHog heatmaps (no student ID) | 90 days; PostHog cannot delete them per person | Fixed by PostHog |
| Supabase platform logs (API, Postgres, Auth, Storage) | Plan default; proposed at most 30 days | To confirm. Erasure purges the user's Supabase Auth audit rows (D-06) |
| Admin audit | 2 years | `admin.audit_log` and the Object Lock copy |
| Erasure ledger (opaque ID only) | ≈ 100 days | S3 Object Lock 100 days |
| Backups: Supabase daily / off-site dumps / PITR | 7 / 35 / 7 days (PITR from about 10k students) | Supabase plan; S3 lifecycle |
| GDPR exports | 7 days | `gdpr-exports` job (D-05) |
| Tutor Q&A text; billing invoice references | 180 days; 7 years minimised | Off at launch |
| Notifications: erasure requests and their cancellations (IDs and times only) | 35 days | Erasure handler; `notifications-retention` |
| Billing: cancellation of an erasure request (IDs and times only) | 35 days | Erasure handler; `billing-retention`. Off at launch |

## 5. Recipients and subprocessors

| Recipient | Role | Data | Location | Status at launch |
|---|---|---|---|---|
| Vercel | Processor | Requests, logs; static non-personal assets on the global CDN | Functions `fra1` (ADR-0050); CDN global for non-personal files only | In use |
| Supabase | Processor | Database, Auth, Storage, platform logs | `eu-central-1` | In use for `qmath-dev`. Required at launch: `qmath-prod` on the Pro plan |
| AWS | Processor | Off-site backup dumps, admin audit copy, erasure ledger | `eu-north-1` (a second EU region, README §16 Q12) | Required at launch for the off-site backups, the audit copy and the erasure ledger; not set up yet. Bedrock not used |
| Resend | Processor | Email address, message content (service messages) | EU region of the sending domain | Required at launch for Auth and notification email (D-10); not set up yet |
| Sentry | Processor | Error reports without PII by design | EU (`*.ingest.de.sentry.io` only) | Required at launch; not set up yet |
| GitHub | Processor | Code and CI; no student data (CI uses synthetic data) | — | In use |
| Google, Microsoft, Apple | Independent controllers | Social sign-in | — | Only if configured at launch (PLT-05) |
| PostHog | Processor | Pseudonymous usage events, consented recordings, heatmaps | EU Cloud, Frankfurt | Proposed (ADR-0060): DPA signed before any data goes there; no code yet |
| Anthropic (via Bedrock), Stripe | — | — | — | Not used at launch |

US support access by any processor needs SCCs (README §11.6). Checking each DPA is the DPO's (README §16 Q10).

## 6. Risks to data subjects

Likelihood and severity are after the listed measures. STRIDE IDs refer to [`stride.md`](stride.md).

| # | Risk | Measures | Likelihood | Severity |
|---|---|---|---|---|
| R-01 | Unauthorised access to another student's data (IDOR, broken access control) | `qm:uid` only from the fail-closed token hook; RLS on every table; per-module roles; Storage private by default (ID-01..04, ST-01) | Low | High |
| R-02 | Account takeover (phishing, password guessing) | Password length 12, email confirmation, optional TOTP; Vercel Firewall rate limits (ID-08, N-02) | Medium until the Firewall rules exist | Medium |
| R-03 | Admin account misuse or takeover | TOTP and `aal2`, step-up, IP allowlist, append-only audit log with off-site Object Lock copy (AD-01..08) | Low | High |
| R-04 | A leaked module database URL exposes that module's student data | Secrets only in Vercel; never in Preview for prod; rotation through RB-04 (DB-01, D-18) | Low | High |
| R-05 | A leaked Storage S3 key exposes exports and exam artifacts | Server-side only; rotation through RB-04 (ST-02, SE-08) | Low | High |
| R-06 | Profiling of minors leads to unfair or opaque treatment | Recommendations only suggest practice; no grade or access decision depends on them; transparency notice | Low | Medium |
| R-07 | Data kept longer than needed | Retention jobs tested in CI; erasure across all modules with a ledger; exports expire after 7 days | Low (inactivity job built; suspended accounts left alone) | Medium |
| R-08 | Erasure not completed, or undone by a restore | Choreographed erasure with a tracker and 72 h alert; ledger in S3 replayed after every restore (RB-05) | Low once the AWS audit bucket exists | Medium |
| R-09 | Personal data in logs, events or error reports | Events carry IDs only; logs redacted; Sentry without default PII (ED-02) | Low | Medium |
| R-10 | Data leaves the EU | Functions and database in the EU; only static, non-personal files on the global CDN; no Bedrock at launch | Low | Medium |
| R-11 | Loss of data (outage, corruption) | Supabase daily backups (Pro), nightly off-site dump, restore runbook RB-01 with a drill | Low once one off-site dump is green | Medium |
| R-12 | Breach not detected or reported late | Sentry alerts, audit log, RB-09 breach runbook with the 72 h IMY decision | Medium (one maintainer, no pen test) | High |

## 7. Accepted decisions and their conditions

The user (as PO) decided the launch scope, D-03, D-04 and D-18 (accept, with the conditions below) and D-13 (no external penetration test) on 2026-12-21; the other rows were decided earlier. Each condition must hold at launch (see [`launch-checklist.md`](../../operations/launch-checklist.md)).

| Decision | What is accepted | Condition | Revisit |
|---|---|---|---|
| Launch scope | Free launch; the tutor and billing modules are off | Both modules in maintenance on prod | Before either turns on: revise this DPIA |
| D-03 | Admins sign in to the student Supabase Auth instance (gap G2) | The Vercel Firewall IP allowlist on `qmath-admin` exists and is recorded in platform-setup | 10k students |
| D-04 | No managed WAF rule set (gap G3) | Vercel Firewall rate-limit rules exist and are recorded | 10k students |
| D-13 | No external penetration test before launch (ADR-0051) | Compensating controls: the STRIDE pass, the security review, the Firewall rules | Before billing or the tutor launches, or at 1,000 registered students, whichever is first |
| D-18 | Each module database URL is full-power for its module: whoever holds it can act as any student of that module (prelaunch C-05) | The URLs are secrets in Vercel only, scoped to Production for prod, and rotated through RB-04 | If an assessment finds a server-side injection path: fund narrower login roles |
| D-07 | Inactivity erasure was not built at launch | Built (PRF-03b): `profile-inactivity`. The first inactivity erasure falls 24 months after the activity date was first recorded. Open: what to do with suspended accounts | Done |
| D-09 | Sentry and PostHog retention | 30 days each. Accepted by the user on 2026-12-20; **the DPO still has to confirm it** (§8) | — |
| D-19 | PostHog EU for consented usage analytics and recordings (ADR-0060) | Recordings have their own consent, off by default; typed text masked; account, sign-in, notes and running exams never recorded; deletion per student by API; billing limit set. Awaits the owner's approval and the DPO | Before any code sends data to PostHog |
| D-12 | CSP is report-only at first | Enforced in prod after one week of clean reports on dev | Launch + 1 week |
| D-14 | The tutor is untested against Bedrock | The tutor stays off | Before the tutor launches |
| D-15 | No vendor SLA below Supabase Team and Vercel Enterprise | Availability 99.5 % is best effort | — |

## 8. Open questions for the DPO

1. **D-11:** is Anthropic a subprocessor when reached through Bedrock? Not blocking for this launch (the tutor is off), but blocking for the tutor.
2. README §16 Q8: approve the retention schedule (§4), including the erasure ledger of about 100 days.
3. README §16 Q9: the 7-day erasure grace, and that backups expire within 35 days.
4. README §16 Q10: DPAs and SCCs for Vercel, Supabase, AWS, Resend and Sentry.
5. README §16 Q11–Q12: the global CDN for static, non-personal files; the off-site backup copy in a second EU region.
6. README §16 Q14: lawful basis for the learner profile (P3) and for analytics (P7).
7. Minors: Sweden sets the age of consent for information society services at 13. Confirm the minimum age, the consent wording for 13–17, and whether sign-up needs an age statement.
8. D-09: confirm 30 days of retention for Sentry and PostHog, as the user accepted on 2026-12-20.
   - PostHog's own documents give the Free plan 1 year for events (a shorter window can be set) and 30 days for recordings, and keep heatmaps 90 days without deletion per person (ADR-0060 points 2 and 3). Confirm.
11. ADR-0060 point 5: PostHog's terms say nothing about customers' end users aged 13–17; the customer must hold the consents. Confirm that a separate recording consent from a 13–17 year old is enough, or that recordings are off for under-16s. Sign the PostHog DPA.
9. Supabase platform log retention (API, Postgres, Auth, Storage): accept the plan default or require at most 30 days (retention.md).
10. Confirm the breach roles in README §11.7 and RB-09 while there is one maintainer (ADR-0048).

## 9. Residual risk and review

With the conditions in §7 met, the residual risk to data subjects is judged **acceptable** by the authors. Prior consultation with IMY (Art. 36) is not proposed. The DPO confirms or rejects this in §10.

Review this DPIA before the tutor or billing is turned on, at 1,000 registered students, after any SEV1 that involves personal data, and at least yearly.

## 10. Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| DPO | | Approve / approve with conditions / reject | |
| PO | | | |
| Platform owner | | | |
