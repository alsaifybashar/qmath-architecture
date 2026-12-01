# 02 — Identity & Access (Cognito, AWS accounts, IAM, CI/CD trust, maintenance access)

## 1. Summary (key design decisions)

1. **Two separate Cognito user pools in eu-north-1 per environment.** The `qmath-<env>-students` pool uses the **Essentials** feature plan. The `qmath-<env>-admins` pool uses the **Plus** feature plan. Essentials provides managed login v2, passkeys and access-token customization, and its 10,000-MAU free tier covers the expected student volume. Plus adds threat protection and adaptive authentication for roughly 10 admins, at about USD 0.20/month. Students and admins share no pool, app client, domain, issuer or API, so a student token cannot pass any admin authorizer (FR-ADM-01).
2. **Students sign in through managed login v2 at `auth.qmath.<tld>`** with the authorization code grant and PKCE. Sign-in options are email/password (verified email), Google, Apple, and Microsoft (OIDC, `consumers` tenant at launch). TOTP MFA and passkeys are optional, and self-service password reset is available. Refresh-token rotation and revocation are on, and access tokens last 15 minutes (FR-AUTH-01..03).
3. **Claims come from a Pre Token Generation V2 Lambda.** It adds `qm:tier`, `qm:tenant` (default `b2c`), `qm:roles` and `qm:aid` (a pseudonymous analytics ID) to the ID and access tokens. It also adds or suppresses **custom OAuth scopes** per role. A Post Confirmation Lambda creates the profile idempotently. If the claims read fails, the trigger fails closed to `free`. Tier changes reach the trigger through the auth module's own read model, which consumes `subscription.changed` (FR-AI-02, C-02).
4. **Authorization has two levels.** HTTP API JWT authorizers check issuer, audience and **per-route scopes** (`qmath.api/<module>.<verb>`). Module Lambdas then check fine-grained claims (`qm:tier`, `qm:tenant`, `cognito:groups`) through a shared `@qmath/authz` library. The admin API is a separate **REST API** with an IP-allowlist resource policy and a Cognito authorizer bound only to the admin pool.
5. **Future readiness without a redesign.** Institutional SSO adds a SAML/OIDC IdP per university to the **same student pool**, routed by `idp_identifier` (the email domain). Tenant and teacher role are DynamoDB attributes that the pre-token trigger turns into claims and scopes. Every token carries `qm:tenant` from day one (C-01, NFR-03).
6. **Organizations has four accounts:** `management`, `security` (log archive, security tooling and break-glass alerting), `dev` and `prod`. Control Tower and Config-everywhere are not used, to save cost. SCPs lock regions to eu-north-1, plus us-east-1 for a short list of edge and global actions, plus the EU Bedrock regions for inference only. SCPs also deny `global.`/`us.`/`apac.` Bedrock inference profiles. An RCP enforces the organization data perimeter. Member-account root credentials are removed through centralized root access (C-08, PRV-07).
7. **Developers use IAM Identity Center** (home region eu-north-1), with MFA at every sign-in and phishing-resistant authenticators preferred. There are no IAM users or access keys anywhere. A prod `Operator` permission set has no data-plane PII read. Break-glass uses two hardware-MFA IAM users in the management account, with alarms on use (NFR-10).
8. **Each module owns its least-privilege Lambda roles.** A `QmathFunction` CDK construct grants only the module's own resources, matched by naming prefix `qmath-<env>-<module>-*`. A **per-module permissions boundary** and a restricted CloudFormation execution role (not `AdministratorAccess`) prevent cross-module grants and privilege escalation. Every service-to-service trust carries `aws:SourceAccount`/`aws:SourceArn` (NFR-06).
9. **CI/CD uses GitHub Actions OIDC** and stores no long-lived keys. Each account has a deploy role whose trust is pinned to `repo:<org>/qmath:environment:<env>`. The GitHub `prod` environment requires reviewers and deploys only from `main`. That review is the manual approval gate (NFR-11).
10. **No hosts, so no SSH.** Maintenance runs as **SSM Automation runbooks** and dedicated ops Lambdas, which only the Identity Center `QmathProdOperator` / `QmathProdAdmin` permission sets can run (MFA, 1-hour sessions). The Session Manager pattern is defined but not deployed until a VPC host exists (NFR-10).

## 2. Components

