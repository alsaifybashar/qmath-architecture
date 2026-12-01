# 01 — Edge & Networking (Route 53, ACM, CloudFront, WAF, VPC, trust zones)

> Scope: DNS, certificates, CDN and edge, L7 filtering, the VPC decision and trust-zone segmentation for dev and prod.
> Domain placeholder: `qmath.<tld>`. All edge resources are defined in CDK (TypeScript).
> Sources checked on 2026-11-30 because they post-date or refine the baseline:
> - CloudFront flat-rate plans (features, limits, unsupported features).
> - API Gateway REST response streaming, launched Nov 2025 in all regions.
> - HTTP API custom-domain mappings: multi-level keys work, and REST and HTTP APIs can share one domain.
> - API Gateway HTTP APIs still cannot have a WAF web ACL attached.

## 1. Summary

- **All browser traffic enters through CloudFront, with WAF attached at CloudFront.** HTTP APIs cannot carry a WAF web ACL, so each API sits behind its app's distribution on a same-origin path (`/api/*`). This gives one WAF per plane, no CORS preflights, cookies and CSP scoped to one origin, and per-route-class rate limits. The `execute-api` default endpoints are disabled. Origins are API Gateway **regional custom domains** (`api-origin.*`, `admin-api-origin.*`), and the Lambdas reject any request that lacks the CloudFront `x-qmath-origin-verify` secret header.
- **Two planes, two distributions, two WAFs.** The student plane is `app.qmath.<tld>` and the admin plane is `admin.qmath.<tld>`. Each plane has its own S3 SPA bucket (OAC), its own API custom domain and its own Cognito pool. The admin web ACL has **default action BLOCK** and only allows the `qmath-admin-allowlist` IP sets. The admin API is not mapped on the student origin domain, so it cannot be reached through `app.*` at all (FR-ADM-01, NFR-08).
- **The tutor streams through a regional REST API using `responseTransferMode: STREAM`.** This replaces the baseline HTTP API for the tutor module only, because HTTP APIs do not stream. CloudFront serves it from behavior `/api/tutor/*` with caching off, a 60 s origin read timeout and 15 s SSE heartbeats. A Cognito authorizer applies as usual. The REST API is mapped on the same regional custom domain as the HTTP APIs (mixed mappings are supported).
- **Prod student distribution uses the CloudFront flat-rate Pro plan (USD 15/month).** The plan includes the distribution, the WAF web ACL with up to 25 rules plus its request fees, WAF and access-log ingestion into CloudWatch Logs, and the `qmath.<tld>` hosted zone. It has no overage charges, which protects the budget against a denial-of-wallet attack. The admin distribution runs pay-as-you-go (~USD 11/month). The apex/www redirect and both dev distributions use **Free** plans. Move the student distribution to pay-as-you-go at more than about 8M requests/month, roughly at 2.5–3k students (ADR-E3).
- **WAF on the student plane:**
  - Amazon IP reputation and anonymous-IP managed groups.
  - The Core rule set, with XSS_BODY and SizeRestrictions_BODY switched to COUNT and replaced by label-scoped rules, so LaTeX in tutor and exam bodies is not blocked.
  - Known bad inputs.
  - A Stripe webhook IP allowlist.
  - Five path-scoped rate-based rules: global, auth, tutor, exam AI grading, and ingest.
  - **Bot Control is deferred.** It is not in Pro, and costs about USD 10/month plus USD 1/M requests on pay-as-you-go. App-level AI quotas protect cost better.
- **No VPC.** Every compute and data service in the baseline (Lambda, DynamoDB, S3, Bedrock, SQS, EventBridge, Firehose, SES, Cognito) is reached over public AWS endpoints using IAM SigV4 and TLS 1.2+. With no VPC there are no NAT Gateways (~USD 35+/month per AZ) and no interface endpoints (~USD 8/month per AZ each). Default VPCs are deleted in both workload accounts. NFR-08 is met through **account, plane and IAM segmentation**, with a documented trigger for adding an isolated VPC later (ADR-E4).
- **DNS:**
  - Prod account holds `qmath.<tld>`, attached to the Pro plan, so the zone fee is covered.
  - Dev account holds the delegated `dev.qmath.<tld>` zone.
  - CAA records restrict issuance to Amazon.
  - DNSSEC is phase 2 (KMS cost about USD 1/month).
- **ACM:**
  - CloudFront and Cognito custom-domain certificates are in **us-east-1**.
  - API Gateway regional custom-domain certificates are in **eu-north-1**.
  - All certificates are DNS-validated through CDK and renew automatically.
  - Web ACLs, certificates and CloudFront Functions live in a `us-east-1` CDK stack per account (`EdgeGlobalStack`).
