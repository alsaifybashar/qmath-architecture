# Qmath — Hosting alternatives to the AWS design

> **Status:** analysis for the decision in [ADR-0043](adr/ADR-0043-managed-platform-vercel-supabase.md) (Accepted), 2026-12-06.
> **Question:** is there a simpler and cheaper platform than the AWS design (README v1.1, now at tag [`aws-design-v1.1`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/README.md)) on which one developer, working with agents, can build Qmath and grow it to about 10k students?
> **Product-owner constraints given on 2026-12-06:** managed platforms only; strict EU residency for data **and** AI inference; collapse the 11 services into a modular monolith; the team may grow later.
> **Prices** are USD, exclude VAT, and were read on 2026-12-06 from the sources in §10. Lines marked **n/v** are order-of-magnitude estimates that have not been checked against a price list. Quantities reuse the assumptions in [`cost-estimate.md`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/cost-estimate.md) §1, so the figures compare like for like.

## 1. Summary

**Recommendation: option A.** It consists of:
- **Next.js on Vercel**, with functions pinned to Stockholm (`arn1`);
- **Supabase in Stockholm** (`eu-north-1`), providing Postgres, auth, storage, queues, cron and backups;
- **Claude through AWS Bedrock `eu.` inference profiles**, in a single AWS account used for nothing else.

The 11 modules become folders and Postgres schemas in one application.

| | Current AWS design | **Option A** | Option A-lean |
|---|---|---|---|
| Managed services to learn and operate | ≈ 35 AWS services, 5 accounts | 3 platforms (Vercel, Supabase, Bedrock) + email | same |
| Monthly cost at **1k** students (platform + AI) | **≈ 282** (AI capped at ≈ 91, so the tutor degrades in late month) | **≈ 198** (AI at full demand, 96.5) | **≈ 169** |
| …the same in SEK, including domain, Apple and GitHub | ≈ SEK 3,150 | **≈ SEK 2,270** | ≈ SEK 1,965 |
| Monthly cost at **10k** students | ≈ 1,405 | **≈ 1,340** [≈ 1,250–1,450] | ≈ 1,305 |
| Idle month (no users, prod + dev) | ≈ 115 | ≈ 71 | ≈ 61 |
| Headroom against the USD 300 launch budget, 1k (excl. extras) | ≈ 18 | **≈ 102** | ≈ 131 |
| Time to first deploy | Weeks (organization bootstrap, CDK, 22 stacks) | Hours (git push) | same |

- **At 1k students the saving is about USD 85/month**, almost all of it in non-AI cost: 91.5 for option A against 176 for the current design. The extra headroom lets the AI cap sit at its full USD 120, instead of the ≈ 91 the AWS design can afford.
- **At 10k students the two designs cost about the same**, because AI dominates the bill at about USD 845/month on every platform. The case for A is simplicity, not a lower 10k bill.
- **EU residency holds.** Student data stays in Stockholm. Claude has no EU-only option on Anthropic's own API: `inference_geo` supports only `global` and `us`. So Claude runs through Bedrock `eu.` profiles, which are GA and already active in the existing AWS organization (ADR-0042). Vertex AI EU multi-region is the second choice; it has been in public preview since April 2026.

## 2. What the SRS requires from a host

These [`SRS.md`](../../SRS.md) items decide the platform. IDs are from [`traceability.md`](traceability.md).

| Driver | Requirement | Consequence for hosting |
|---|---|---|
| Residency | C-08, C-09, PRV-07: data stored and processed in eu-north-1; AI inference only in the EU | The database and functions run in Stockholm. Claude runs only through an EU endpoint on Bedrock or Vertex |
| Budget | C-06: USD 200–300/month at 1k, including AI | The fixed floor must be low. AI needs a hard real-time cap |
| AI | FR-AI-01..05, FR-EXM-04: contextual tutor, streaming, quotas, cheap-model routing, global cap | Streaming responses from functions. Atomic per-user and global counters |
| Exams | FR-EXM-01..03: timed auto-submit; SymPy equivalence grading | A scheduler or a deadline check. A Python runtime for SymPy |
| Identity | FR-AUTH-01..04, FR-ADM-01..02: email, Google, Microsoft and Apple sign-in; TOTP MFA; a separate admin app with mandatory MFA | Managed auth with social providers and MFA. A separate admin deployment |
| Privacy | PRV-01..05: consent, pseudonymous analytics, retention, export and erasure | Data in one place makes export and erasure simpler |
| Resilience | NFR-02, C-07: tutor outages never block lessons or exams; 99.5 %; daily backups; recovery within one working day | Static lesson delivery from a CDN. Managed daily backups plus an off-site copy |
| Growth | C-01, C-05, NFR-03: 10k and beyond; future teacher and university features | Postgres relations suit future teacher, class and tenant reporting better than DynamoDB |