| Component | AWS service | Key configuration | Module/owner | SRS IDs |
|---|---|---|---|---|
| Student user pool `qmath-<env>-students` | Cognito user pool, **Essentials** | `UsernameAttributes=[email]` and `AutoVerifiedAttributes=[email]`. Self sign-up is on. Password policy: min 10, upper, lower, number, compromised-list check through the zxcvbn UI hint (no Plus). `MfaConfiguration=OPTIONAL` with TOTP, and `WebAuthnConfiguration RelyingPartyId=qmath.<tld>, UserVerification=preferred`. `AllowedFirstAuthFactors=[PASSWORD, WEB_AUTHN]`. `DeletionProtection=ACTIVE`. Account recovery is verified email only. Email is sent through SES (`DEVELOPER`) from `no-reply@qmath.<tld>` in eu-north-1. Standard `locale` attribute (en/sv). No custom attributes are needed; claims are trigger-sourced | auth-profile | FR-AUTH-01..04, C-04 |
| Student managed login | Cognito managed login **v2** + custom domain | `auth.qmath.<tld>`, using an ACM cert **in us-east-1**. Branding is localized en/sv | auth-profile | FR-AUTH-01..03 |
| Student SPA app client `student-spa` | Cognito app client | Public client with no secret. Flows: `code`+PKCE. Scopes: `openid email profile` plus `qmath.api/*` student scopes. Callback is `https://app.qmath.<tld>/auth/callback`; dev adds `http://localhost:5173/auth/callback` **in the dev pool only**. `ExplicitAuthFlows=[ALLOW_USER_AUTH, ALLOW_USER_SRP_AUTH]`. Refresh-token rotation is on, with a 30 s grace period. Token revocation is on. Access/ID tokens last 15 min; refresh tokens last 30 days. `PreventUserExistenceErrors=ENABLED`. Supported IdPs: COGNITO, Google, SignInWithApple, Microsoft | auth-profile | FR-AUTH-01..03, NFR-06 |
| Social and federated IdPs | Cognito IdPs | **Google** (social): `openid email profile`. **SignInWithApple**: Services ID, key in Secrets Manager, Apple private-relay sender registered for `qmath.<tld>`. **Microsoft** (OIDC): issuer `https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0` (`consumers`), scopes `openid email profile`. Attribute mapping email→email and name→name, plus `email_verified` where provided | auth-profile | FR-AUTH-02 |
| Resource server `qmath.api` | Cognito resource server | Scopes: `profile.rw`, `content.read`, `tutor.ask`, `exams.take`, `planner.rw`, `notifications.rw`, `gamification.read`, `billing.manage`, `analytics.ingest`. Reserved for later: `teacher.read`, `tenant.admin` | auth-profile | NFR-03, C-01 |
| Pre sign-up trigger `qmath-<env>-auth-presignup` | Lambda (Node 22, arm64, 128 MB) | Federated sign-up with an IdP-verified email that matches an existing native user calls `AdminLinkProviderForUser`. It links only when `email_verified=true` from Google or Apple; Microsoft personal accounts link only after a native email-code proof. It blocks disposable-email domains (list kept in the function) | auth-profile | FR-AUTH-02 |
| Post confirmation trigger `qmath-<env>-auth-postconfirm` | Lambda | Conditional `PutItem` writes the profile (`sub`, `aid=uuidv4`, `tenant=b2c`, `tier=free`, `roles=[student]`, `locale`). Then `PutEvents` `user.registered` | auth-profile | FR-AUTH-01, PRV-03 |
| Pre token generation V2 trigger `qmath-<env>-auth-pretoken` | Lambda, event version **V2_0** | `GetItem` on the claims read model, with a 200 ms SDK timeout. Adds `qm:tier`, `qm:tenant`, `qm:roles`, `qm:aid` to the ID and access tokens. `scopesToAdd`/`scopesToSuppress` act by role. On error it falls back to `tier=free, roles=[student]` and emits metric `ClaimsFallback` | auth-profile | FR-AI-02, C-01 |
| Account-deletion workflow `qmath-<env>-auth-deletion` | Step Functions Standard + Lambda | `DELETE /me` requires `auth_time` ≤ 5 min. It runs `AdminDisableUser` and `AdminUserGlobalSignOut`, then emits `account.deletion_requested`. A 7-day grace `Wait` (cancellable via support) follows. Then `AdminDeleteUser` and `account.deleted` | auth-profile | FR-AUTH-04, PRV-05 |
| Admin user pool `qmath-<env>-admins` | Cognito user pool, **Plus** | `AllowAdminCreateUserOnly=true`. `MfaConfiguration=ON` with TOTP. `WebAuthnConfiguration RelyingPartyId=admin.qmath.<tld>, UserVerification=required`, and the passkey-as-MFA factor setting (`MULTI_FACTOR_WITH_USER_VERIFICATION`, to be verified). `AllowedFirstAuthFactors=[PASSWORD, WEB_AUTHN]`. Password min 14. `AdvancedSecurityMode=ENFORCED`, with compromised-credentials block and adaptive MFA. `userAuthEvents` logs go to CloudWatch. `DeletionProtection=ACTIVE`. Invite-only, created by `admin` | admin | FR-ADM-01, FR-ADM-02, NFR-07 |
| Admin groups | Cognito groups | `admin` (precedence 1), `content-editor` (10), `support` (20). Optional later: `content-reviewer`, `finance`. No IAM roles are attached to groups, because no identity pool is used | admin | FR-ADM-02/03/07 |
| Admin managed login + client `admin-spa` | Cognito managed login v2, app client | Domain `login.admin.qmath.<tld>`. Public client with PKCE. Access/ID tokens last 15 min; refresh lasts 8 h with rotation on. Callback is only `https://admin.qmath.<tld>/auth/callback`. Scopes `openid` plus `qmath.admin/*` | admin | FR-ADM-01 |
| Admin pool WAF `qmath-<env>-admin-auth-acl` | AWS WAF (regional) on the admin user pool | IP-set allow (office plus admin VPN egress) and default block, plus the `AWSManagedRulesCommonRuleSet` rate rule. It covers managed login and the public Cognito APIs for the admin pool | admin / security | FR-ADM-01, NFR-06 |
| Student API authorizer | API GW HTTP API JWT authorizer | Issuer `https://cognito-idp.eu-north-1.amazonaws.com/<studentPoolId>`, audience `<student-spa client id>`, identity source `$request.header.Authorization`. Routes declare `authorizationScopes`. The access token is sent | each module (shared construct) | NFR-06, NFR-01 |
| Admin API authorizer | API GW **REST API** with `COGNITO_USER_POOLS` authorizer | Provider is the admin pool only. Resource policy uses `aws:SourceIp` = admin IP set. Method-level `AuthorizationScopes` = `qmath.admin/<area>`. Group checks run in Lambda | admin | FR-ADM-01..06 |
| Claims read model `qmath-<env>-auth-profile` | DynamoDB on-demand (data owned by auth-profile) | PK `USER#<sub>`, holding `tier`, `tenant`, `roles`, `aid`, `status`. Updated by consuming `subscription.changed` and `admin.user.role_changed` | auth-profile | FR-ADP-01, C-02 |
| Organization | AWS Organizations | OUs: `Security` (security account), `Workloads/Prod`, `Workloads/Dev`, `Suspended`. Policy types enabled: SCP, RCP, Tag policies | platform | NFR-11, C-08 |
| Workforce identity | IAM Identity Center (org instance, home region eu-north-1) | Identity Center directory as the identity source. MFA every sign-in; FIDO2/passkeys and authenticator apps; users without MFA must register at sign-in. Portal session 8 h | platform | NFR-10 |
| Permission sets | Identity Center | See §4.4 | platform | NFR-06, NFR-10 |
| Break-glass | IAM users in `management` | `breakglass-1` and `breakglass-2`, each with 2 FIDO2 hardware keys and no access keys. Inline policy allows only `sts:AssumeRole` to `OrganizationAccountAccessRole` | platform | NFR-10 |
| SCPs and RCP | Organizations | `scp-region-lock`, `scp-baseline-guardrails`, `scp-bedrock-eu-only`, `scp-prod-protect`, `rcp-data-perimeter` (§4.5) | platform | C-08, PRV-07, NFR-06 |
| GitHub OIDC trust | IAM OIDC provider plus roles in dev and prod | Provider `token.actions.githubusercontent.com` with `aud=sts.amazonaws.com`. Roles `qmath-gha-deploy` (per env) and `qmath-gha-diff` (dev only, PRs). Max session 1 h | platform | NFR-11 |
| CDK bootstrap | CloudFormation/CDK | Qualifier `qmath`. `--cloudformation-execution-policies arn:aws:iam::<acct>:policy/qmath-cfn-exec` (custom, not Admin). Bootstrapped in eu-north-1 and in us-east-1 (certificates only) | platform | NFR-11 |
| Module permissions boundaries | IAM managed policies | `qmath-boundary-<module>`: allows only resources matching the module's name prefix plus shared actions. Always denies `iam:*`, `organizations:*`, `sts:AssumeRole` outside the account, and non-EU regions | platform / each module | NFR-06, NFR-01 |
| Maintenance runbooks | SSM Automation documents plus ops Lambdas | `Qmath-ReplayDLQ`, `Qmath-ToggleMaintenance` (AppConfig), `Qmath-RestoreTablePITR`, `Qmath-RerunErasure`, `Qmath-RotateIdPSecret`, `Qmath-UnlockStudent`. Execution uses a per-runbook `AutomationAssumeRole` | platform | NFR-10, NFR-12 |
| IdP and client secrets | Secrets Manager | `qmath/<env>/idp/google`, `/apple-key`, `/microsoft`, resolved into CloudFormation by CDK `SecretValue.secretsManager` at deploy time. Encrypted with the AWS-managed key | auth-profile | NFR-06 |

## 3. Connections & flows

