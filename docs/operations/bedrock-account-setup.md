# Bedrock account setup

> One AWS account holds Qmath's AWS footprint: Bedrock EU inference, the off-site backup bucket and the audit Object Lock bucket, all in `eu-north-1` ([ADR-0043](../architecture/adr/ADR-0043-managed-platform-vercel-supabase.md), [architecture README](../architecture/README.md) §4.1, §10, §12.2). Nothing else runs there. Policies are in [`ops/aws/`](../../ops/aws/). Replace `<BEDROCK_ACCOUNT_ID>` and `<VERCEL_TEAM_SLUG>` before use; account IDs are not committed outside these placeholders.

## 1. Account

1. Use a dedicated account (one of the existing, unused Qmath accounts, or a new one). Root user: hardware MFA, no access keys, contact details set.
2. Human access through IAM Identity Center (or one IAM user per person) with MFA, permission sets `Admin` (break-glass) and `ReadOnly`.
3. If the account is in an AWS Organization, attach [`scp-bedrock-eu-only.json`](../../ops/aws/scp-bedrock-eu-only.json): it denies Bedrock calls outside `eu.` inference profiles and long-lived Bedrock API keys. Add a region-deny SCP that allows only `eu-north-1` (and `us-east-1` for global services such as IAM). If the account is standalone, the role policy in §3 is the only guard; record that in the DPIA.
4. Turn on CloudTrail (management events, one trail, bucket in `eu-north-1`), and keep Bedrock model invocation logging **off** in prod (ADR-0016).
5. Budgets: a monthly budget on Bedrock at 1.1 × the AI cap (USD 132 at launch) with email alerts at 80 % and 100 %, plus a total-account budget (README §13.2).

## 2. Bedrock models

1. In the Bedrock console in `eu-north-1`, request access to the Anthropic Claude Haiku 5.5 and Sonnet 5.5 models and Amazon Nova Micro (submit the Anthropic use-case form once).
2. Confirm the system-defined inference profiles exist: `eu.anthropic.claude-haiku-5-5-*`, `eu.anthropic.claude-sonnet-5-5-*`, `eu.amazon.nova-micro-*` (`aws bedrock list-inference-profiles --region eu-north-1`). Use only the `eu.` IDs in code.
3. Request TPM/RPM quota for each profile sized per route before launch (ADR-0035 method; README §8).
4. Create the input guardrail `qmath-tutor-input` (ADR-0016) if the tutor uses Bedrock Guardrails rather than the local scrub.

## 3. Runtime access from Vercel (OIDC, no long-lived keys)

1. In Vercel → Team Settings → Security → **OIDC Federation**, use the **Team** issuer mode. The issuer is `https://oidc.vercel.com/<VERCEL_TEAM_SLUG>` and the audience is `https://vercel.com/<VERCEL_TEAM_SLUG>`.
2. In IAM, add an OpenID Connect identity provider with that issuer URL and audience.
3. Create the role `qmath-prod-vercel-runtime`:
   - trust policy: [`vercel-oidc-trust-prod-web.json`](../../ops/aws/vercel-oidc-trust-prod-web.json) and [`vercel-oidc-trust-prod-admin.json`](../../ops/aws/vercel-oidc-trust-prod-admin.json) (the `qmath-web-prod` and `qmath-admin-prod` projects, `production` environment only; ADR-0052);
   - permissions: [`bedrock-invoke-eu.json`](../../ops/aws/bedrock-invoke-eu.json) plus the S3 statement in §4;
   - maximum session duration 1 h.
4. Create `qmath-dev-vercel-runtime` with the same permissions and the trust policy [`vercel-oidc-trust-dev-web.json`](../../ops/aws/vercel-oidc-trust-dev-web.json) (previews of `qmath-web` only), and attach a dev Budgets cap of USD 15/month.
5. Set the Vercel environment variables `AWS_ROLE_ARN` (per environment) and `AWS_REGION=eu-north-1`. In code, use `awsCredentialsProvider({ roleArn })` from `@vercel/functions/oidc` with the AWS SDK `BedrockRuntimeClient`. Only the tutor module creates that client (ADR-0015).
6. Test: from a preview deployment, call `ConverseStream` on the Haiku `eu.` profile; then confirm that a `us.` or `global.` profile ID is denied.