## 3. Why the current design is heavy for one person

The current design is careful and well reviewed. But it was sized for an operations team, not for one developer:

- **Scale.** It has 5 AWS accounts with SCPs and RCPs, 11 HTTP APIs plus a REST API, about 50 Lambdas, 12 DynamoDB tables, about 18 SQS queues, an EventBridge bus, an outbox relay, 2 CloudFront distributions with WAF, 2 Cognito pools, AppConfig, KMS keys per data class, AWS Backup with an air-gapped vault, GuardDuty, Security Hub, Config, about 60 alarms and 15 runbooks.
- **Cost floor.** About USD 115/month before the first student, and about USD 176 non-AI at 1k students ([`cost-estimate.md`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/cost-estimate.md) §3.4, §3.6, tag `aws-design-v1.1`). At 1k it can afford an AI cap of only ≈ USD 91. That is below expected demand, so the tutor degrades in the last days of an average month.
- **Time to first value.** Nothing is deployed yet. The organization bootstrap (proposed ADR-0042, PR #24, withdrawn) alone needs manual management-account work before a first module can ship.

Most of these controls address risks that a managed platform handles internally: network perimeters, origin bypass, key management and cross-account recovery.

## 4. Options compared

| | **A. Vercel + Supabase + Bedrock EU** | B. Google Cloud only | C. Azure Sweden Central | D. Hetzner + Coolify | E. Simplified AWS |
|---|---|---|---|---|---|
| Building blocks | Next.js on Vercel (`arn1`), Supabase Postgres, Auth, Storage, `pg_cron`, `pgmq`, Bedrock `eu.` | Cloud Run, Cloud SQL Postgres, Identity Platform, Cloud CDN and LB, Vertex Claude EU | Container Apps, Postgres Flexible, Entra External ID, Front Door | VMs in Finland or Germany, Coolify, self-hosted Postgres and auth | One account: Amplify Hosting, Lambda, Aurora Serverless v2, Cognito |
| Simplicity for one developer with agents | **High**: git-push deploys, preview URL per PR, one SQL database, auth included | Medium: IAM, LB and Cloud SQL setup | Medium–low: Front Door, Entra and many portals | Low: you patch, back up and secure servers | Medium: still IAM, CDK and Cognito |
| EU data residency | Yes. Stockholm for the database and functions; Vercel's edge CDN caches static files globally | Yes: `europe-north2` Stockholm or `europe-north1` Finland | Yes: Sweden Central | Yes: Finland or Germany | Yes: eu-north-1 |
| EU-only Claude | Bedrock `eu.` (GA) | Vertex EU multi-region (**preview**) | **No:** Foundry has no EU data zone for Claude, so an AWS or GCP account is needed anyway | Bedrock `eu.` | Bedrock `eu.` |
| Cost at 1k / 10k / idle (§7) | **198 / 1,340 / 71** | 237 / 1,438 / 103 | 223 / 1,508 / 86 | 202 / 1,221 / 71 | 203 / 1,448 / 26 |
| Growth path | Supabase compute up to 16XL, read replicas; Vercel scales automatically; any module can move out | Strong | Strong | Manual: bigger servers, then a cluster | Strong |
| Lock-in | Low for data (plain Postgres; Next.js runs anywhere). Medium for Supabase Auth | Medium | Medium–high | Lowest | High |
| SRS coverage | Full, with three documented gaps (§6) | Full | AI residency fails without a second cloud | Full, but you build backups, WAF and auth yourself | Full |

**Why not the cheapest options.**
- **D (Hetzner)** is cheapest at 10k, but it turns one developer into a system administrator: OS patching, Postgres upgrades, backups, TLS and DDoS protection. That is the opposite of the goal.
- **E (simplified AWS)** has the lowest idle cost, because Aurora can auto-pause. But it keeps most of the IAM and CDK complexity the PO wants to leave.
- **B (Google Cloud)** is the strongest single-vendor alternative. It is the fallback if Supabase's Stockholm region becomes unusable, or if the Vertex EU endpoint reaches GA and a single bill is preferred.

## 5. Target architecture (option A)

```mermaid
flowchart LR
  S[Student browser] -->|HTTPS| VS[Vercel: student app<br/>Next.js, arn1 Stockholm]
  A[Admin browser] -->|HTTPS + IP allowlist| VA[Vercel: admin app<br/>separate project and domain]
  VS -->|static lessons, widgets| CDN[(Vercel CDN<br/>static bundles)]
  VS -->|SQL + RLS| DB[(Supabase Postgres<br/>eu-north-1)]
  VA -->|service role, MFA aal2| DB
  VS -->|sign-in| AU[Supabase Auth<br/>email, Google, Microsoft, Apple, TOTP]
  VS -->|stream| BR[AWS Bedrock<br/>eu. Claude profiles]
  VS -->|grade| PY[Vercel Python function<br/>SymPy grader, arn1]
  DB -->|pg_cron + pgmq| JOBS[Jobs: exam auto-submit,<br/>reminders, retention, outbox]
  JOBS --> MAIL[Email: Resend or SES EU]
  ST[Stripe] -->|webhook| VS
  DB -->|nightly dump| OFF[(Off-site backup<br/>S3 eu-north-1)]
```

### 5.1 Components

| Concern | Choice | Notes |
|---|---|---|
| Student web app and API | Next.js (TypeScript, strict, ESM) on Vercel Pro. Functions pinned to `arn1` | Server routes keep the `/api/{module}/v1/...` paths from `contracts/api.md`. Tutor streaming uses SSE from a function: 300 s default, 800 s max on Pro |
| Lessons | Published as static JSON/MDX bundles on the CDN, as in ADR-0012 | Lessons still render when the database or AI is down (NFR-02) |
| Database | Supabase Postgres, one schema per module (`profile`, `content`, `exams`, `tutor`, `analytics`, `adaptive`, `planner`, `notifications`, `gamification`, `billing`, `admin`) | A module writes only its own schema. Other modules call its TypeScript interface or consume its outbox events |
| Events | Postgres outbox table per module, written in the same transaction, then fanned out through `pgmq` queues to consumers | Replaces EventBridge, SQS and the DynamoDB-stream relay. Keeps ADR-0010's idea with far less machinery |
| Auth | Supabase Auth: email with verification, Google, Azure (Microsoft) and Apple; TOTP MFA (included on Pro) | `qm:uid` becomes the Postgres `profile.users.id` (ULID), mapped from the auth user ID in one place, as in ADR-0028 |
| Admin plane | Separate Vercel project and domain. Vercel Firewall IP allowlist; admin role in `admin.admins`; RLS policies require MFA level `aal2`; append-only `admin.audit_log` (no UPDATE or DELETE grant), also copied nightly to the off-site bucket | See gap G2 |
| Jobs | `pg_cron` (exam deadline sweep each minute, reminders, retention purge) and Vercel Cron | Replaces EventBridge Scheduler and Step Functions |
| AI | Bedrock `eu.anthropic.*` profiles (Haiku 5.5 by default, Sonnet 5.5 for deep answers), called with AWS credentials from Vercel's OIDC federation; no long-lived keys | Quotas and the global cap are atomic counters in `tutor.ai_spend`, checked before each call (ADR-0015 and ADR-0035 logic kept) |
| SymPy grader | Python function on Vercel, `arn1` | Same deploy pipeline |
| Files | Supabase Storage (CMS media, GDPR exports with signed URLs) | |
| Email | Resend (Pro) for simplicity, or SES in the Bedrock account for the lowest price | Bilingual templates |
| Analytics | Learning events go to the `analytics` schema with random pseudonyms (ADR-0013 rule kept), with roll-ups by `pg_cron`. UX analytics use PostHog EU Cloud, only after consent | |
| Payments | Stripe Checkout and Portal; webhook to `/api/billing/v1/webhooks/stripe` | Unchanged |
| Observability | Vercel and Supabase dashboards, Sentry (EU data region), uptime checks, spend alerts on Vercel, Supabase and AWS Budgets | |
| Delivery | GitHub Actions for lint, typecheck, tests and migrations (Supabase CLI); Vercel Git integration for deploys; one dev and one prod Supabase project | Database migrations are SQL files in the repo. Supabase has no IaC equivalent to CDK; project settings go in a checked-in runbook |

## 6. SRS coverage

Status values: **✔** fully met, **◐** met with a documented compromise, **✖** not met.

| IDs | How option A meets them | Status |
|---|---|---|
| C-01 | `tenant_id` column and RLS ready for universities; Supabase SAML SSO for institutions | ✔ |
| C-02, PRV-06 | Stripe hosted Checkout and Portal; entitlements in the `billing` schema; no card data | ✔ |
| C-03, C-04 | Responsive Next.js; `next-intl`; locale-specific content bundles | ✔ |
| C-05, NFR-05 | Vercel functions scale automatically; Supabase compute scales by size class and read replicas. Modules scale together, not separately | ◐ (see NFR-01) |
| C-06, NFR-04 | ≈ USD 198 at 1k, idle ≈ 71 (§7) | ✔ |
| C-07, NFR-12 | Supabase daily backups (7 days) plus a nightly `pg_dump` to S3 eu-north-1; PITR from 10k; restore runbook. 99.5 % is within both vendors' records, but SLAs only start at the Team or Enterprise tiers | ◐ |
| C-08, C-09, PRV-07 | Database, storage and functions in Stockholm; Claude only through Bedrock `eu.` profiles. Static assets are cached on Vercel's global CDN; these contain no personal data | ✔ |
| FR-AUTH-01..03 | Supabase Auth: verified email, Google, Azure, Apple, TOTP MFA, password reset | ✔ |
| FR-AUTH-04, FR-ADM-04, PRV-05 | One `gdpr` routine per module schema; export to Storage; erasure in one transaction plus Auth user deletion; erasure log kept | ✔ |
| FR-ADM-01 | Separate admin app, domain and Vercel project, with an IP allowlist. **G2:** admins use the same Supabase Auth instance as students, with a different role and mandatory `aal2`. Fully separate pools need a second Supabase project (+ USD 10/month) | ◐ |
| FR-ADM-02, NFR-07 | TOTP MFA required for the admin role; append-only audit table plus a nightly immutable copy. Passkeys are not native in Supabase Auth today | ◐ |
| FR-ADM-03, FR-ADM-05 | Admin pages over the module schemas; cost page reads Vercel, Supabase and AWS cost APIs daily | ✔ |
| FR-ADM-06 | Feature flags and per-module maintenance flags in an `admin.flags` table, cached for 30 s | ✔ |
| FR-ADM-07, FR-LRN-01, FR-LRN-02 | CMS on Postgres with versions per locale; publish builds static bundles; widgets run in the browser | ✔ |
| FR-AI-01..05, FR-EXM-04 | Bedrock streaming; quotas and global cap as atomic counters; router as before; Q&A stored with a 180-day TTL purge | ✔ |
| FR-EXM-01..03, FR-EXM-05 | Server deadline per attempt and a minute-by-minute auto-submit sweep; SymPy in Python functions; results written to the `exams` outbox | ✔ |
| FR-ADP-01..03, FR-GAM-01, FR-PLN-01..04 | Module schemas fed by outbox events; iCal route cached by the CDN; email reminders by `pg_cron` | ✔ |
| FR-ANL-01..03, PRV-01..04 | Fire-and-forget beacon to `/api/analytics`; consent banner; pseudonyms; raw events deleted after roll-up | ✔ |
| NFR-01, NFR-02 | **G1:** one deployable app, not independent modules. Isolation comes from module boundaries, separate queues per consumer, per-module maintenance flags and static lessons. A tutor or Bedrock outage still never blocks lessons or exams | ◐ |
| NFR-03 | REST contracts (`contracts/api.md`) and event payloads (`contracts/events.md`) are kept as module interfaces | ✔ |
| NFR-06, NFR-08 | TLS everywhere; encryption at rest by both vendors; RLS for least privilege; secrets in Vercel env and Supabase Vault; Vercel Firewall with up to 40 custom rules and rate limiting. **G3:** no managed-rule WAF comparable to AWS WAF CRS on Pro; mitigated by input validation and rate limits | ◐ |
| NFR-09 | Sentry, Vercel and Supabase metrics, AI-token counters in Postgres, spend alerts | ✔ |
| NFR-10 | One language, one database, one deploy path | ✔ |
| NFR-11 | SQL migrations and `vercel.json` in git; GitHub Actions CI; separate dev and prod projects. Not CDK | ◐ |

The SRS wording also needs updating once ADR-0043 is accepted: "AWS is the primary infrastructure provider" (§1) and the §6 objective. That is for the PO to do.

## 7. What it costs

### 7.1 Option A line by line (USD per month)

| # | Line | Unit price (source §10) | **1k** | **10k** | **Idle** | Basis |
|---|---|---|---|---|---|---|
| 1 | Vercel Pro | USD 20/month incl. 1 deploying seat and USD 20 usage credit [V1] | 20 | **150** [110–200] | 20 | 1k: ≈ 2.5M invocations (USD 1.5) + ≈ 21 Active-CPU hours (USD 3.4) + memory ≈ 1.3 fit inside the credit. 10k: 25M invocations 15, ≈ 210 CPU-h 33, memory 7–20, CDN requests over 10M 55 (25M × 2.20/M), transfer over 1 TB 0–75 [V2] |
| 2 | Supabase Pro organization fee | USD 25/month, per organization [S1] | 25 | 25 | 25 | |
| 3 | Supabase prod compute, less USD 10 credit | Small USD 15 (2 GB); Large USD 110 (2 dedicated vCPU, 8 GB) [S1] | 5 | 100 | 5 | 10k range: Medium (USD 60) may be enough, which saves 50 |
| 4 | Supabase PITR | USD 100/month per 7 days of retention [S2] | 0 | 100 | 0 | Off at 1k, where the SRS needs only daily backups (7 days included). On at 10k |
| 5 | Supabase disk and egress overage | Disk 8 GB incl., then 0.125/GB; egress 250 GB incl., then 0.09/GB [S1] | 0 | 7 | 0 | 25 GB data at 10k (cost-estimate §1) |
| 6 | Supabase dev project | Micro USD 10 [S1] | 10 | 10 | 10 | |
| 7 | Supabase custom auth domain | USD 10/domain/month [S1] | 10 | 10 | 10 | Optional: sign-in pages on `auth.qmath.<tld>` |
| 8 | AWS account for Bedrock only (+ off-site dumps on S3) | CloudTrail management events free; S3 0.023/GB | 1.5 | 5 | 1 | AI itself is in row 12 |
| 9 | Email (Resend Pro) | USD 20 for 50k emails; USD 35 for 100k [R1] | 20 | 35 | 0 | With SES instead: ≈ 1 / 10 (0.10 per 1k) |
| 10 | Sentry | Developer plan free; Team USD 29 (monthly billing) [E1] | 0 | 29 | 0 | |
| 11 | PostHog EU | 1M events/month free [P1] | 0 | 25 | 0 | UX events only; a billing limit keeps it ≤ 50 |
| | **Platform subtotal (non-AI)** | | **91.5** | **496** | **71** | |
| 12 | AI: tutor + grading + Guardrails + evaluation (prod) | Bedrock EU prices as in cost-estimate rows 33–35, 39 | 96.5 | 832.4 | 0 | Same models and volumes as the AWS design |
| 13 | AI: dev and CI | Budgets cap USD 15 | 10 | 12 | 0 | |
| | **AI subtotal** | | **106.5** | **844.4** | **0** | |
| | **Total, platform + AI** | | **198** | **1,340** | **71** | |
| | Fixed part (rows 2, 6, 7 and the Vercel fee) | | 70 | 70 | 70 | |
| | Usage-based part | | 128 | 1,270 | 1 | |

**Common extras**, the same in every option and also excluded from the AWS estimate:

| Item | Price | Per month |
|---|---|---|
| Domain `qmath.io` | USD 71/year | 5.92 |
| Apple Developer Program (needed for Sign in with Apple) | USD 99/year | 8.25 |
| GitHub Team, 1 seat | USD 4/month | 4.00 |
| **Extras total** | | **18.17** |

**Option A with extras:** ≈ USD 216/month (≈ SEK 2,270) at 1k, ≈ USD 1,359 (≈ SEK 14,265) at 10k, and ≈ USD 89 (≈ SEK 936) idle.

**Option A-lean** saves another ≈ USD 29 at 1k. It uses SES instead of Resend and drops the custom auth domain: **≈ USD 169** at 1k, ≈ 1,305 at 10k, ≈ 61 idle.

**One-time costs:** none required. Vercel and Supabase have no setup fees, and Bedrock `eu.` model access is already active in the existing AWS account (organization inventory, 2026-12-06).

### 7.2 AI cap with option A

The ADR-0030 formula still applies:

> `cap = min(40 + 0.55 × paid, 120, 300 − dev AI − 1.1 × non-AI)`

At 1k, with 150 paid students and non-AI ≈ 91.5 + 18.2 ≈ 110:

> `min(122.5, 120, 300 − 10 − 121) = min(122.5, 120, 169) = 120`

The cap is the full **USD 120**, against ≈ 91 in the current design. Expected demand (≈ 96.5) fits under it, so the tutor does not degrade in an average month. In an exam month (2× AI demand, ≈ 193) the per-pool ladder from ADR-0035 still engages, and the bill at the cap is ≈ 91.5 + 120 + 10 ≈ **USD 222**.

### 7.3 Options B–E line by line (USD per month, n/v)

These lines are list-price estimates that have not been verified against each vendor's calculator. AI (rows 12–13 above) and the common extras are the same as in option A, and are added in §7.4.

| Option | Line | 1k | 10k | Idle |
|---|---|---|---|---|
| **B. Google Cloud** | Cloud Run (scale to zero) | 5 | 90 | 0 |
| | Cloud SQL Postgres 1 vCPU / 3.75 GB (HA at 10k) + storage + backups | 55 | 260 | 55 |
| | External HTTPS load balancer + Cloud CDN + Cloud Armor | 30 | 110 | 30 |
| | Identity Platform (free below 50k MAU) | 0 | 0 | 0 |
| | Dev environment | 15 | 15 | 15 |
| | Logging, Secret Manager, Storage | 5 | 30 | 3 |
| | Email (Resend) | 20 | 35 | 0 |
| | Sentry + PostHog | 0 | 54 | 0 |
| | **Platform subtotal** | **130** | **594** | **103** |
| **C. Azure Sweden Central** | Container Apps consumption | 5 | 90 | 0 |
| | Postgres Flexible (B1ms at 1k, D2ds HA at 10k) + storage | 25 | 300 | 25 |
| | Front Door Standard + WAF policy | 40 | 120 | 40 |
| | Entra External ID (free below 50k MAU) | 0 | 0 | 0 |
| | Dev environment | 15 | 15 | 15 |
| | Monitor and Log Analytics, Key Vault, Blob | 10 | 45 | 5 |
| | Email (Resend) | 20 | 35 | 0 |
| | Sentry + PostHog | 0 | 54 | 0 |
| | Second cloud account for EU Claude (Bedrock) | 1.5 | 5 | 1 |
| | **Platform subtotal** | **116.5** | **664** | **86** |
| **D. Hetzner + Coolify** | Prod server (CCX13 €43.49 at 1k [H1], CCX33 at 10k) + 20 % backups | 57 | 215 | 57 |
| | Dev server | 8 | 8 | 8 |
| | Storage box for off-site backups + Bunny CDN | 9 | 40 | 5 |
| | Monitoring | 0 | 20 | 0 |
| | Email (Resend) | 20 | 35 | 0 |
| | Sentry + PostHog | 0 | 54 | 0 |
| | AWS account for Bedrock only | 1.5 | 5 | 1 |
| | **Platform subtotal** | **95.5** | **377** | **71** |
| **E. Simplified AWS** | Amplify Hosting + CloudFront | 5 | 120 | 2 |
| | Lambda + API Gateway HTTP | 5 | 85 | 0 |
| | Aurora Serverless v2 Postgres (0.5 ACU min at 1k, 2 ACU at 10k; auto-pause when idle) + storage + backups | 55 | 260 | 0 |
| | Cognito Essentials + WAF | 10 | 25 | 9 |
| | Dev environment (Aurora auto-pause) | 8 | 10 | 5 |
| | CloudWatch, Secrets Manager, KMS, misc | 12 | 40 | 10 |
| | SES | 1 | 10 | 0 |
| | Sentry + PostHog | 0 | 54 | 0 |
| | **Platform subtotal** | **96** | **604** | **26** |

Option D excludes the operator's own time. At a modest SEK 500/hour, 4 hours a month of patching and backup checks costs about USD 190, more than any saving.

### 7.4 Summary: all options against the budget

Totals are platform plus AI (prod and dev), computed by script from the lines above. Headroom is measured against the C-06 envelope of USD 300 at 1k.

| Option | **1k** | Headroom at 1k | **10k** | **Idle** | 1k incl. extras (SEK) |
|---|---|---|---|---|---|
| Current AWS design (cost-estimate v2, AI at the dynamic cap) | 282 | 18 | 1,405 | 115 | ≈ 3,150 |
| **A. Vercel + Supabase + Bedrock EU** | **198** | **102** | **1,340** | **71** | **≈ 2,270** |
| A-lean | 169 | 131 | 1,305 | 61 | ≈ 1,965 |
| B. Google Cloud | 237 | 63 | 1,438 | 103 | ≈ 2,674 |
| C. Azure (+ Bedrock for AI) | 223 | 77 | 1,508 | 86 | ≈ 2,532 |
| D. Hetzner + Coolify | 202 | 98 | 1,221 | 71 | ≈ 2,312 |
| E. Simplified AWS | 203 | 97 | 1,448 | 26 | ≈ 2,317 |

The headroom column excludes the common extras. With them included, subtract USD 18 from each value. The C-06 envelope as written in the AWS estimate does not include domain, Apple or GitHub.

### 7.5 Revenue check at 1k

At 1k, 15 % of students pay: 150 paid students.

| Price per month | Revenue (USD) | Stripe fees (≈ 1.5 % + SEK 1.80 per EEA card charge + 0.7 % Billing; n/v) | Option A total incl. extras | Share of revenue |
|---|---|---|---|---|
| SEK 100 | 1,429 | ≈ 57 | 216 | ≈ 15 % (≈ 19 % with Stripe fees) |
| SEK 150 | 2,143 | ≈ 73 | 216 | ≈ 10 % (≈ 13 % with Stripe fees) |
| SEK 200 | 2,857 | ≈ 89 | 216 | ≈ 8 % (≈ 11 % with Stripe fees) |

Hosting and AI cost about **USD 1.44 per paying student** at 1k, against ≈ USD 1.88 for the current design (cost-estimate §5).

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| **Supabase Stockholm capacity.** New-project and branching provisioning in `eu-north-1` has been paused before because of capacity | Create the prod and dev projects early. If Stockholm is unavailable, use `eu-central-1` (Frankfurt). That is still EU, but it changes C-09 (Stockholm), so the PO must approve the change |
| **Single database** is a single point of failure for every module | Lessons are static, so they survive a database outage. Daily backups plus nightly off-site dumps; PITR from 10k; restore runbook drilled quarterly |
| **Vendor lock-in** | Data is plain Postgres (`pg_dump`). Next.js runs on any Node host. The highest lock-in is Supabase Auth, which can be exported and moved |
| **Vercel cost surprises** at scale: CDN requests and Active CPU | Spend Management with a hard limit; keep lessons cacheable; move large media to Supabase Storage CDN if transfer grows |
| **Vertex EU preview** (if chosen instead of Bedrock) | Stay on Bedrock until Vertex EU is GA |
| **Weaker edge security** than AWS WAF with the managed CRS rules | Vercel Firewall rate limits per route, input validation with zod, admin IP allowlist. Revisit Vercel's managed rulesets at 10k |
| **No vendor SLA** below Supabase Team and Vercel Enterprise | The 99.5 % target is best effort in the SRS. Monitor uptime and revisit at 10k |
| **Postgres hot spots** at 10k, for example the analytics write rate | Batch analytics inserts; partition tables by month; add a read replica |

## 9. Effect on existing ADRs

[ADR-0043](adr/ADR-0043-managed-platform-vercel-supabase.md) makes these changes. **Superseded** (the AWS-specific mechanics):
- ADR-0001, ADR-0003 to ADR-0009, ADR-0011, ADR-0020 to ADR-0023, ADR-0025 (AWS naming parts), ADR-0030 (AWS cost mechanics), ADR-0031, ADR-0033, ADR-0034, ADR-0038 and ADR-0039. ADR-0041 (agent factory account) stays Proposed and is decided separately. ADR-0042 (organization baseline) was proposed in PR #24 and withdrawn.
- ADR-0002, ADR-0010, ADR-0012, ADR-0017, ADR-0018, ADR-0019, ADR-0026, ADR-0027, ADR-0029, ADR-0032, ADR-0037 and ADR-0040, **in mechanism only**. Their intent is kept and moved onto the new platform: EU residency, outbox, static lessons, timed exams, audit, GDPR flows, internal user ID, operating model, erasure ledger, timeouts, incident response and readiness.

**Kept as written:**
- ADR-0013: pseudonymous analytics.
- ADR-0014 and ADR-0015: AI model portfolio and spend cap. Bedrock EU is unchanged.
- ADR-0016: tutor context and Guardrails.
- ADR-0024: the budget posture, now with more headroom.
- ADR-0028: the identity claim source, re-pointed to `profile.users`.
- ADR-0035 and ADR-0036: AI accounting and evaluation.

**Repository effect, if accepted:**
- `infra/` (CDK) and `packages/cdk-constructs` are retired.
- `packages/shared-lambda`, `authz` and `edge-guard` shrink into Next.js middleware.
- `packages/contracts` is kept.
- `backlog/` needs re-planning.
- `CLAUDE.md` §2 needs a rewrite.

These are follow-up tasks, not part of this analysis.

## 10. Sources

Read on 2026-12-06. A bracketed ID marks a price used above.

- [S1] Supabase pricing: https://supabase.com/pricing. Pro USD 25 per organization with a USD 10 compute credit; compute Micro 10, Small 15, Medium 60, Large 110; 100k MAU; 8 GB disk then 0.125/GB; 250 GB egress then 0.09/GB; 100 GB storage; TOTP MFA included; custom domain USD 10; log drain USD 60.
- [S2] Supabase backups: https://supabase.com/docs/guides/platform/backups. 7 daily backups on Pro; PITR USD 100 per 7 days; enabling PITR replaces daily backups.
- [S3] Supabase regions: https://supabase.com/docs/guides/platform/regions, which lists `eu-north-1` Stockholm. Capacity incident: https://status.supabase.com/incidents/5hq69pvqdzmm
- [V1] Vercel Pro: https://vercel.com/docs/plans/pro and https://vercel.com/pricing. USD 20 includes 1 deploying seat and USD 20 credit; 1 TB transfer and 10M CDN requests on the Flat Rate CDN; up to 40 custom firewall rules; 100 cron jobs per project.
- [V2] Vercel Stockholm regional prices: https://vercel.com/docs/pricing/regional-pricing/arn1. Transfer USD 0.15/GB, CDN requests USD 2.20/M, Active CPU USD 0.16/h, provisioned memory USD 0.0133/GB-h, firewall rate limiting USD 0.55/M. Invocations at USD 0.60/M are the global rate.
- [V3] Vercel regions and runtimes: https://vercel.com/docs/regions, https://vercel.com/docs/functions/runtimes, https://vercel.com/docs/limits. `arn1` is AWS eu-north-1; Python is supported; Pro function duration is 300 s by default and 800 s maximum.
- [R1] Resend pricing: https://resend.com/pricing. Pro USD 20 for 50k emails and USD 35 for 100k; free tier 3k/month.
- [E1] Sentry pricing: https://sentry.io/pricing. Developer plan free; Team USD 29/month billed monthly.
- [P1] PostHog pricing: https://posthog.com/pricing. 1M events/month free; EU Cloud available.
- [H1] Hetzner price adjustment: https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/. CCX13 €43.49/month from 15 June 2026.
- [A1] Anthropic data residency: https://platform.claude.com/docs/en/build-with-claude/data-residency. `inference_geo` is `global` or `us`; EU-only inference is through Bedrock, Vertex or Foundry, per https://claude.com/regional-compliance.
- [G1] Vertex AI data residency: https://cloud.google.com/vertex-ai/generative-ai/docs/learn/data-residency. EU multi-region Claude endpoints: https://cloud.google.com/blog/products/ai-machine-learning/multi-region-endpoints-for-claude-available-on-vertex-ai (public preview, April 2026).
- [M1] Claude on Microsoft Foundry has no EU data zone: https://infoq.com/news/2026/07/claude-foundry-ga-europe/
- AWS design figures: [`cost-estimate.md`](https://github.com/alsaifybashar/qmath-architecture/blob/aws-design-v1.1/docs/architecture/cost-estimate.md) v2 (§3.4, §3.6, §5), tag `aws-design-v1.1`.