1. **Student sign-up (email):** SPA → `auth.qmath.<tld>/oauth2/authorize` (HTTPS, sync, PKCE) → managed login → Cognito sends a verification code through SES → user confirms → **Post Confirmation Lambda** (sync, invoked by Cognito; Lambda permission `SourceArn=userpool ARN`) → DynamoDB `auth-profile` conditional put → EventBridge `qmath-<env>-bus` `user.registered` (async).
2. **Federated sign-in (Google/Apple/Microsoft):** SPA → `/oauth2/authorize?identity_provider=Google` → IdP → Cognito `/oauth2/idpresponse` → **Pre sign-up** on first sign-in (link or create) → Post Confirmation → tokens. Everything runs over HTTPS. The Cognito↔IdP trust is the OIDC client secret (Google/Microsoft) or the signed client-secret JWT (Apple).
3. **Token issuance and refresh:** Cognito → **Pre Token Gen V2 Lambda** (sync, ≤5 s Cognito limit; target p99 < 100 ms) → DynamoDB `GetItem` → claims and scopes are injected. SPA → `/oauth2/token` (code+PKCE exchange; refresh with rotation) → tokens are kept in memory, with the refresh token in Amplify `cookieStorage` (Secure, SameSite=Strict).
4. **Student API call:** SPA → `api.qmath.<tld>/<module>/...` (HTTPS, sync, `Authorization: Bearer <access token>`) → HTTP API JWT authorizer (checks iss, client_id, exp, route scope) → module Lambda → `@qmath/authz` checks `qm:tier`/`qm:tenant` → 403 if they do not match.
5. **Tier change:** billing Lambda → EventBridge `subscription.changed` (async) → SQS `qmath-<env>-auth-subscription-changed` (DLQ) → auth Lambda updates `auth-profile.tier`. The SPA then forces a token refresh after the Stripe Checkout return. Worst-case staleness for other sessions is 15 min, which is the access-token TTL.
6. **Self-service deletion:** SPA → `DELETE /profile/me` (JWT, scope `qmath.api/profile.rw`; the Lambda requires `auth_time` within 5 min, otherwise 401 `reauth_required` and the SPA re-prompts through `prompt=login`) → Step Functions `auth-deletion` → Cognito `AdminDisableUser` + `AdminUserGlobalSignOut` → EventBridge `account.deletion_requested` (billing cancels Stripe; other modules mark the account) → wait 7 days → `AdminDeleteUser` → EventBridge `account.deleted` (all modules erase; analytics drops the `aid` mapping).
7. **Password reset:** managed login → `ForgotPassword` → SES code → `ConfirmForgotPassword`. Post Confirmation fires with `PostConfirmation_ConfirmForgotPassword`; the trigger ignores it (idempotent). The SPA calls `/oauth2/revoke` on other devices only if the user opts in. A global sign-out option sits in account settings.
8. **Admin sign-in:** admin browser (allowlisted IP) → CloudFront `admin.qmath.<tld>` (WAF IP set) → `login.admin.qmath.<tld>` (admin pool WAF IP set) → password plus TOTP, or a passkey with user verification → tokens with `cognito:groups`.
9. **Admin API call:** admin SPA → `admin-api.qmath.<tld>` REST API (resource policy IP allowlist → Cognito authorizer for the admin pool → method scope) → admin Lambda → `@qmath/authz` RBAC matrix (group → action) → **writes the audit record first** (S3 Object Lock bucket, owned by the security/observability domain) → performs the action. Student-pool operations (`AdminDisableUser`, `AdminGetUser`, `ListUsers`) use IAM on the student pool ARN only.
10. **Developer console/CLI access:** browser/CLI → Identity Center portal (eu-north-1) → MFA → permission set → STS `AssumeRoleWithSAML` (managed by Identity Center) into dev or prod (session 1–4 h).
11. **Break-glass:** an operator signs in as `breakglass-n` to the management console with a FIDO2 key → `sts:AssumeRole` `OrganizationAccountAccessRole` into prod. An EventBridge rule (us-east-1 and eu-north-1, management account) on `ConsoleLogin` / `AssumeRole` by breakglass users or root → SNS → email and SMS to all owners.
12. **CI/CD deploy:** GitHub Actions job (environment `dev` or `prod`) → OIDC JWT → `sts:AssumeRoleWithWebIdentity` `qmath-gha-deploy` → `sts:AssumeRole` CDK bootstrap roles `cdk-qmath-{deploy,file-publishing,image-publishing,lookup}-role-<acct>-<region>` → CloudFormation uses `cdk-qmath-cfn-exec-role` (policy `qmath-cfn-exec` plus a permissions-boundary condition).
13. **Maintenance runbook:** operator (Identity Center `QmathProdOperator`) → `ssm:StartAutomationExecution` on an allowed document ARN → SSM assumes `qmath-ssm-<runbook>-role` (trust `ssm.amazonaws.com`, SourceAccount/SourceArn) → acts on the target resources. Runs are logged in CloudTrail and SSM execution history.
14. **Service-to-service (examples):** Cognito → Lambda triggers (Lambda resource policy with `SourceArn`). EventBridge rule → SQS (queue policy `aws:SourceArn`=rule ARN). EventBridge Scheduler → Lambda (role `qmath-<env>-planner-scheduler-invoke`, trust `scheduler.amazonaws.com`). API Gateway → Lambda (permission `SourceArn=arn:aws:execute-api:eu-north-1:<acct>:<apiId>/*`). CloudFront OAC → S3 (bucket policy `AWS:SourceArn`=distribution). Cognito → SES (identity policy `aws:SourceArn`=user pool).

## 4. Security & IAM boundaries

### 4.1 Who can call what (application plane)
| Caller | Token issuer | Can reach | Cannot reach |
|---|---|---|---|
| Student (free/premium) | student pool | Student HTTP APIs, with scopes `profile.rw content.read tutor.ask exams.take planner.rw notifications.rw gamification.read billing.manage analytics.ingest` | Admin REST API (wrong issuer and IP policy), the admin pool domain (WAF), other users' data (sub-scoped keys) |
| Future teacher | student pool, `qm:roles` includes `teacher` | Above plus `teacher.read` (added by the pre-token trigger), restricted to `qm:tenant` | Students in other tenants |
| `support` | admin pool | Admin API: user search/view, suspend/unsuspend, view subscriptions, start GDPR export | Refunds above a threshold, feature flags, CMS publish, role changes |
| `content-editor` | admin pool | CMS create/edit/submit/publish. Four-eyes rule: the publisher is not the last editor (app check) | Users, billing, flags |
| `admin` | admin pool | Everything in the admin API, including refunds, GDPR erasure, feature flags/maintenance, and admin user invites | AWS console (that goes through Identity Center only) |
| Stripe | none (webhook) | `POST /billing/webhook`, authorized by checking the Stripe signature against `qmath/<env>/stripe/webhook-secret` | Anything else |
| Calendar clients | none | `GET /ical/<token>.ics`. The token is a 256-bit random value, stored SHA-256-hashed, revocable and read-only | Anything else |

Scope-to-route mapping (HTTP API `authorizationScopes`):

| Module | Example routes | Required scope | Claim checks in Lambda |
|---|---|---|---|
| auth-profile | `GET/PATCH/DELETE /profile/me` | `profile.rw` | `auth_time` for DELETE |
| content | `GET /content/courses/*` | `content.read` | `qm:tier` for premium lessons, `qm:tenant` |
| tutor | `POST /tutor/ask` | `tutor.ask` | `qm:tier` → quota profile (authoritative quota lives in the tutor table) |
| exams | `POST /exams/attempts`, `PUT /exams/attempts/{id}` | `exams.take` | `qm:tier`, ownership `sub` |
| planner | `/planner/*` | `planner.rw` | `sub` |
| notifications | `/notifications/*` | `notifications.rw` | `sub` |
| gamification | `GET /gamification/city` | `gamification.read` | `sub` |
| billing | `POST /billing/checkout`, `/billing/portal` | `billing.manage` | `sub` |
| analytics | `POST /analytics/events` | `analytics.ingest` | `qm:aid` only; `sub` is dropped before Firehose (PRV-03) |
| teacher (future) | `/teacher/*` | `teacher.read` | `qm:tenant`, `qm:roles` |

Notes:
- The JWT authorizer checks only signature, iss, aud/client_id, time and scopes. Every custom-claim check lives in the shared, unit-tested `@qmath/authz` middleware (Middy) that all modules use.
- Custom scopes appear only in tokens issued through the OAuth flow (managed login) or added by the pre-token V2 trigger. The SPA must use managed login, not direct SRP, or the trigger must always add the student scopes. **Decision: the trigger always sets the scopes, so both paths work.**
- Admin authorization combines groups (`cognito:groups`) with a static permission matrix in code (`admin-permissions.ts`), versioned and reviewed. Amazon Verified Permissions is a later option (ADR-IA-05).

