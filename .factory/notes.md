## PLT-06 notes (ops/aws)

- `docs/operations/bedrock-account-setup.md` is now stale (outside my paths): `vercel-oidc-trust.json` was split into
  `vercel-oidc-trust-prod-web.json`, `-prod-admin.json` and `-dev-web.json`, with roles `qmath-prod-web-runtime`,
  `qmath-prod-admin-runtime` and `qmath-dev-web-runtime` (one per Vercel project and environment). Only the web role gets
  Bedrock (ADR-0015); the admin role gets only the audit/ledger S3 statements; dev gets no S3 access (the audit bucket is prod).
  The off-site backup role is `qmath-gh-offsite-backup` with `github-db-backup-trust.json` + `offsite-backup-write.json`
  (the doc's "follow-up for PLT-08" is done here). `ops/aws/setup.sh` is the idempotent entry point; the doc should link it.
- Decisions for the PO/reviewer: (1) Nova Micro (`eu.amazon.nova-micro-*`) stays allowed next to `eu.anthropic.*` because
  the ADR-0014 router needs it; drop it if the classifier moves elsewhere. (2) `foundation-model` ARNs list the six EU
  destination regions explicitly (ADR-0002) instead of `eu-*`, still gated on an `eu.` profile ARN condition.
  (3) The total-account budget (USD 150) is my estimate; the Bedrock budget is the documented 1.1 x USD 120 cap.
- Not done: the dev USD 15 cap (needs cost-allocation tags on the dev inference profiles) and phone/SNS alerts; the
  Bedrock budget filters on service "Amazon Bedrock" only, so Anthropic models billed through "Claude ... (Amazon Bedrock
  Edition)" services may need those service names added once visible in Cost Explorer.
- `node --test ops/aws/test` works on Node 22 only because `ops/aws/test/index.js` imports the test files (directories are not expanded).
- Object Lock COMPLIANCE default retention is applied only with `QMATH_CONFIRM_OBJECT_LOCK=yes` (irreversible). SCPs are applied only with `QMATH_SCP_TARGET_ID`.
