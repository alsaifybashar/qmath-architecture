# Data protection impact assessment (DPIA), free launch: draft for DPO signature

- **Status:** Draft, 2026-12-21. Not valid until the DPO signs §10. The DPIA is a launch gate (ADR-0037, README §11.6, traceability G-1).
- **Controller:** the Qmath operator (the platform owner). **DPO:** to be named in §10.
- **Scope:** the free launch of the student app (`qmath-web`) and the admin app (`qmath-admin`), as built at commit `8704b26`. **The tutor and billing modules are off** (per-module maintenance), so no data goes to Amazon Bedrock, Anthropic or Stripe at launch. Turning either on needs a revision of this DPIA (§9).
- **Sources:** README §2, §5, §10–§11; [`retention.md`](../../operations/retention.md); [`prelaunch-review.md`](../prelaunch-review.md); [`stride.md`](stride.md); ADR-0019, ADR-0037, ADR-0043, ADR-0047, ADR-0048, ADR-0050, ADR-0051, ADR-0063, ADR-0065 (Proposed).
- Lawful bases marked *proposed* are the authors' proposal. The DPO decides them.
- **Three planned signals** (ADR-0065, Proposed; not built, not collected): kind of mistake, confidence and time per exam question. They are described here before any code exists. The flag `exams.answer-signals` keeps them off, and in production it stays off until the DPO has signed §10 with them included ([launch checklist](../../operations/launch-checklist.md) row 3.14).

## 1. Why a DPIA

ADR-0037 makes it mandatory. The processing also meets several Art. 35 and IMY criteria: students may be minors (13–17); the adaptive module builds a learner profile (per-skill mastery, recommendations); device signals are collected with consent; data is processed at scale over time.

## 2. Processing and purposes

| # | Processing | Purpose | Lawful basis (*proposed*) | Module |
|---|---|---|---|---|
| P1 | Account, sign-in, optional TOTP | Provide the service; secure access | Art. 6(1)(b) contract | profile, Supabase Auth |
| P2 | Lessons, exercises, exams, progress, the student's own notes and bookmarks in lessons, and highlights, comments, bookmarks and last read section in the books of the library (ADR-0067). **Planned, off:** the three signals of ADR-0065, kept with the answer (below) | Provide the service | Art. 6(1)(b); for the three signals proposed only, the DPO decides (§8 question 11) | content, exams |
| P3 | Learner model, recommendations, dashboard; insights: patterns and counts from the student's own exercise answers (right or wrong, time, hints, dates, and the topic and level of the exercise), shown only to the student, computed on request and not stored (ADR-0063). **Planned, off:** the three signals used for counts shown to the student, and the first two for next steps (below) | Personalised practice (profiling, no legal effect) | Art. 6(1)(b); DPO to confirm (README §16 Q14); for the three signals see §8 question 11 | adaptive |
| P4 | Planner, habits, iCal feed | Study planning the student sets up | Art. 6(1)(b) | planner |
| P5 | Points, achievements, weekly islands, focus sessions (start, end and chosen topic), daily goal; the old city until its tables are dropped | Motivation | Art. 6(1)(b) | gamification |
| P5b | **Off until the DPO has signed:** the study map (ADR-0070): which course a student is studying now; with the student's choice, the university whose network they are on, found from the IP address, which is not stored | Show how many others are studying the course | *Proposed:* Art. 6(1)(f) for the count; Art. 6(1)(a) consent for the university | gamification |
| P6 | In-app inbox and email | Service messages; reminders the student turns on | Art. 6(1)(b); marketing email only with consent (Art. 6(1)(a)) | notifications, Resend |
| P7 | Product analytics, device signals | Improve the product | Art. 6(1)(a) consent, per category (README §11.3) | analytics |
| P8 | Admin support actions and the admin audit log | Support, GDPR requests on a student's behalf, accountability | Art. 6(1)(c) and (f) | admin |
| P9 | GDPR export and erasure, erasure ledger | Data subject rights; prove erasure after a restore | Art. 6(1)(c) | profile and every module |
| P10 | Logs, error reports, backups | Security, operations, recovery | Art. 6(1)(f) | Vercel, Supabase, Sentry, AWS |
| P11 | Date of birth, university, programme and year of study, asked at sign-up | Understand who uses Formla and adapt the content to them (the owner, 2027-01-02). Nothing reads them yet. To confirm with the DPO: whether the year of birth is enough, and minors | Art. 6(1)(f) | profile |
| Off at launch | AI tutor and AI grading (Bedrock); paid plans (Stripe) | — | — | tutor, billing |

AI grading needs the tutor module, so it is off too: exam questions that need AI grading stay pending until it is on. AI grades are final with no human review (ADR-0047); that Art. 22 position (README §16 Q6, Q13) is for the revision that turns the tutor on.

**The three planned signals (ADR-0065, Proposed).** Nothing in this table is collected while the flag is off: the pages do not ask or measure, and exams stores nothing even when a request holds a signal.