### 4.2 Token, session and secret handling
- Students: access and ID tokens last 15 min, refresh tokens 30 days with rotation and revocation. Admins: 15 min and 8 h. `AdminUserGlobalSignOut` runs on suspend or delete. Already-issued access tokens stay valid until expiry (≤15 min), which is accepted. For immediate effect, module Lambdas check `status != SUSPENDED` in the profile only on high-risk writes (tutor and exam submit), using a cached read with a 60 s TTL.
- Public clients have no client secret. Implicit grant is disabled. Callback URLs are exact and HTTPS-only (localhost only in the dev pool).
- SPA headers (set by the CloudFront response-headers policy, networking domain): strict CSP (`script-src 'self'`, `connect-src` api/auth domains), HSTS, `frame-ancestors 'none'`, nosniff.
- IdP secrets, the Apple key and the Stripe secret live in Secrets Manager. No secret is in Git or in Lambda environment variables in plaintext. Runtime secrets are read through the Parameters and Secrets Lambda extension or the SDK, with a 5 min cache.
- Encryption: Cognito encrypts at rest (AWS-owned). DynamoDB `auth-profile` uses an AWS-owned key (a CMK only if the security domain mandates one, at USD 1/month). Step Functions logs exclude payload PII. CloudWatch log groups have 30-day retention. Lambda logs never print tokens (Powertools logger redaction of `authorization`, `id_token`, `refresh_token`).

### 4.3 AWS account structure
| Account | Purpose | Notable contents |
|---|---|---|
| `qmath-management` | Organizations, billing, Identity Center, SCPs/RCPs, break-glass users. **No workloads** | Budgets/CUR, org CloudTrail trail definition, break-glass alarm rule |
| `qmath-security` | Log archive and security tooling; delegated admin for GuardDuty, Security Hub, IAM Access Analyzer (external access only) and the CloudTrail org trail bucket | S3 `qmath-org-cloudtrail-<acct>` (Object Lock), and possibly the admin-audit replica |
| `qmath-dev` | Full dev stack | Dev Cognito pools (separate pools, so dev and prod users never mix) |
| `qmath-prod` | Production | Prod pools, data |

A separate security/log account is justified even on this budget. Accounts cost nothing, and the account adds only S3 storage. It keeps audit logs out of reach of prod admins (FR-ADM-02, NFR-07). Log archive and tooling are combined into one account to avoid operating a fifth. A separate CI/tooling account is not needed with GitHub OIDC.

### 4.4 Identity Center permission sets
| Permission set | Assigned to (group → account) | Policy | Session |
|---|---|---|---|
| `QmathAdministrator` | `devs` → dev; `owners` → prod and security | `AdministratorAccess` | dev 4 h; prod 1 h |
| `QmathDeveloper` | `devs` → dev | `PowerUserAccess` plus limited IAM (`iam:PassRole` on `qmath-*`, `iam:Get*`/`List*`) | 8 h |
| `QmathProdOperator` | `devs` (on call) → prod | `ViewOnlyAccess`, CloudWatch/Logs Insights/X-Ray read, `ssm:StartAutomationExecution` on `Qmath-*` documents, `appconfig:StartDeployment` on the maintenance profile, `sqs:StartMessageMoveTask` on DLQs. **Explicit deny** on `dynamodb:GetItem/Query/Scan/BatchGetItem`, `s3:GetObject` on data buckets, `secretsmanager:GetSecretValue`, `bedrock:Invoke*`, `cloudshell:*` | 2 h |
| `QmathProdReadOnly` | `devs` → prod | `ViewOnlyAccess` plus CloudWatch read (no data plane) | 4 h |
| `QmathBilling` | `owners` → management | `job-function/Billing` plus `ce:*` read | 4 h |
| `QmathSecurityAudit` | `owners` → security, prod | `SecurityAudit` plus log-bucket read in security | 2 h |

Every Identity Center user signs in with MFA. Owners are required to use FIDO2 security keys or passkeys. Group membership is reviewed quarterly. Identity Center sessions do not carry `aws:MultiFactorAuthPresent`, so MFA is enforced at Identity Center sign-in ("every time they sign in") and through short permission-set sessions, not through policy conditions.

**Break-glass procedure:**
1. Use it only when Identity Center or eu-north-1 is unavailable, or for a lockout.
2. Two people retrieve the credentials (password in a sealed vault entry plus a FIDO2 key held by a different owner).
3. Sign in to the management account and assume `OrganizationAccountAccessRole` into the target account.
4. The alarm fires automatically. Record the reason in the incident log.
5. Afterwards, rotate the password, review CloudTrail and file a post-incident note.
6. Test quarterly.

Member-account root: credentials are **deleted** through Organizations centralized root access management. Privileged root tasks run from management with `sts:AssumeRoot` and task policies. The management root has a hardware key and is unused.

### 4.5 SCPs and RCP (attached to the `Workloads` and `Security` OUs; the management account is not affected by SCPs)
`scp-region-lock` (illustrative; Bedrock invoke actions are exempted here and constrained separately by `scp-bedrock-eu-only`):
```json
{"Version":"2012-10-17","Statement":[
 {"Sid":"DenyOutsideEuNorth1AndUsEast1","Effect":"Deny",
  "NotAction":["iam:*","organizations:*","account:*","sts:*","sso:*","sso-directory:*","identitystore:*",
   "cloudfront:*","route53:*","route53domains:*","budgets:*","ce:*","cur:*","health:*","support:*",
   "trustedadvisor:*","billing:*","payments:*","tax:*","freetier:*","pricing:*","shield:*",
   "s3:ListAllMyBuckets","s3:GetBucketLocation","notifications:*","servicequotas:Get*",
   "bedrock:InvokeModel","bedrock:InvokeModelWithResponseStream","bedrock:Converse","bedrock:ConverseStream"],
  "Resource":"*",
  "Condition":{"StringNotEquals":{"aws:RequestedRegion":["eu-north-1","us-east-1"]},
               "ArnNotLike":{"aws:PrincipalArn":["arn:aws:iam::*:role/OrganizationAccountAccessRole"]}}},
 {"Sid":"UsEast1EdgeArtifactsOnly","Effect":"Deny",
  "NotAction":["acm:*","wafv2:*","cloudformation:*","ssm:GetParameter*","ssm:PutParameter",
   "s3:*","kms:*","cloudwatch:*","sns:*","events:*","iam:*","sts:*","cloudfront:*","route53:*",
   "budgets:*","ce:*","health:*","support:*","organizations:*","account:*"],
  "Resource":"*",
  "Condition":{"StringEquals":{"aws:RequestedRegion":"us-east-1"},
               "ArnNotLike":{"aws:PrincipalArn":["arn:aws:iam::*:role/OrganizationAccountAccessRole"]}}},
 {"Sid":"UsEast1NoDataStores","Effect":"Deny",
  "Action":["s3:PutObject","s3:CreateBucket"],
  "NotResource":["arn:aws:s3:::cdk-qmath-*","arn:aws:s3:::cdk-qmath-*/*"],
  "Condition":{"StringEquals":{"aws:RequestedRegion":"us-east-1"}}}
]}
```
Statement 1 blocks every region except eu-north-1 and us-east-1 for regional services. Statement 2 limits us-east-1 to edge artifacts: ACM certificates for CloudFront and the Cognito custom domains, CloudFront-scope WAF, the CDK bootstrap and certificate stacks, and the billing and break-glass alarm rules. Statement 3 stops S3 data from landing in us-east-1, except in CDK asset buckets. DynamoDB, Lambda and Bedrock are not in statement 2's NotAction list, so they are denied in us-east-1.