## 4. Buckets

| Bucket | Purpose | Settings |
|---|---|---|
| `qmath-prod-offsite` | Nightly `pg_dump` and Storage sync (README §12.2) | `eu-north-1`, SSE-S3 or SSE-KMS, versioning, Block Public Access, lifecycle: expire after 35 days |
| `qmath-prod-audit` | Admin audit copy (`audit/`) and the erasure ledger (`erasure-ledger/`) | `eu-north-1`, Object Lock **COMPLIANCE**, default retention 2 years for `audit/`; the orchestrator sets ≈ 100 days per object for `erasure-ledger/`; Block Public Access |

The runtime role gets only `s3:PutObject` on `qmath-prod-audit/audit/*` and `qmath-prod-audit/erasure-ledger/*`, plus read access to `erasure-ledger/` for RB-05 (statements to add to the role):

```json
{
  "Sid": "AuditAndLedgerWriteOnly",
  "Effect": "Allow",
  "Action": ["s3:PutObject", "s3:PutObjectRetention"],
  "Resource": [
    "arn:aws:s3:::qmath-prod-audit/audit/*",
    "arn:aws:s3:::qmath-prod-audit/erasure-ledger/*"
  ]
},
{
  "Sid": "LedgerReadForReplay",
  "Effect": "Allow",
  "Action": "s3:GetObject",
  "Resource": "arn:aws:s3:::qmath-prod-audit/erasure-ledger/*"
},
{
  "Sid": "LedgerList",
  "Effect": "Allow",
  "Action": "s3:ListBucket",
  "Resource": "arn:aws:s3:::qmath-prod-audit",
  "Condition": { "StringLike": { "s3:prefix": "erasure-ledger/*" } }
}
```

The off-site backup (`.github/workflows/db-backup.yml`) runs under a separate role `qmath-gh-offsite-backup`: trust `ops/aws/github-db-backup-trust.json` (that workflow on `main`, GitHub environments `prod-backup` and `dev-backup` only), permission `ops/aws/offsite-backup-write.json` (`s3:PutObject` on `qmath-prod-offsite/pg_dump/*`). Create both environments in the repository settings with **no required reviewers** (the nightly run is unattended) and deployment branches limited to `main`. Store `PROD_DATABASE_URL` in `prod-backup` only, as the URL of a read-only dump role, not `postgres`. Create the role in each project's SQL editor, with a SCRAM verifier so the plain password never appears in SQL:

```sql
create role qm_backup_login login bypassrls password 'SCRAM-SHA-256$4096:...';
alter role qm_backup_login set default_transaction_read_only = on;
grant pg_read_all_data to qm_backup_login;
```

The URL is `postgresql://qm_backup_login.<project ref>:<password>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres` (session pooler). After a password change, the pooler can refuse the new one for about a minute. GitHub sends an OIDC subject with the owner and repository IDs, so a renamed or transferred repository needs new trust policies.

## 5. CI access for the AI golden set

1. Add the GitHub OIDC provider `token.actions.githubusercontent.com` (audience `sts.amazonaws.com`).
2. Create `qmath-gh-ai-eval` with trust [`github-ai-eval-trust.json`](../../ops/aws/github-ai-eval-trust.json) (jobs in the `ai-eval` GitHub environment of this repository) and permissions [`bedrock-invoke-eu.json`](../../ops/aws/bedrock-invoke-eu.json). Budgets: include it in the dev cap.
3. The `ai-golden-set` job uses `aws-actions/configure-aws-credentials` with `role-to-assume`; it runs only when prompts or model IDs change.

## 6. Checks before launch (PLT-06)

- [ ] `eu.` profiles answer from `eu-north-1`; `us.`/`global.` IDs are denied.
- [ ] No IAM user access keys exist in the account (`aws iam list-access-keys` per user is empty).
- [ ] Invocation logging is off; CloudTrail is on.
- [ ] Budgets alerts reach the owner's email and phone.
- [ ] Object Lock retention is set on both prefixes and a test object cannot be deleted.
- [ ] The DPIA records EU cross-region inference and the account's subprocessor role.