- **SPA routing and security headers use CloudFront Functions, not custom error responses.** Custom error responses are distribution-wide and would turn API 403/404 responses into `index.html`. A viewer-request function rewrites extension-less paths to `/index.html`. A viewer-response function adds CSP on top of the managed `SecurityHeadersPolicy` (HSTS, nosniff, frame options, referrer policy), because custom response-header policies require the Business plan.
- **Edge cost:** about **USD 37–40/month at 1k students** (≈ USD 18–19 in the lean option) and **USD 110–125/month at 10k**, for both accounts (see section 6).

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| Registered domain `qmath.<tld>` | Route 53 Domains or external registrar (management account) | Auto-renew, transfer lock, NS points at the prod hosted zone | platform/edge | NFR-06 |
| Hosted zone `qmath.<tld>` | Route 53 public zone (prod account) | Attached to the `qmath-prod-student` Pro plan, which covers the zone fee and queries (≤100 records). CAA `0 issue "amazon.com"` plus `amazontrust.com`/`awstrust.com`/`amazonaws.com`, and `iodef`. NS delegation for `dev`. DNSSEC is phase 2. | platform/edge | NFR-06, NFR-11 |
| Hosted zone `dev.qmath.<tld>` | Route 53 public zone (dev account) | Delegated from prod, USD 0.50/month, mirrors the prod record set under `*.dev` | platform/edge | NFR-11 |
| Edge certificates | ACM, **us-east-1**, per account | `app.`, `admin.`, `qmath.<tld>`+`www.`, `auth.`, `auth-admin.` (prod); the same names under `dev.` in dev. One certificate per distribution or Cognito domain. DNS-validated. | platform/edge (Cognito certificates used by auth) | NFR-06 |
| Regional API certificates | ACM, **eu-north-1** | `api-origin.qmath.<tld>`, `admin-api-origin.qmath.<tld>` (and `*.dev`) | platform/edge | NFR-06 |
| `qmath-prod-student` distribution | CloudFront, flat-rate **Pro** | CNAME `app.qmath.<tld>`, TLSv1.2_2021, HTTP/2+3, IPv6, redirect-to-HTTPS, default root `index.html`. Behaviors are listed in section 3. | platform/edge | C-03, NFR-04, NFR-06 |
| `qmath-prod-admin` distribution | CloudFront, pay-as-you-go | CNAME `admin.qmath.<tld>`, PriceClass_100, the same TLS settings, separate S3 bucket and API origin. Uses a custom response-headers policy, which pay-as-you-go allows. | admin / edge | FR-ADM-01, NFR-07 |
| `qmath-prod-apex` distribution | CloudFront, flat-rate **Free** | `qmath.<tld>` and `www.`. A CloudFront Function returns a 301 to `https://app.qmath.<tld>` (later, a marketing page in S3). The apex A record is also required for Cognito custom domains. | platform/edge | C-03 |
| Dev distributions `app.dev`, `admin.dev` | CloudFront, flat-rate **Free** (2 of the 3 allowed per account) | Same behaviors as prod. WAF (5 rules max) uses default BLOCK with a team IP allowlist. | platform/edge | NFR-11 |
| SPA buckets | S3 (eu-north-1) | `qmath-<env>-student-spa-<acct>` and `qmath-<env>-admin-spa-<acct>`. Block Public Access, SSE-S3, versioning (rollback), OAC-only bucket policy with `aws:SourceArn` set to the distribution ARN. Hashed assets: `Cache-Control: public,max-age=31536000,immutable`. `index.html`: `no-cache`. | platform/edge (CI deploys) | C-03, NFR-06 |
| Content media origin | S3 bucket owned by the content module | `/media/*` on the student distribution, read through OAC on the `published/` prefix only | content | FR-LRN-01, FR-ADM-07 |
| API origin domains | API Gateway regional custom domains | `api-origin.qmath.<tld>` holds multi-level mappings `api/auth`, `api/content`, `api/tutor` (REST), `api/exams`, `api/planner`, `api/gamification`, `api/billing`, `api/ingest`, `api/profile`, `ical`. `admin-api-origin.qmath.<tld>` holds `api/admin`, `api/cms`. TLS 1.2. `disableExecuteApiEndpoint=true` on every API. | serverless / each module owns its mapping | NFR-01, NFR-03, NFR-06 |
| Tutor streaming API | API Gateway REST API (regional) | `AWS_PROXY` integration with `responseTransferMode=STREAM`, integration timeout 120 s, Cognito user-pool authorizer (student pool), stage throttle 50 rps with 100 burst | tutor | FR-AI-01, NFR-02 |
| CloudFront Functions | CloudFront Functions (JS 2.0) | `spa-rewrite` (viewer-request: extension-less path becomes `/index.html`). `security-headers` (viewer-response: CSP, Permissions-Policy, COOP). `apex-redirect`. Each function is separate per distribution, as the flat-rate plan requires. | platform/edge | NFR-06 |
| `qmath-<env>-student-waf` | AWS WAF (CLOUDFRONT scope, us-east-1) | 15 rules, ~1,100 WCU (section 4). Default ALLOW. | platform/edge | NFR-06, FR-AI-02/04 (flood guard) |
| `qmath-<env>-admin-waf` | AWS WAF (CLOUDFRONT scope) | Default **BLOCK**. Six rules: rate limit, IP reputation, CRS, KnownBadInputs, `allow-admin-ipv4`, `allow-admin-ipv6`. | admin / edge | FR-ADM-01, FR-ADM-02, NFR-07 |
| `qmath-prod-cognito-waf` | AWS WAF (REGIONAL, eu-north-1) | Associated with the **student** user pool. Rate limit 100/5 min per IP on sign-in/sign-up, IP reputation, anonymous IP (COUNT). | auth (edge supplies the rule set) | FR-AUTH-01..03, NFR-06 |
| IP sets | AWS WAF IP sets | `qmath-admin-allowlist-v4/v6`, `qmath-denylist-v4/v6`, `stripe-webhook-ips` (from Stripe's published list) | edge / billing | FR-ADM-01, C-02 |
| Origin-verify secret | Secrets Manager (eu-north-1, per env) | `qmath/<env>/edge/origin-verify`, 90-day rotation. The rotation Lambda updates the CloudFront origin custom header, and Lambdas accept both the current and the previous value. | edge / serverless middleware | NFR-06 |
| Edge logs | CloudFront standard logs v2 → S3 `qmath-<env>-edge-logs` (eu-north-1, SSE-KMS, 90-day lifecycle). WAF logs → CloudWatch Logs `aws-waf-logs-qmath-*` (us-east-1, KMS, 30-day retention, filter keeps BLOCK/COUNT/CAPTCHA only, `authorization` and `cookie` redacted). | | security / observability | NFR-09, PRV-04 |
| VPC | none | Default VPCs deleted in dev and prod in every enabled region (account baseline) | platform | NFR-04, NFR-08 |

## 3. Connections & flows

**Behaviors on `qmath-<env>-student`.** Pro allows 10 behaviors; 5 are used.

| Order | Path | Origin | Cache policy | Origin request policy | Notes |
|---|---|---|---|---|---|
| 1 | `/api/tutor/*` | `api-origin-stream` (`api-origin.qmath.<tld>`, read timeout 60 s, keep-alive 60 s) | Managed-CachingDisabled (compression off, so SSE is not buffered) | Managed-AllViewerExceptHostHeader | GET/HEAD/OPTIONS/PUT/POST/PATCH/DELETE |
| 2 | `/ical/*` | `api-origin` (30 s) | Managed-CachingOptimized (honors origin `max-age=900`; key is the URI only) | AllViewerExceptHostHeader | GET/HEAD |
| 3 | `/api/*` | `api-origin` (30 s) | Managed-CachingDisabled | AllViewerExceptHostHeader | All methods |
| 4 | `/media/*` | content S3 bucket (OAC) | Managed-CachingOptimized | Managed-CORS-S3Origin | GET/HEAD |
| 5 (default) | `*` | student SPA bucket (OAC) | Managed-CachingOptimized | none | `spa-rewrite` and `security-headers` functions, plus Managed-SecurityHeadersPolicy |

The admin distribution has the default behavior (admin SPA bucket) and `/api/*` (`admin-api-origin`, CachingDisabled, AllViewerExceptHostHeader).

Numbered flows:

1. **Student SPA load.** Browser → Route 53 (alias A/AAAA `app.`) → CloudFront edge (HTTPS, TLS 1.2/1.3) → WAF `student-waf` → default behavior → S3 SPA bucket. The edge-to-S3 call is synchronous and signed with SigV4 through OAC. No user auth; the content is public static files.
2. **Sign-in.** SPA → `https://auth.qmath.<tld>` (Cognito managed login, an AWS-managed CloudFront in front of the student pool in eu-north-1). OAuth 2.0 authorization code with PKCE. Federation goes to Google, Microsoft and Apple. Regional WAF `cognito-waf` applies on the pool. Tokens are returned to the SPA. Details are in the auth domain's design.
3. **Module API call** (for example `GET /api/content/lessons/123`). Browser → CloudFront `/api/*` → WAF → origin `api-origin.qmath.<tld>` (API Gateway regional custom domain, HTTPS) → mapping `api/content` → content HTTP API → JWT authorizer (student pool, audience equals the SPA client ID) → content Lambda. The call is synchronous. Auth uses Cognito access-token JWT in `Authorization` (forwarded by AllViewerExceptHostHeader with caching disabled) **and** the `x-qmath-origin-verify` header, which CloudFront adds and Lambda middleware checks.
4. **Tutor streaming.** Browser `POST /api/tutor/chat` with `Accept: text/event-stream` → CloudFront behavior 1 → WAF (`rl-tutor`) → `api-origin` mapping `api/tutor` → tutor REST API (Cognito authorizer) → Lambda `InvokeWithResponseStreaming` → Bedrock `ConverseStream` (EU inference profile). The response streams synchronously as chunked SSE. The tutor emits a `: ping` comment every 15 s so CloudFront's 60 s read timeout never fires. API Gateway allows up to 15 min per stream with a 5 min idle limit.
5. **Analytics ingest.** The SPA batches events every 15–30 s or on `visibilitychange` through `fetch(keepalive)`, sending `POST /api/ingest/events` → CloudFront `/api/*` → WAF (`rl-ingest`) → mapping `api/ingest` → ingest handler → Firehose. The client does not wait for the result (fire and forget). Auth is the JWT when present, and the consent flag is enforced by the analytics domain. A failure only drops events (FR-ANL-01, FR-ANL-02).
6. **iCal feed.** A Google, Outlook or Apple calendar poller sends `GET https://app.qmath.<tld>/ical/<opaque-token>.ics` → CloudFront behavior 2. CloudFront returns a cache hit for 15 min, or calls the planner HTTP API route `GET /{token}.ics`, which has no JWT and validates the token in Lambda. The call is synchronous. Auth is the 128-bit bearer token in the path. The token is redacted from logs, and the response carries `Referrer-Policy: no-referrer` (FR-PLN-03).
7. **Stripe webhook.** Stripe → `POST https://app.qmath.<tld>/api/billing/webhooks/stripe` → WAF: `allow-stripe-webhook` (path match plus `stripe-webhook-ips`) ALLOW; any other source to that path is BLOCKED → billing HTTP API route with no JWT → Lambda verifies the `Stripe-Signature` HMAC (secret in Secrets Manager) → EventBridge `subscription.changed`. The Stripe call is synchronous, and Stripe retries for up to 3 days (C-02, PRV-06).
8. **Admin.** Admin browser → `admin.qmath.<tld>` → WAF `admin-waf` (default BLOCK; allow only `qmath-admin-allowlist`) → admin SPA bucket. Sign-in goes to `auth-admin.qmath.<tld>` (admin pool, MFA required, passkey or TOTP). API calls go to `/api/*` → `admin-api-origin.qmath.<tld>` → admin HTTP API → JWT authorizer (**admin pool only**) → admin and CMS Lambdas. CMS media uploads use S3 presigned PUT straight to the content bucket's regional endpoint, valid for 5 minutes and scoped to a prefix and content type (FR-ADM-01..07).
9. **SPA deploy (CI).** Pipeline role → `s3 sync` uploads hashed assets first and `index.html` last → `cloudfront:CreateInvalidation` on `/index.html` only. The first 1,000 invalidation paths per month are free.
10. **Certificate and DNS lifecycle.** ACM → Route 53 validation CNAMEs (CDK) → automatic renewal. ACM `Certificate Approaching Expiration` events go to the us-east-1 default bus, then a rule sends them to SNS `qmath-ops-alerts` (KMS) (NFR-09).
11. **Origin-verify rotation.** A Secrets Manager rotation Lambda (eu-north-1) writes a new value. It calls `cloudfront:UpdateDistribution` to set the origin custom header, waits until the distribution is deployed, then promotes the value to AWSCURRENT. During rotation the Lambda middleware accepts both AWSCURRENT and AWSPREVIOUS (cached for 5 min).

## 4. Security & IAM boundaries

**Trust zones (NFR-08).** Segmentation is by account, plane and identity, not by subnet.

| Zone | Contents | Boundary control |
|---|---|---|
| Z0 Internet | Students, admins, pollers, Stripe, bots | — |
| Z1 Edge (global, control plane in us-east-1) | CloudFront distributions, WAF, CloudFront Functions | TLS 1.2+, WAF, Shield Standard (always on, free). The only public entry for apps and APIs. |
| Z2a Student plane | `api-origin` custom domain, student HTTP and REST APIs, student Cognito pool | Origin-verify header, JWT authorizer (student pool audience), API Gateway route and stage throttles |
| Z2b Admin plane | `admin-api-origin`, admin API, admin Cognito pool | IP allowlist at WAF, separate pool with MFA required, separate origin secret. The admin API is not mapped on the student domain. |
| Z3 Compute | One Lambda role per module and function | Least-privilege IAM, with access only to the module's own table, bucket prefix and event detail-types |
| Z4 Data | Module DynamoDB tables, S3 buckets, Secrets, KMS keys | Resource policies, Block Public Access, KMS key policies, no public endpoints for data |
| Z5 Management and delivery | Management account, Identity Center (MFA), CI/CD roles | SCPs, permission sets, and a manual approval before prod |
| Z6 Third parties | Stripe, Google, Microsoft, Apple IdPs, Bedrock EU | Signed webhooks, OIDC, IAM |

**Who can call what**
- **S3 SPA and media buckets** accept only `s3:GetObject` from principal `cloudfront.amazonaws.com`, with `aws:SourceArn` equal to the exact distribution ARN. That protects against a confused deputy. Only the pipeline deploy role (prod account) may write.
- **APIs** are reachable only through the regional custom domain, because `execute-api` is disabled. Lambdas reject any request that lacks a valid `x-qmath-origin-verify`, through a shared Powertools middleware in the `@qmath/edge-guard` library. The secret is a WAF-bypass control. The authorization control is still the JWT authorizer. API Gateway route throttles are the backstop if the secret leaks.
- **The admin API** accepts JWTs whose issuer is the admin pool only. The student distribution has no route to it. A student token cannot authenticate to the admin API (the authorizer's issuer and audience differ), and a non-allowlisted IP cannot reach it through CloudFront.
- **Edge configuration changes** come only from the CDK pipeline role, plus a break-glass Identity Center permission set `EdgeBreakGlass`. That set may call `wafv2:UpdateIpSet` on the allowlist and denylist and `cloudfront:CreateInvalidation`, requires MFA, and is logged in CloudTrail.

**Student web ACL `qmath-<env>-student-waf`** (CLOUDFRONT scope, default ALLOW, rules in priority order, 15 of the 25 Pro rules)

| # | Rule | Action | Detail |
|---|---|---|---|
| 0 | `allow-stripe-webhook` | ALLOW | URI starts with `/api/billing/webhooks/stripe` AND IP in `stripe-webhook-ips` |
| 1 | `block-stripe-webhook-other` | BLOCK | That URI from any other IP |
| 2 | `block-denylist` | BLOCK | `qmath-denylist-v4/v6`, used for incident response |
| 3 | `AWSManagedRulesAmazonIpReputationList` | BLOCK | — |
| 4 | `rl-global` | BLOCK, custom 429 JSON | 3,000 req / 5 min per IP. This is high on purpose: campus and eduroam NAT puts many students behind one IP. |
| 5 | `rl-auth` | BLOCK 429 | `/api/auth/*` and `/api/profile/*`: 100 / 5 min per IP (account deletion, MFA setup, consent) |
| 6 | `rl-tutor` | BLOCK 429 | `/api/tutor/*`: 150 / 5 min per IP. This is a flood guard only; per-user AI quotas and the global cap live in the tutor domain (FR-AI-02/04). |
| 7 | `rl-exams-ai` | BLOCK 429 | `/api/exams/*/grade*` and `/api/exams/*/submit*`: 100 / 5 min per IP |
| 8 | `rl-ingest` | BLOCK 429 | `/api/ingest/*`: 600 / 5 min per IP |
| 9 | `rl-ical` | BLOCK 429 | `/ical/*`: 600 / 5 min per IP (Google and Outlook pollers share IPs) |
| 10 | `AWSManagedRulesAnonymousIpList` | BLOCK | `AnonymousIPList` BLOCK. `HostingProviderIPList` is overridden to COUNT, because students use cloud-hosted VPNs. |
| 11 | `AWSManagedRulesCommonRuleSet` | BLOCK | `SizeRestrictions_BODY` and `CrossSiteScripting_BODY` overridden to COUNT |
| 12 | `AWSManagedRulesKnownBadInputsRuleSet` | BLOCK | — |
| 13 | `block-xss-body-non-math` | BLOCK | Label `awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body` AND URI not in `/api/tutor/`, `/api/exams/`, `/api/planner/`. LaTeX such as `\frac{a}{b}` and `<`/`>` would otherwise give false positives. Those modules must encode output. |
| 14 | `block-oversize-body` | BLOCK 413 | `/api/*` body larger than 16 KB (the Pro inspection limit), with oversize handling MATCH, except `/api/ingest/` (allowed up to the API Gateway or app limit) |

Rate-based rules use the 300 s window and IP as the key. If the plan supports custom aggregation keys, re-key `rl-tutor` and `rl-exams-ai` on the `Authorization` header plus IP, which is fairer behind campus NAT. Every block response is a JSON 429 or 403 with a `retry-after` header so the SPA can degrade gracefully. **New rules go in as COUNT for 7 days, then switch to BLOCK.**

**Admin web ACL `qmath-<env>-admin-waf`** (default **BLOCK**)
1. `rl-admin` 300 / 5 min per IP, BLOCK
2. `AWSManagedRulesAmazonIpReputationList`
3. `AWSManagedRulesCommonRuleSet`, with SizeRestrictions_BODY set to COUNT because CMS Markdown and LaTeX bodies are large
4. `AWSManagedRulesKnownBadInputsRuleSet`
5. `allow-admin-ipv4`
6. `allow-admin-ipv6`

The allowlist holds the office or fixed IPs, plus a fixed-egress VPN. Changes to the allowlist go through a PR, or through `EdgeBreakGlass` in an emergency.

**Dev web ACLs** (Free plan, 5 rules): default BLOCK, `allow-team-ips`, `allow-stripe-test-webhook`, `rl-global`, CRS, IP reputation. Dev is not public.

**Bot management.** Bot Control is not enabled at launch. Pro excludes it; on pay-as-you-go it costs about USD 10/month plus USD 1/M requests. Paid content is behind JWTs and AI spend is capped per user, so the main bot risks are covered elsewhere. Revisit if Pro's AI-traffic analytics shows content scraping or credential abuse.

**TLS and headers**
- Viewer: TLSv1.2_2021 minimum, HTTP to HTTPS redirect. HSTS `max-age=63072000; includeSubDomains; preload`, after a 30-day ramp at `max-age=86400`.
- Origins: HTTPS only (API Gateway TLS 1.2; S3 via OAC SigV4).
- CSP for the student app, starting in Report-Only for 2 weeks:
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://auth.qmath.<tld> https://cognito-idp.eu-north-1.amazonaws.com; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'none'; form-action 'self' https://auth.qmath.<tld>; base-uri 'self'; upgrade-insecure-requests`
- `'unsafe-inline'` for styles is needed by KaTeX and MathJax. Stripe Checkout uses a top-level redirect, so no frame is needed.
- The admin CSP also allows `connect-src https://qmath-<env>-content-*.s3.eu-north-1.amazonaws.com` for presigned uploads.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`. `Cross-Origin-Opener-Policy: same-origin`.

**Encryption and secrets**
- Edge log buckets and WAF log groups use SSE-KMS with access limited to the Security and Ops permission sets.
- The origin-verify secret and the Stripe webhook secret are in Secrets Manager (eu-north-1, customer-managed KMS key).
- Certificates are ACM-managed with no exportable keys.
- DNSSEC (phase 2) needs an asymmetric KMS key in us-east-1.

## 5. Data stores & events

**Stores owned by the edge domain** (none hold student records)
- `qmath-<env>-student-spa-<acct>`, `qmath-<env>-admin-spa-<acct>`: S3, eu-north-1, versioned, noncurrent versions expire after 30 days.
- `qmath-<env>-edge-logs-<acct>`: S3, eu-north-1, CloudFront standard logs v2 (JSON, gzip). Fields selected: `date, time, x-edge-location, sc-status, cs-method, cs-uri-stem, time-taken, x-edge-result-type, cs-protocol, ssl-protocol, c-country, x-edge-request-id` plus `c-ip`. Query strings, cookies and user-agent are **omitted**. Lifecycle: 90 days, then delete (PRV-04).
- WAF logs: CloudWatch Logs `aws-waf-logs-qmath-<env>-student|admin`, **us-east-1**, a region requirement for CLOUDFRONT-scope ACLs. Logging filter keeps only BLOCK/COUNT/CAPTCHA. `authorization`, `cookie` and `x-qmath-origin-verify` are redacted. Retention is 30 days. See the residency note in sections 8 and 11.
- WAF IP sets, Route 53 zones, ACM certificates, and Secrets Manager `qmath/<env>/edge/origin-verify`.

**Events**
- Emits nothing on the Qmath custom bus. The edge is not a domain module.
- Consumes from the AWS default bus in us-east-1, routed to SNS `qmath-ops-alerts` or an ops dashboard:
  - `ACM Certificate Approaching Expiration`
  - `AWS API Call via CloudTrail` for `wafv2:UpdateWebACL`, `wafv2:UpdateIPSet`, `cloudfront:UpdateDistribution`, `route53:ChangeResourceRecordSets`, `route53:DeleteHostedZone`, alerting on any change not made by the pipeline role.
- CloudWatch alarms (us-east-1, `AWS/CloudFront` and `AWS/WAFV2`):
  - 5xx error rate above 2% for 5 min per distribution.
  - `BlockedRequests` spike above 5x baseline.
  - Rate-rule matches on `rl-tutor`.
  - Pro plan usage above 70% of 10M requests, which is the switch trigger in ADR-E3.

## 6. Cost drivers

Assumptions:
- 1k students: 50% monthly active, 20 sessions per month, about 150 API calls per session including ingest batches. That is about **3–4M requests/month** at the student distribution, at 30–50 GB out (lazy-loaded assets, browser cache).
- 10k students: about **35M requests/month**, about 400 GB.
- Admin: under 0.2M requests/month.
- CloudFront pay-as-you-go always-free tier: 1 TB and 10M requests per month per account.
- Prices are USD, estimated, excluding VAT.

| Item | 1k students | 10k students | Notes |
|---|---|---|---|
| Student distribution (prod) | 15.00 (Pro) | 75–90 (pay-as-you-go) or 200 (Business) | Pay-as-you-go at 10k: CloudFront ~25M billable requests × 0.012/10k ≈ 30, data under 1 TB free; WAF 5 + 15 rules + 35M × 0.60/M ≈ 41; logs ≈ 5–10. **Recommend pay-as-you-go at 10k.** |
| Admin distribution and WAF (prod, pay-as-you-go) | 11.00 | 11.50 | Web ACL 5 + 6 rules; requests and CloudFront usage are negligible or free tier |
| Apex redirect distribution | 0 | 0 | Free plan |
| Cognito regional WAF (student pool) | 8.50 | 9.50 | 5 + 3 rules + ~0.5–2M requests × 0.60 |
| Route 53: `qmath.<tld>` zone and queries | 0 (in Pro) | 0.50 + ~1 | 0.50/zone plus 0.40/M queries once off Pro; alias queries to CloudFront are free |
| Route 53: `dev.qmath.<tld>` | 0.50 | 0.50 | |
| Domain registration | ~1–3 | ~1–3 | Annual fee shown per month; depends on TLD (.se or .com) |
| ACM public certificates | 0 | 0 | |
| CloudFront Functions | 0 | ~0–2 | Included in the plan; on pay-as-you-go, 2M invocations free then 0.10/M (default behavior only) |
| Edge log delivery and storage (S3, CloudWatch) | ~1 | ~5 | Covered in Pro; pay-as-you-go vended logs ≈ 0.25–0.50/GB |
| Secrets Manager (origin-verify ×1 per env) | 0.80 | 0.80 | 0.40 per secret per month |
| Dev account: 2 Free distributions, WAF included | 0 | 0 | |
| DNSSEC KMS key (phase 2) | (1.00) | 1.00 | |
| Bot Control (deferred) | 0 | (+10 + ~1/M) | Only if triggered |
| VPC, NAT, interface endpoints | **0** | **0** | Avoided. An isolated VPC with 5 interface endpoints across 2 AZs would cost about 80/month. |
| **Total edge and networking** | **≈ 37–40** | **≈ 110–125** | Lean option at 1k: put admin on the Free plan (no WAF logs) and skip the Cognito WAF, giving ≈ 18–19/month |

API Gateway request charges (HTTP API about 1.00–1.20/M; the REST tutor API about 3.50/M plus streaming) belong to the serverless domain's estimate.

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| CloudFront global incident | All apps unreachable | Accepted under the 99.5% target. No multi-CDN. The status page is hosted outside AWS (for example, a status provider). |
| us-east-1 control-plane outage | Cannot change WAF, certificates or distributions; traffic keeps flowing | Accepted. Pre-provisioned denylist IP sets; runbook. |
| WAF false positives (LaTeX, campus NAT) | One route class, or a campus, gets 403 or 429 | Label-scoped XSS rule, high global limit, COUNT-first rollout, a `qmath-waf-fp` dashboard, and SPA handling of 429 with `retry-after` |
| Tutor or Bedrock outage | `/api/tutor/*` only | Separate behavior, mapping and REST API. Lessons and exams use other mappings and Lambdas (NFR-02). Rate rules are scoped per route class, so a tutor flood does not consume lesson capacity (except `rl-global`). |
| Ingest flood or Firehose failure | Analytics only | `rl-ingest`. The client never waits for ingest (FR-ANL-01). |
| Origin-verify mismatch after rotation | **All APIs return 403** | Dual-value acceptance, rotation waits for `Deployed`, a canary synthetic check, and automatic rollback to AWSPREVIOUS |
| Origin secret leaked | WAF can be bypassed via `api-origin.*`; JWTs are still required | Rotate immediately. API Gateway route throttles and per-user quotas still apply. |
| ACM renewal blocked (validation CNAME removed) | One hostname breaks after expiry | CDK owns the records, expiry event alarm at 45/30/15 days, CAA kept in sync |
| Admin IP allowlist lockout (ISP changes the IP) | Admins locked out | `EdgeBreakGlass` permission set updates the IP set (MFA, CloudTrail). Prefer a fixed-egress VPN for admins. |
| Stripe changes webhook IPs | Webhooks get 403 | Stripe retries for 3 days. Alarm on 403 at the webhook path. A monthly job diffs `https://stripe.com/files/ips/ips_webhooks.json`. The signature check is the primary control. |
| Pro allowance exceeded (growth or viral spike) | Delivery may be degraded (no overage charges) | Alarm at 70%. Switch to pay-as-you-go or Business, which is a config change with no redesign (ADR-E3). |
| Bad SPA deploy | Student or admin UI broken | Versioned bucket; redeploy the previous build artifact plus invalidate `/index.html` (under 10 min) |
| Hosted zone deleted or misconfigured | Full outage | Pipeline-only change rights, an SCP denying `route53:DeleteHostedZone` except to the pipeline role, and zone records in IaC (RTO under 1 h) |
| Wrong `SPA rewrite` (assets rewritten) | White screen | The function rewrites only paths with no `.` in the last segment. Unit tests in CI cover it with CloudFront `TestFunction`. |

## 8. eu-north-1 availability notes

- **CloudFront, WAF (CLOUDFRONT scope), ACM for CloudFront and Cognito custom domains, CloudFront Functions and Route 53 are global services.** Their control planes, certificates and web ACLs **must be created in us-east-1**. The data plane is edge-wide; Swedish users hit Stockholm and other Nordic POPs. No student data is *stored* in us-east-1. CDK uses an `EdgeGlobalStack` (us-east-1) per account, exports ARNs through `crossRegionReferences` or SSM, and the `EdgeStack` (eu-north-1) consumes them.
- **WAF logs for CLOUDFRONT-scope ACLs can only go to us-east-1** (CloudWatch Logs, or a Firehose in us-east-1). These logs contain client IPs, which are personal data. Mitigations:
  - Log only BLOCK/COUNT requests and redact headers.
  - Keep 30-day retention.
  - Alternative: a us-east-1 Firehose delivering to an eu-north-1 S3 bucket (≈ USD 0.03/GB), so only transit happens in the US.
  - The privacy or DPO decision is recorded as an open risk.
- **CloudFront standard logs v2** can be delivered to an **S3 bucket in eu-north-1**. Use that destination, not CloudWatch Logs, which would be us-east-1.
- **API Gateway REST response streaming** is available in all commercial regions, including eu-north-1 (Nov 2025). **HTTP APIs have no WAF association and no response streaming in any region.**
- API Gateway regional custom domains with mixed REST and HTTP multi-level mappings require the TLS 1.2 security policy. Routing rules cannot be used on a domain with mixed mappings, so use API mappings.
- **Regional WAF on Cognito user pools** in eu-north-1: confirm during implementation. If it is unavailable, fall back to Cognito threat protection (Plus tier) on the student pool.
- No EU fallback region is needed for edge services.

## 9. Diagram notes

**Groups and containers**
- `Internet`, with actors Student browser, Admin browser, Calendar pollers, Stripe and Bots.
- `AWS Global Edge`, labeled "control plane us-east-1", containing: Route 53 (`qmath.<tld>`, `dev.qmath.<tld>`), ACM (us-east-1), distributions `app` (Pro plan), `admin` (pay-as-you-go) and `apex` (Free), WAF ACLs `student-waf`, `admin-waf`, CloudFront Functions.
- `Prod account – eu-north-1`, split into two **swimlanes**:
  - **Student plane** (green): `api-origin.qmath.<tld>` custom domain, then fan-out to module HTTP APIs (auth, content, exams, planner, gamification, billing, ingest, profile) and the **tutor REST API (STREAM)**. Student Cognito pool plus `cognito-waf`. Student SPA bucket. Content media bucket.
  - **Admin plane** (orange): `admin-api-origin.qmath.<tld>`, admin HTTP API, admin Cognito pool, admin SPA bucket.
- A dashed box "No VPC – Lambda on AWS public endpoints over IAM+TLS" around the module Lambdas.
- `Dev account`: a mirror of the above, drawn as a single collapsed box ("same topology, `*.dev.qmath.<tld>`, Free plans, team-IP allowlist").
- `Management account`: domain registration, Identity Center.

**Edges** (label each with protocol and auth)
1. Student browser → Route 53 → `app` distribution (HTTPS)
2. `app` → student-waf (inline)
3. `app` `*` → student SPA bucket (OAC SigV4)
4. `app` `/media/*` → content bucket (OAC)
5. `app` `/api/*` → `api-origin` (HTTPS + origin-verify header) → module APIs (JWT student pool)
6. `app` `/api/tutor/*` → tutor REST API, a **bold "SSE stream"** edge to Lambda and then Bedrock EU
7. `app` `/ical/*` → planner API (cached 15 min, path token)
8. Stripe → `app` `/api/billing/webhooks/stripe` (IP allowlist + HMAC)
9. Student browser → `auth.qmath.<tld>` → student pool (OAuth + PKCE), with cognito-waf inline
10. Admin browser → `admin` distribution → admin-waf (default BLOCK, IP allowlist) → admin SPA bucket and `admin-api-origin` (JWT admin pool)
11. Admin browser → content bucket (presigned PUT)
12. Prod zone → NS delegation → dev zone
13. Edge logs: `app`/`admin` → S3 edge-logs (eu-north-1); WAF → CloudWatch Logs (us-east-1), marked with a ⚠ residency note
14. A red "X" edge: Internet → `execute-api` default endpoint (disabled)

Annotate trust zones Z0–Z6 as background bands.

## 10. ADR candidates

**ADR-E1: APIs behind CloudFront on the same origin.**
- Options:
  - (a) Expose API Gateway directly at `api.qmath.<tld>`. No WAF is possible on HTTP APIs, so this needs CORS.
  - (b) Switch every API to REST so regional WAF can attach. That costs 3.5x per request and an extra USD 5+/month per web ACL.
  - (c) Put CloudFront in front, with the API on a separate `api.` distribution.
  - (d) Use same-origin `/api/*` behaviors on each app's distribution.
- Recommendation: **(d)**.
- Rationale: one WAF per plane, no CORS preflights (which roughly halve request count and latency on mutations), first-party cookies, simple CSP, and no extra distributions or plans. Future native apps can call `app.qmath.<tld>/api/*` too, or a later `api.` distribution can reuse the same origin domain (NFR-03).

**ADR-E2: Tutor streaming transport.**
- Options:
  - (a) HTTP API, buffered. No streaming, 30 s limit.
  - (b) Lambda Function URL (`RESPONSE_STREAM`) with CloudFront OAC. This needs JWT checks in the Lambda, a non-`Authorization` header for the JWT (OAC SigV4 uses `Authorization`), and an `x-amz-content-sha256` header on every POST.
  - (c) REST API with `STREAM` transfer mode and a Cognito authorizer.
  - (d) API Gateway WebSocket.
- Recommendation: **(c)**.
- Rationale: managed JWT auth, throttling and usage-plan options, 15 min stream limit, a standard SSE client, and it sits on the shared custom domain. (b) is the fallback if REST streaming hits a limit. (d) adds connection state and cost for no benefit, since tutor exchanges are request and response.

**ADR-E3: CloudFront pricing model.**
- Options:
  - Pay-as-you-go for everything: about USD 22/month for the student distribution at 1k, rising with requests.
  - Flat-rate Pro (USD 15): includes WAF, logs ingestion, DNS and denial-of-wallet protection, with limits of 10M requests, 25 rules, 10 behaviors, no Bot Control, no custom cache, origin-request or response-header policies, and one distribution per plan.
  - Business (USD 200).
- Recommendation:
  - **Pro for the prod student distribution at launch.**
  - Free for apex and dev distributions.
  - Pay-as-you-go for admin, which keeps custom header policies and pay-as-you-go cost stays tiny.
  - Switch the student distribution to **pay-as-you-go** (not Business) when it sustains more than 8M requests/month.
- Rationale: lowest launch cost with a hard ceiling during attacks. The switch is a billing setting, with no redesign (C-05, C-06). The design avoids Pro-unsupported features: managed policies only, and functions instead of custom header policies.

**ADR-E4: No VPC at launch.**
- Options: (a) no VPC; (b) an isolated VPC (2 AZ, no NAT) with Lambdas inside, plus gateway endpoints and about 5 interface endpoints, ≈ USD 80/month; (c) a VPC with NAT, ≈ USD 70–100/month.
- Recommendation: **(a)**.
- Rationale: no component needs private IP reachability. All data services are IAM-authorized public endpoints with TLS. NFR-08's "where applicable, cost-aware" is met through account, plane and IAM segmentation.
- Trigger to revisit: adding RDS/Aurora, OpenSearch provisioned, ElastiCache, or self-hosted compute. Then deploy the per-environment VPC `10.<env>.0.0/16`:
  - 2 AZs (eu-north-1a and 1b).
  - Isolated /24 subnets for Lambda and data.
  - Free gateway endpoints for S3 and DynamoDB.
  - Only the interface endpoints needed (for example `secretsmanager`, `bedrock-runtime`).
  - Security groups per module.
  - No NAT.

**ADR-E5: Bot Control deferred.**
- Options: Bot Control common (≈ USD 10/month plus USD 1/M); Business plan with self-identifying bots (USD 200); none at launch, relying on IP reputation, anonymous-IP rules, rate rules, app quotas and JWT-gated content.
- Recommendation: **none at launch**. Re-evaluate on scraping or abuse signals.

**ADR-E6: DNS and account layout.**
- Options: (a) one zone in the management account, shared through cross-account records; (b) the apex zone in the prod account plus a delegated `dev.` zone in the dev account.
- Recommendation: **(b)**.
- Rationale: each environment's CDK manages its own records without cross-account roles. The prod zone can be attached to the Pro plan. The blast radius of a dev mistake is limited to `dev.`.

**ADR-E7: Origin protection for API Gateway.**
- Options: (a) none, relying on JWT; (b) a secret origin header checked in Lambda middleware; (c) a Lambda authorizer that checks the header (extra invocations and latency); (d) private REST APIs plus VPC origins (needs a VPC and the Business plan).
- Recommendation: **(b)** with rotation.
- Rationale: zero extra infrastructure, and it is defense in depth on top of the JWT.

**ADR-E8: Regional WAF on Cognito.**
- Options: (a) a WAF ACL on the student pool (≈ USD 8.50); (b) Cognito Plus threat protection on the student pool (≈ USD 0.02/MAU, so ≈ USD 10–200/month); (c) none.
- Recommendation: **(a) for the student pool**. For the admin pool, use the **Plus tier** (≈ 10 MAU, under USD 1) instead of WAF.
- Rationale: sign-up and sign-in endpoints are not behind our CloudFront, and SES verification-email abuse costs money.

## 11. Interfaces with other domains / open risks

**Serverless/API domain**
- Each module creates its own `ApiMapping` (key `api/<module>`) on the shared `api-origin` domain, whose name is exported through SSM `/qmath/<env>/edge/api-origin-domain`. Adding a module needs **no edge change**.
- Set `disableExecuteApiEndpoint=true`.
- Use the `@qmath/edge-guard` origin-verify middleware.
- Define route and stage throttles.
- The tutor module uses a REST API (deviation from the baseline; ADR-E2).

**Auth**
- Cognito custom domains `auth.` and `auth-admin.` (us-east-1 certificates from edge). The apex A record must exist first.
- Redirect and logout URLs: `https://app.qmath.<tld>/auth/callback`, `https://admin.qmath.<tld>/auth/callback`.
- `cognito-waf` association; admin pool on the Plus tier.
- Token storage choice affects CSP.

**Tutor/AI**
- SSE event format and a 15 s heartbeat.
- The request carries `lessonId`/`exerciseId` and the server loads the context, which keeps bodies under 16 KB WAF inspection and limits prompt injection.
- Output encoding, because XSS_BODY is not blocked on `/api/tutor`.

**Exams**: AI-grading endpoints under `/api/exams/*/grade*` for `rl-exams-ai`.

**Analytics**: ingest path `/api/ingest/*`, batching at 15–30 s or more, and a consent check server-side.

**Planner**: `/ical/<token>.ics` with `Cache-Control: max-age=900` and token rotation endpoint.

**Billing**: webhook path, the Stripe IP list sync job, and Checkout by redirect only.

**Content/CMS**: `published/` prefix for `/media/*` through OAC, and the presigned-upload CORS rule allowing origin `https://admin.qmath.<tld>`. Whether premium media needs CloudFront signed cookies is open; the current assumption is that premium gating happens at the API level.

**Security/compliance**
- **Open risk:** WAF logs with client IPs in us-east-1 (section 8). The DPO decides between: filtered CloudWatch logs (recommended), a Firehose relay to eu-north-1, or no WAF logs.
- CloudTrail alerting on edge changes.
- SCP preventing hosted-zone deletion.

**Observability**: CloudFront and WAF metrics are in us-east-1, so cross-region dashboards and alarms are needed. Add a synthetic canary for `https://app.qmath.<tld>/api/health` and an SSE check.

**CI/CD**: a us-east-1 bootstrap per account; the `EdgeGlobalStack` deploys before `EdgeStack`; SPA deploy order and invalidation.

**Notifications (SES)**: DKIM CNAMEs ×3, a custom MAIL FROM `mail.qmath.<tld>` (MX and SPF), and `_dmarc` TXT records live in the edge-managed zone. The records are passed in as construct props.

**Other open risks**
- Flat-rate plan eligibility for the dev account (it must not be on the AWS Free Tier account plan).
- Whether custom aggregation keys for rate rules are available on Pro.
- Admin users without fixed IPs. A cheap fixed-egress VPN is needed; AWS Verified Access is rejected at about USD 200+/month.