`scp-bedrock-eu-only`:
- Deny `bedrock:Invoke*`/`Converse*` when `aws:RequestedRegion` ∉ {eu-north-1, eu-central-1, eu-central-2, eu-west-1, eu-west-3, eu-south-1, eu-south-2}. These are the destination regions of the EU cross-region inference profile. AI/tutor must confirm the list for the selected model; UK `eu-west-2` is excluded.
- Deny `bedrock:Invoke*`/`Converse*` on `arn:aws:bedrock:*:*:inference-profile/global.*`, `us.*`, `apac.*`, `us-gov.*` (PRV-07).

`scp-baseline-guardrails`: deny the following.
- `organizations:LeaveOrganization`
- `iam:CreateUser`, `iam:CreateAccessKey`, `iam:CreateLoginProfile`
- Disabling or deleting CloudTrail, GuardDuty, Security Hub and Access Analyzer
- `s3:PutAccountPublicAccessBlock`
- `ec2:*Vpc*` peering/IGW creation (allowed only with tag `qmath:approved-network`)
- `lambda:CreateFunctionUrlConfig`/`UpdateFunctionUrlConfig` when `lambda:FunctionUrlAuthType`=`NONE`
- `kms:ScheduleKeyDeletion` (except `QmathAdministrator`)
- `iam:CreateOpenIDConnectProvider`/`UpdateRoleTrustPolicy` on `qmath-gha-*` (except `QmathAdministrator`)
- Modifying roles named `cdk-qmath-*` or `OrganizationAccountAccessRole`, except by the CFN execution role

`scp-prod-protect` (Prod OU): deny `cognito-idp:DeleteUserPool`, `cognito-idp:UpdateUserPool` with `DeletionProtection` off (via `cognito-idp:DeleteUserPool` deny), `dynamodb:DeleteTable`, `dynamodb:UpdateContinuousBackups` (disable PITR), `backup:DeleteBackupVault*`, `s3:DeleteBucket`, and `s3:PutBucketObjectLockConfiguration`, unless the principal is `OrganizationAccountAccessRole` (break-glass).

`rcp-data-perimeter` (S3, KMS, SQS, Secrets Manager, STS):
- Deny when `aws:PrincipalOrgID` ≠ `o-xxxx` **and** `aws:PrincipalIsAWSService` = false. Do not exempt Stripe or GitHub, which do not touch these resources.
- Deny when `aws:SecureTransport` = false.
- For the STS RCP, exempt `token.actions.githubusercontent.com` web identity, scoped through `sts:AssumeRoleWithWebIdentity`, so GitHub OIDC still works.

### 4.6 Per-module execution roles (CDK pattern)
- **Construct:** `QmathFunction extends NodejsFunction` (and `PythonFunction` for SymPy). It creates its own role `qmath-<env>-<module>-<fn>-role` with:
  - trust `lambda.amazonaws.com` and condition `aws:SourceAccount=<acct>` (validate in dev first)
  - logs scoped to its own log group ARN only (no `AWSLambdaBasicExecutionRole`, which uses a `*` resource)
  - X-Ray `PutTraceSegments` (which requires `*`)
  - **`PermissionsBoundary.of(moduleStack).apply(qmath-boundary-<module>)`**
- **Grants are made only through L2 `grant*`** on resources defined in the same module stack. Cross-stack references to another module's tables are forbidden. A **cdk-nag** rule pack plus a custom Aspect fails synth if a role policy references an ARN outside `qmath-<env>-<module>-*` or uses `Resource:"*"` with a mutating action (allow-list: X-Ray, `cloudwatch:PutMetricData` with a `cloudwatch:namespace` condition).
- **Boundary `qmath-boundary-<module>`:**
  - Allows `dynamodb:*`, `s3:*`, `sqs:*`, `states:*`, `scheduler:*`, `logs:*` on resources named `*qmath-<env>-<module>-*`
  - Allows `events:PutEvents` on the bus `qmath-<env>-bus` with condition `events:source` = `qmath.<module>`, so a module can only publish its own events
  - Allows `appconfig:GetLatestConfiguration`/`StartConfigurationSession`, `xray:*`, `cloudwatch:PutMetricData`, `kms:Decrypt` via `kms:ViaService`, and `secretsmanager:GetSecretValue` on `qmath/<env>/<module>/*`
  - Plus module extras (e.g. tutor: `bedrock:InvokeModel*`/`Converse*`/`ApplyGuardrail` on the EU inference-profile ARN, the regional foundation-model ARNs and the guardrail ARN)
  - Explicitly denies `iam:*`, `sts:AssumeRole`, `organizations:*` and `cognito-idp:*` (except the auth-profile and admin boundaries)
- **CFN execution policy `qmath-cfn-exec`:** broad service actions for the services used, but `iam:CreateRole`/`PutRolePolicy`/`AttachRolePolicy`/`PutRolePermissionsBoundary` only with the condition `iam:PermissionsBoundary` ∈ {`qmath-boundary-*`}, or for the explicitly allow-listed service roles (Scheduler, Firehose, SSM Automation, Backup, Step Functions), which also carry a boundary. It denies `iam:DeleteRolePermissionsBoundary`, `iam:CreateUser`, `iam:CreateAccessKey` and `organizations:*`. This blocks the 8 IAM privilege-escalation actions on unbounded roles.
- **`iam:PassRole`** is always scoped to specific role ARNs, with `iam:PassedToService` (for example, the planner Lambda may pass only `qmath-<env>-planner-scheduler-invoke` to `scheduler.amazonaws.com`).

Module role matrix (summary):

| Module | Role(s) | Key grants (scoped ARNs) |
|---|---|---|
| auth-profile | `postconfirm`, `pretoken`, `presignup`, `profile-api`, `deletion-sfn`, `sub-consumer` | `auth-profile` table (`GetItem` only for pretoken); `cognito-idp:AdminLinkProviderForUser`/`ListUsers` (presignup), `AdminDisableUser`/`AdminUserGlobalSignOut`/`AdminDeleteUser` (deletion) on the student pool ARN; PutEvents `qmath.auth` |
| content | `content-api`, `cms-api` | content table read (student), read-write (CMS); S3 `qmath-<env>-content-*` read or read-write; CloudFront `CreateInvalidation` on its distribution |
| tutor | `tutor-api`, `tutor-history-writer` | Bedrock EU inference profile/model ARNs plus guardrail; quota and spend tables; PutEvents `qmath.tutor` |
| exams | `exams-api`, `exams-sympy-grader`, `exams-ai-grader` | exams table; `sqs:SendMessage` to the AI grading queue; Bedrock (ai-grader only) |
| analytics | `analytics-ingest`, `analytics-glue-crawler` (service role) | `firehose:PutRecordBatch` on its stream; Glue role trust `glue.amazonaws.com` + SourceAccount/SourceArn crawler |
| planner | `planner-api`, `planner-ical`, `planner-scheduler-invoke` (service role) | planner table; `scheduler:CreateSchedule/DeleteSchedule` in group `qmath-<env>-planner`; PassRole as above |
| notifications | `notifications-sender` | `ses:SendEmail` on identity `qmath.<tld>` with `ses:FromAddress=no-reply@qmath.<tld>`; notifications table |
| gamification | `gamification-consumer`, `gamification-api` | gamification table |
| billing | `billing-webhook`, `billing-api` | billing table; secret `qmath/<env>/billing/*`; PutEvents `qmath.billing` |
| admin | `admin-api`, `admin-gdpr-sfn` | `cognito-idp:AdminGetUser`/`ListUsers`/`AdminDisableUser`/`AdminEnableUser`/`AdminUserGlobalSignOut` on the student pool; `Admin*` user management on the admin pool; `s3:PutObject` on the audit bucket (no delete); `appconfig:StartDeployment` on flag profiles; `states:StartExecution` on GDPR export/erasure; `lambda:InvokeFunction` on named internal billing refund functions |