| Signal | What | How it is given | What the student can take back |
|---|---|---|---|
| Kind of mistake (`mistake_kind`) | After a wrong answer to an exercise: a slip, did not know the method, or misread the question | Optional, one tap | Can be changed and taken back |
| Confidence (`confidence`) | Sure or unsure, sent with the answer to an exercise | Optional; nothing is chosen beforehand, and it never blocks the answer | Can be left out. The plan has no way to change it after the answer is sent |
| Time per exam question (`seen_sec`) | The seconds a question was on the screen while the exam page was visible, sent with autosave | **Measured without a tap; not optional in the plan.** Whether a line in the privacy text is enough or a setting is needed is open (ADR-0065, question 2, for the owner) | Nothing in the plan |

- **Why:** an answer says whether it was right, not why it was wrong. The student sees three plain counts on `/island`: the topic where they were most often sure but wrong, their most common kind of mistake, and the exam questions that took most time. Kind of mistake and confidence can also change the next step: the lesson first, a similar exercise, or an earlier review. The time is used only for its count.
- **Who sees them:** only the student, on their own page and in their own export. No admin page shows them.
- **Where they never go:** events, logs, error reports and analytics. The stored idempotency records hold no signal. Adaptive reads them from exams and stores no copy. None of them is free text.
- **What can be inferred:** a stored recommendation and the event `recommendation.updated` carry the reason code `LESSON_FIRST`. It exists today, and with the signals on it can also come from "did not know the method". The event does not say which.
- **What does not depend on them:** grades, mastery, points and exam results.

## 3. Data categories and data subjects

**Data subjects:** students (including minors 13–17), admins.

| Category | Examples | Where | Special or sensitive |
|---|---|---|---|
| Identity and contact | Email, first and last name, display name, date of birth, university, programme and year of study, password hash, auth user ID, `qmathUserId`, TOTP factor | Supabase Auth; `profile.identity_map`, `profile.users`. The details of a new account wait in the Auth user's metadata until its first sign-in, when they move to the profile; the access token from that sign-in holds them for at most an hour more. An account that is never confirmed is deleted after 30 days | No |
| Preferences and consent | Locale, timezone, theme; consent ledger | `profile` | No |
| Learning data | Lesson progress, notes (free text) and bookmarks in lessons, marks in books (the marked text, a colour and a free-text comment), bookmarks and the last read section, exercise and exam attempts and answers (an exercise attempt also holds the seconds the page was visible and the hints opened; **planned, off:** kind of mistake, confidence and the seconds each exam question was visible, ADR-0065), the questions of each exam and exercise as shown, scores | `content`, `exams`, Storage `exam-artifacts` | No; exam results of minors |
| Learner profile | Per-skill mastery, dates of practice per topic and whether an exercise or the topic's part of an exam gave less than half of its points that date, exercises attempted with the time of the last wrong (less than half of the points) and the last right answer to each, recommendations, study habits | `adaptive`, `planner` | Profiling |
| Gamification | Points with day and topics, achievements, weekly islands, focus sessions (when a student studied, minutes and chosen topic), daily goal; the old city until its tables are dropped | `gamification` | No |
| Study map (off) | Course and time of the last report, one row per student, overwritten; with consent, the university; the choice with its times and policy version | `gamification.presence`, `gamification.campus_sharing` | University: approximate place, consent only |
| Notifications | Inbox items, preferences, hashed suppressed addresses | `notifications`; Resend | No |
| Analytics | Raw events and device signals (network type, battery, orientation, resolution, timezone, theme), pseudonymous curated rows | `analytics` (pseudonym `pseudo_id`, README §11.3) | Device data, consent only |
| Admin data | Admin roles; audit rows with truncated IP, action, target | `admin`; S3 Object Lock copy | No |
| Technical data | IP addresses and user agents in platform logs; error reports | Vercel, Supabase, Sentry | No |

No special-category data (Art. 9) is asked for. Free-text answers, lesson notes and comments in books could contain any text a student types. A note, and a mark with its comment, is only for its student: Row-Level Security limits it to them, no page or tool shows it to other students or admins, and it never enters events, logs, error reports or analytics (README §5.2). What a student marks can say what they find hard, so the marked text is treated like the comment. The form asks for no personal data. Text that is not saved stays in the browser tab, and the browser can bring it back when it opens a closed tab or its last session again; signing out or another student's lesson page in that tab removes it (README §11.5).

Events between modules carry IDs only (README §2). PostHog has no code yet, so no data goes there at launch (prelaunch EU-08).

## 4. Retention

From README §11.5, enforced as described in [`retention.md`](../../operations/retention.md). The DPO has not yet approved the schedule (README §16 Q8).