**Service-role confused-deputy protection (mandatory):**

| Service role / resource policy | Principal | Condition |
|---|---|---|
| Scheduler → Lambda role | `scheduler.amazonaws.com` | `aws:SourceAccount=<acct>`, `aws:SourceArn=arn:aws:scheduler:eu-north-1:<acct>:schedule/qmath-<env>-planner/*` |
| Firehose delivery role | `firehose.amazonaws.com` | `aws:SourceAccount`, `aws:SourceArn` = the delivery stream ARN |
| Glue crawler role | `glue.amazonaws.com` | `aws:SourceAccount`, `aws:SourceArn` = crawler ARN |
| SSM Automation roles | `ssm.amazonaws.com` | `aws:SourceAccount`, `aws:SourceArn=arn:aws:ssm:eu-north-1:<acct>:automation-execution/*` |
| Step Functions roles | `states.amazonaws.com` | `aws:SourceAccount`, `aws:SourceArn` = state machine ARN |
| AWS Backup role | `backup.amazonaws.com` | `aws:SourceAccount` |
| Lambda permissions (Cognito triggers, API GW, EventBridge) | service principals | `SourceArn` (user pool / API / rule) plus `SourceAccount` (CDK `addPermission({sourceArn, sourceAccount})`) |
| SQS queue policies | `events.amazonaws.com` | `aws:SourceArn` = rule ARN |
| SES identity policy for Cognito | `cognito-idp.amazonaws.com` | `aws:SourceArn` = user pool ARN, `aws:SourceAccount` |
| S3 origin (CloudFront OAC) | `cloudfront.amazonaws.com` | `AWS:SourceArn` = distribution ARN |
| CloudTrail → org bucket | `cloudtrail.amazonaws.com` | `aws:SourceArn` = org trail ARN |

### 4.7 CI/CD deploy role (GitHub OIDC)
Trust for `qmath-gha-deploy` in prod:
```json
{"Effect":"Allow","Principal":{"Federated":"arn:aws:iam::<prod>:oidc-provider/token.actions.githubusercontent.com"},
 "Action":"sts:AssumeRoleWithWebIdentity",
 "Condition":{"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com",
   "token.actions.githubusercontent.com:sub":"repo:<org>/qmath:environment:prod"}}}
```
- Use a GitHub **custom OIDC `sub` template** that includes `repository_id` and `job_workflow_ref`, which pins the trust to a reusable deploy workflow on `main` and survives repo renames safely.
- Permissions: only `sts:AssumeRole` on `arn:aws:iam::<prod>:role/cdk-qmath-*-<prod>-{eu-north-1,us-east-1}`. Max session 1 h.
- The GitHub environment `prod` has required reviewers (≥1 owner, not the author), a deployment branch rule of `main` only, and a wait timer (optional). This is the manual approval gate between dev and prod.
- `qmath-gha-diff` (dev and prod, `sub=repo:<org>/qmath:pull_request`) may assume only `cdk-qmath-lookup-role` plus `cloudformation:Describe*`/`GetTemplate` for `cdk diff` on PRs.
- CodePipeline alternative: a V2 pipeline in prod or a tooling account, with `CodeConnections` and cross-account roles. Rejected for cost and the extra account; see ADR-IA-07.

### 4.8 Maintenance tooling access
- No EC2, no bastion, no SSH keys, no inbound ports. Maintenance means SSM Automation runbooks (versioned in the CDK `platform-ops` stack) plus small ops Lambdas invoked by runbooks.
- Access is only through Identity Center `QmathProdOperator` (non-destructive runbooks) or `QmathProdAdmin`/`QmathAdministrator` (destructive ones: PITR restore, erasure rerun). Both require MFA at sign-in and short sessions. Destructive runbooks include an `aws:approve` step that needs a second owner (two-person rule).
- **Future Session Manager pattern** (only if a VPC resource appears, e.g. Aurora):
  - SSM agent on a tiny ARM instance in a private subnet, with no SSH (port 22 closed)
  - `ssm:StartSession` only via Identity Center, with condition `ssm:resourceTag/qmath:ops=true`
  - session logs to S3 and CloudWatch, KMS-encrypted
  - **cost note:** it needs SSM interface endpoints (~USD 22/month for 3 endpoints) or NAT; it is not part of launch.
- The admin SPA covers business operations (suspend, refunds, GDPR, flags). AWS-level maintenance never runs through the admin SPA.

## 5. Data stores & events

Stores owned by identity/auth-profile:

| Store | Type | Contents | Retention |
|---|---|---|---|
| `qmath-<env>-students` | Cognito | email, email_verified, name, locale, federated identities, MFA/passkey registrations | Until deletion workflow |
| `qmath-<env>-admins` | Cognito | admin identities, groups, MFA | Until offboarding (disable within 24 h; delete after 90 d) |
| `qmath-<env>-auth-profile` | DynamoDB on-demand, PITR | `sub`, `aid`, `tenant`, `tier`, `roles`, `status`, `locale`, `createdAt`, `deletionRequestedAt` | Deleted on `account.deleted` |
| `qmath-<env>-auth-tenants` (empty at launch) | DynamoDB | `tenantId`, `idpName`, `idpIdentifiers` (email domains), `defaultRoles`, licence status | — |
| Cognito user export | S3 `qmath-<env>-auth-export` (SSE-S3, versioned, 35-day lifecycle) | Daily `ListUsers` export, run by a scheduled Lambda (no secrets or hashes), used for DR and re-invite | 35 days |

Events (EventBridge bus `qmath-<env>-bus`, source `qmath.auth`):

| Direction | detail-type | Payload (no PII beyond IDs) | Consumers |
|---|---|---|---|
| emits | `user.registered` | `sub`, `aid`, `tenant`, `locale`, `idp` | gamification (seed city), notifications (welcome), analytics (pseudonymous) |
| emits | `user.suspended` / `user.unsuspended` | `sub`, `reason code`, `actor` | all modules (cache invalidation), notifications |
| emits | `account.deletion_requested` | `sub`, `requestedAt`, `scheduledAt` | billing (cancel Stripe), notifications (confirmation email), planner (stop schedules) |
| emits | `account.deleted` | `sub`, `aid` | every module erases its data (PRV-05); analytics deletes the `aid` mapping |
| emits | `user.role_changed` | `sub`, `roles`, `tenant` | teacher module (future) |
| consumes | `subscription.changed` (source `qmath.billing`) | `sub`, `tier`, `status`, `periodEnd` | updates `auth-profile.tier` |
| consumes | `admin.user.suspend_requested` (source `qmath.admin`) | `sub`, `actor` | auth disables the user (alternative to direct admin IAM; see §11) |

## 6. Cost drivers

Assumptions: 1k registered and about 700 MAU at launch; 10k registered and about 7k MAU in year 3. 15% of students use Microsoft (OIDC-federated MAU). 10 admins. Prices are approximate eu-north-1 list prices; verify against the Cognito pricing page because plan pricing changed in 2024.

| Item | 1k students USD/mo | 10k students USD/mo | Notes |
|---|---|---|---|
| Cognito student pool, Essentials (direct + social MAU) | 0 | 0 (≤10k MAU free) → ~45 if 13k MAU | Essentials free tier is 10k MAU/account, then about USD 0.015/MAU |
| Cognito OIDC-federated MAU (Microsoft; later universities) | ~1 (105 MAU − 50 free) | ~15 (1,050 MAU) | About USD 0.015/MAU after 50 free. Institutional SSO grows this linearly: 10k SAML MAU ≈ 150 |
| Cognito admin pool, Plus | 0.20 | 0.20 | ~USD 0.02/MAU, no free tier |
| Dev pools (both) | 0 | 0 | Own free tier in the dev account |
| Lambda triggers (pretoken ~100 issuances per MAU/mo) + DynamoDB reads | <0.50 | ~2 | 70k → 700k invocations, 128 MB, ~20 ms |
| SES for Cognito emails | <0.50 | ~2 | Verification and reset codes |
| WAF on admin pool (1 web ACL + 2 rules) | ~7 | ~7 | Optional; could share the admin CloudFront web ACL only if the scope matched (it does not: CLOUDFRONT vs REGIONAL) |
| Secrets Manager (4 IdP/Apple secrets × 2 envs) | 3.20 | 3.20 | |
| Apple Developer Program | 8.25 | 8.25 | USD 99/yr, required for Sign in with Apple |
| Step Functions (deletion), Standard | <0.10 | <0.50 | Few executions |
| Organizations, Identity Center, IAM, SCP/RCP, OIDC provider | 0 | 0 | |
| SSM Automation | 0 | 0 | Within the free step allowance |
| IAM Access Analyzer (external access only) | 0 | 0 | Unused-access analyzer (~USD 0.20/role/mo × ~60 roles = USD 12) is **not** enabled |
| **Identity & Access total** | **~USD 20** | **~USD 40 (up to ~90 if MAU > 10k or with SSO tenants)** | About 7–10% of the launch budget |

## 7. Failure modes & resilience

| Failure | Blast radius | Mitigation |
|---|---|---|
| Pre-token Lambda error or timeout | **All sign-ins and refreshes** (Cognito fails the auth if the trigger fails) | Keep the function tiny (no VPC, 128 MB, arm64). 200 ms DynamoDB timeout with **fallback to `tier=free` claims** instead of throwing. Alarm on `Errors>0` and `ClaimsFallback>5/5min`. The trigger has its own alias so canary deployment can be used |
| Post-confirmation failure | User confirmed but no profile | Conditional put is idempotent. `GET /profile/me` lazily creates a missing profile and re-emits `user.registered` |
| `auth-profile` table unavailable | Tier claims fall back to free; premium users are temporarily degraded | PITR, on-demand. Fallback is lowest privilege |
| Cognito regional outage | No new sign-ins; existing access tokens work ≤15 min | Accepted under 99.5%. Status banner via AppConfig/static SPA |
| Accidental pool deletion | Total identity loss; password hashes are not exportable | `DeletionProtection=ACTIVE`, `scp-prod-protect`, CDK `RemovalPolicy.RETAIN`, and the daily user export to S3 for re-invite plus forced reset (RTO ≤1 working day) |
| IdP outage (Google/Apple/Microsoft) | Users of that IdP only | Users can set a native password via "forgot password" on a linked account; the status page says so |
| Microsoft multi-tenant issuer mismatch | Work/school accounts cannot sign in via `consumers` | Launch with personal accounts; add per-university Entra IdPs (§11) |
| Stale tier claim after downgrade | ≤15 min of premium access | Accepted; the tutor quota table is authoritative for AI spend |
| Leaked refresh token | Session hijack ≤30 days | Rotation detects reuse; the user can trigger global sign-out; CSP limits XSS |
| Admin credential phishing | Admin plane | Passkeys with UV, Plus adaptive auth and compromised-credential block, IP allowlist on pool, SPA and API, 8 h refresh, audit log |
| Identity Center outage or misconfiguration | No developer access | Break-glass users in management |
| GitHub OIDC compromise or repo takeover | Deploy into prod | Environment protection, `sub` pinned to environment and `repository_id`, a boundary-constrained CFN exec role, and CloudTrail alerts on `AssumeRoleWithWebIdentity` outside workflow hours (optional) |
| SCP misconfiguration blocks Bedrock EU profile | Tutor outage only (other modules unaffected, NFR-02) | Test the SCP in the dev OU first; keep the EU destination list in sync with the model's inference profile |

## 8. eu-north-1 availability notes

- **Cognito user pools, managed login v2, Essentials/Plus, passkeys, Lambda triggers V2 and WAF association** are available in eu-north-1 (confirm passkey-as-MFA, `FactorConfiguration=MULTI_FACTOR_WITH_USER_VERIFICATION`, at build time). If passkey-as-MFA is not available, admins use password + TOTP, with an optional passkey as the first factor plus TOTP as MFA.
- **Custom domains** for managed login need an **ACM certificate in us-east-1**, because Cognito fronts it with CloudFront. This is the reason for the us-east-1 exception in the SCP and for the CDK bootstrap in us-east-1.
- **Cognito email via SES:** SES is available in eu-north-1 and is configured in-region.
- **IAM Identity Center** is available in eu-north-1. Choose it as the home region at enablement, because changing it later means re-creating the instance.
- **Global services** (IAM, Organizations, CloudFront, Route 53, STS global endpoint, Budgets, Cost Explorer) are excluded from the region SCP. Use **regional STS endpoints** (`sts.eu-north-1.amazonaws.com`) in SDKs and GitHub Actions (`aws-region: eu-north-1`).
- **Root/console sign-in CloudTrail events** may land in us-east-1 or another region. The break-glass EventBridge rule is deployed in both us-east-1 and eu-north-1 in management, and the org trail is multi-region.
- **Amazon Verified Permissions** (not used at launch): check eu-north-1 availability before ADR-IA-05 is revisited. The fallback would be eu-central-1, but that would move authorization decision data out of region. Prefer in-code RBAC.

## 9. Diagram notes

**Groups/containers:**
- `AWS Organization` contains `management`, `security`, `dev` and `prod` accounts. Inside each workload account, show a `eu-north-1` region box and a small `us-east-1 (certs only)` box.
- Inside prod eu-north-1, draw two separate swim-lanes:
  - **Student identity plane:** Cognito `students` pool (Essentials), managed login `auth.qmath.<tld>`, triggers (presignup, postconfirm, pretoken), the `auth-profile` table and the deletion Step Functions.
  - **Admin identity plane:** Cognito `admins` pool (Plus), managed login `login.admin.qmath.<tld>`, WAF IP set, the admin REST API and groups (admin / content-editor / support).
- External IdPs box: Google, Apple, Microsoft (consumers), and *future* University SAML/OIDC IdPs (dashed).
- Developer access box: Identity Center (management, eu-north-1) → permission sets → dev/prod accounts; break-glass users (management) → `OrganizationAccountAccessRole` (dashed red).
- CI/CD box: GitHub Actions (environments dev, prod with approval) → OIDC → `qmath-gha-deploy` → `cdk-qmath-*` roles → CloudFormation.

**Edges:**
1. Student SPA → managed login (PKCE)
2. Managed login ↔ external IdPs
3. Cognito → triggers → `auth-profile`
4. Student SPA → HTTP APIs (JWT authorizer, label "issuer=students, scopes")
5. Admin SPA → admin REST API (label "issuer=admins, IP allowlist")
6. Billing → EventBridge `subscription.changed` → auth consumer → `auth-profile`
7. Auth → EventBridge `account.deleted` → all modules (fan-out)
8. Admin Lambda → Cognito students (suspend) and → audit S3 (Object Lock, security account replica)
9. Operator → SSM Automation runbooks → prod resources