| Data | Period | Enforcement |
|---|---|---|
| Account and profile | Account lifetime; inactive 24 months → warning → erasure | Erasure flow. The date of last activity is recorded at sign-in and token refresh, at most once a day. The daily `profile-inactivity` job warns, and starts the erasure 30 days later if the account stays inactive; it skips suspended accounts (open question). Activity counts from `last_active_at` or the Auth last sign-in (D-07, PRF-03b) |
| Learning data (with lesson notes, bookmarks, and marks and reading positions in books), learner profile, planner, islands, focus sessions, daily goal; the old city until its tables are dropped | Account lifetime (completed planner items 12 months) | Erasure handlers; module retention jobs |
| **Planned, off:** kind of mistake, confidence and time per exam question (ADR-0065) | *Proposed:* account lifetime, like the answer they belong to. The DPO decides whether it should be shorter (§8 question 12) | Columns on the answer's own row, erased with it |
| Reminder pause / cancellation of an erasure request (IDs and times only) | Until the erasure or its cancellation / 35 days | Erasure and cancellation handlers; `planner-retention` |
| Raw analytics and device signals | 30 days | `analytics-retention` |
| Curated pseudonymous analytics | 24 months | `analytics-retention` |
| Anonymous aggregates (k ≥ 10) | Indefinite | Not purged |
| Study map: presence / the choice | at most 2 hours / account lifetime | `gamification-presence-purge` / erasure |
| In-app notifications | 90 days | `notifications-retention` |
| Outbox / processed events / tombstones | 30 / 7 / 35 days | `event-tables-purge` |
| Application logs (Vercel), error reports (Sentry), PostHog | At most 30 days (D-09) | Platform settings; to confirm in the dashboards (retention.md) |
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
| Anthropic (via Bedrock), Stripe, PostHog | — | — | — | Not used at launch |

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
| R-13 | Planned signals: a profile of a minor's mistakes and doubts is misused or feels like a judgement | Three fixed kinds and sure/unsure, no free text; only the student sees them; no admin page, event, log or analytics row has them; kept in one place and erased with the answer; plain counts, never a cause or a reproach; off until the DPO signs | Low | Medium |
| R-14 | Planned signals: a student, often a minor, feels pressure from being timed in an exam | The privacy page says that the time is measured without a tap; the time changes no grade or exam result; at most 3 questions are shown, after the exam is finished. Open: a setting to turn it off (ADR-0065, question 2) | Medium until question 2 is answered | Low |
| R-15 | Planned signals: a wrong conclusion from few answers | Minimum numbers before a count is shown: 10 first tries with a confidence, 3 of them sure and wrong in the topic; 10 wrong answers with a kind; at least half of the exam's questions measured. A next step has no such minimum: it can change after one or two taps. It only suggests, and the student can choose another exercise | Low | Low |
| R-16 | Study map: a student finds out that another student is studying, or where | Numbers below 10 hidden, the others rounded down to 5; no ID, name or time in the response; the walks of the dots are invented and the large map says so (ADR-0072); the university only with consent and never the building. Left: someone who adds several fake accounts to a small group can lift it over the limit and watch a rounded number change | Low | Medium |
| R-17 | Study map: an IP address becomes a record of where a student was | Looked up in memory only, never stored or logged; the row is overwritten and deleted within two hours, so there is no history; turning the switch off removes the university at once | Low | Medium |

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
9. Supabase platform log retention (API, Postgres, Auth, Storage): accept the plan default or require at most 30 days (retention.md).
10. Confirm the breach roles in README §11.7 and RB-09 while there is one maintainer (ADR-0048).
11. ADR-0065: the legal basis of the three signals. Contract, as proposed for P2 and P3, or consent? Does it differ for students under 18?
12. ADR-0065: may the signals be kept as long as the account, like the answers, or for a shorter time?
13. ADR-0065: must students who already have an account be told before the flag is turned on? The privacy page says that the signals are not switched on yet, so its text must change when the flag is turned on, and the page promises to tell students in the app before a change applies.
14. ADR-0070: is a legitimate interest right for the count of students on a course, and must a student be able to object to being in the total? Consent for the university: is it enough that gamification stores it and not the consent ledger, and does it need a guardian for students under 13?

`GAMIFICATION_STUDY_MAP` stays unset in production until question 14 is answered.

The flag `exams.answer-signals` stays off in production until questions 11 to 13 are answered. Two questions of ADR-0065 are for the owner: who the DPO is (§10), and whether the student gets a setting for the time per exam question. Until the owner answers the second question, the time per exam question is neither stored nor counted.

## 9. Residual risk and review

With the conditions in §7 met, the residual risk to data subjects is judged **acceptable** by the authors. This does not cover the three planned signals (R-13 to R-15). Prior consultation with IMY (Art. 36) is not proposed. The DPO confirms or rejects this in §10.

Review this DPIA before the tutor, billing or `exams.answer-signals` is turned on, at 1,000 registered students, after any SEV1 that involves personal data, and at least yearly.

## 10. Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| DPO | | Approve / approve with conditions / reject | |
| PO | | | |
| Platform owner | | | |