Annotate the SCP/RCP set on the OU boxes, and draw an explicit "no path" X between the student pool and the admin API.

## 10. ADR candidates

| ID | Decision | Options considered | Recommendation | Rationale |
|---|---|---|---|---|
| ADR-IA-01 | Student pool feature plan | Lite; **Essentials**; Plus | Essentials | Passkeys, managed login v2 and access-token customization (V2 trigger) require Essentials+. 10k free MAU. Plus at ~USD 0.02/MAU without a free tier would cost USD 14–140/mo for threat protection; revisit at scale or after a credential-stuffing incident |
| ADR-IA-02 | Admin identity store | Same pool with an `admin` group; **separate Cognito pool**; Identity Center as the admin app IdP | Separate pool (Plus) | Hard isolation of issuer, domain and WAF (FR-ADM-01). Plus threat protection costs cents. Identity Center for business admins (support staff) mixes workforce AWS access with app roles |
| ADR-IA-03 | Where the tier/tenant claims come from | Cognito custom attributes updated by billing; **pre-token trigger reading the auth-owned read model**; no claims (lookup per request) | Pre-token V2 trigger | Custom attributes are immutable in schema and leak billing writes into Cognito. Per-request lookup adds latency to every module. The trigger gives claims at most 15 min stale, with fail-closed fallback |
| ADR-IA-04 | Admin API type | HTTP API + JWT (no WAF support); **REST API + Cognito authorizer + resource-policy IP allowlist**; HTTP API behind CloudFront + WAF | REST API | Native free IP restriction and method scopes; admin traffic is tiny, so the REST price difference is negligible |
| ADR-IA-05 | Fine-grained authorization | **In-code `@qmath/authz` + static RBAC matrix**; Amazon Verified Permissions (Cedar); Lambda authorizer | In-code now; AVP when teacher/tenant policies multiply | Zero cost and latency now. Cedar is attractive for tenant/teacher rules later; the claims design is already compatible |
| ADR-IA-06 | Account layout | 3 accounts (mgmt/dev/prod); **4 (+security)**; Control Tower landing zone (5+) | 4 accounts, no Control Tower | Audit logs out of prod admins' reach at ~0 cost. Control Tower drags in Config recorders and more accounts (USD 10–30/mo) with little value at this size |
| ADR-IA-07 | CI/CD credentials | **GitHub Actions OIDC**; CodePipeline V2 + CodeConnections; IAM user keys | GitHub OIDC | No long-lived keys, no pipeline or tooling-account cost, and native approval via environments. Coordinate with the CI/CD domain |
| ADR-IA-08 | Institutional SSO / multi-tenancy | **Same student pool + per-tenant IdPs + `qm:tenant` claim**; a pool per tenant; a separate institutional pool | Same pool | No redesign, and one issuer for all APIs. `idp_identifier` routing by email domain. Per-tenant pools multiply authorizers and clients |
| ADR-IA-09 | Microsoft sign-in | `common` endpoint (breaks issuer validation); **`consumers` at launch + per-university Entra IdPs later**; custom OIDC shim | `consumers` + per-tenant | Cognito validates a fixed `iss`; multi-tenant Entra issuers vary per tenant |
| ADR-IA-10 | Account deletion semantics | Immediate `DeleteUser` from the SPA; **disable + 7-day grace + orchestrated erase** | Grace + orchestration | Prevents orphaned data in 10 modules and lets billing cancel Stripe first. Still meets GDPR "without undue delay" (≤30 days) |

## 11. Interfaces with other domains / open risks

**Interfaces:**
- **API/Serverless domain:**
  - Use the shared `QmathHttpApi` construct with the student JWT authorizer (issuer and audience from SSM parameters `/qmath/<env>/auth/student-pool-id`, `/student-spa-client-id`).
  - Every route must declare a scope; `OPTIONS` stays unauthenticated for CORS.
  - The admin API is a REST API (ADR-IA-04).
  - Internal module-to-module sync calls, if any, use IAM auth (`AWS_IAM` routes) or direct `lambda:InvokeFunction` on named functions, never student JWTs.
- **Networking/edge:**
  - ACM certs in us-east-1 for `auth.qmath.<tld>` and `login.admin.qmath.<tld>`; Route 53 alias records to the Cognito CloudFront domains.
  - An admin IP set shared between the CloudFront WAF (scope CLOUDFRONT, us-east-1) and the admin-pool WAF (REGIONAL), because these are two IP-set resources.
  - CSP headers that allow `auth.` and `api.` origins.
- **Billing:** emits `subscription.changed` with `sub` and `tier`. The SPA should force a token refresh after checkout. On `account.deletion_requested`, billing cancels the Stripe subscription.
- **AI/Tutor:** the tutor quota table is authoritative; `qm:tier` only selects the quota profile. Confirm the EU inference-profile destination regions for the SCP. Use only `eu.` profile ARNs.
- **Data/analytics:** `qm:aid` is the only identifier in analytics. `account.deleted` must purge `aid` mappings. Tables should be ready to carry `tenantId` (prefix keys `T#<tenant>#U#<sub>` or a GSI) so the tenant claim can be enforced later without migrating data.
- **Security/observability:**
  - Admin audit bucket (Object Lock) with write-only access for the admin role.
  - CloudTrail org trail into the security account.
  - Break-glass and root-login alarms.
  - Cognito Plus `userAuthEvents` logs for the admin pool.
  - Alarms on pretoken `Errors` and `ClaimsFallback`.
- **CI/CD:** GitHub environments `dev` and `prod` with reviewers; OIDC roles per account; CDK qualifier `qmath`; bootstrap with the custom execution policy; cdk-nag in synth.
- **Notifications:** SES domain identity `qmath.<tld>` in eu-north-1 with an identity policy allowing the Cognito pools; registration with Apple's private email relay.
- **Admin domain:** admin Lambdas perform student-pool admin actions directly (IAM scoped to the pool ARN). Alternatively, emit `admin.user.suspend_requested` and let auth act; the direct path is chosen for synchronous UX. The audit record is written first.

**Open risks:**
1. **Passkey as MFA in the admin pool:** verify that `MULTI_FACTOR_WITH_USER_VERIFICATION` (passkey-satisfies-MFA) is available in eu-north-1. Otherwise admins use password + TOTP, with a passkey as an optional first factor still followed by TOTP.
2. **Microsoft work/school accounts:** many Swedish university students will try their university Microsoft account, which will not work through `consumers`. Product copy must say "personal Microsoft account". This is the main driver for institutional SSO.
3. **Cognito pricing and free-tier terms** (Essentials 10k free MAU; SAML/OIDC federated MAU pricing): verify on the pricing page before launch. Institutional SSO at scale is a meaningful per-MAU cost, which is input for licence pricing.
4. **Cognito has no password-hash export or backup.** Regional disaster or pool deletion requires re-invite and forced reset. Mitigated by deletion protection, SCP and daily export; the RTO of 1 working day holds.
5. **Pre-token trigger is a single point of failure for sign-in.** It must stay dependency-light. Fail-closed fallback is mandatory.
6. **Region-lock SCP complexity** (us-east-1 edge exceptions, Bedrock EU destinations): roll out to the Dev OU first and keep it under policy-as-code tests (IAM policy simulator in CI).
7. **Token storage in the browser:** cookie storage set by JS is still XSS-readable. A BFF with httpOnly cookies is deferred for cost; revisit if a pen test flags it.
8. **Admin IP allowlist** requires static egress (office or VPN). If the team is fully remote without a VPN, drop the IP restriction and rely on passkeys plus Plus adaptive auth. That is a conscious risk acceptance under FR-ADM-01.
