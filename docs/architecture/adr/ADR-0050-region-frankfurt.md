# ADR-0050: Supabase in eu-central-1 (Frankfurt) and Vercel functions in fra1

- **Status:** Accepted (2026-12-19). Decided by the project owner *(PO)*. Supersedes the region part of [ADR-0043](ADR-0043-managed-platform-vercel-supabase.md): Supabase in `eu-north-1`, Vercel functions and the SymPy grader in `arn1`, and the "Supabase Stockholm risk". The rest of ADR-0043 is unchanged.
- **Sources:** SRS C-08, C-09; README §2, §3.3, §12.2, §12.4, §16 Q12 and Q16; ADR-0043; [`platform-setup.md`](../../operations/platform-setup.md) §1–§2.

## Context
- ADR-0043 put Supabase in `eu-north-1` (Stockholm) and pinned Vercel functions to `arn1` (Stockholm). It named `eu-central-1` (Frankfurt) as the fallback if Supabase could not provision in Stockholm, with PO approval (C-09).
- The Supabase project `qmath-dev` was created in `eu-central-1`. Stockholm was not used.
- Functions in `arn1` would cross from Stockholm to Frankfurt on every database call.

## Decision
- **Supabase:** `qmath-dev` and `qmath-prod` are in `eu-central-1` (Frankfurt) *(PO)*. A scratch project for a restore uses the same region.
- **Vercel:** the functions of all three projects (`qmath-web`, `qmath-admin`, `qmath-grader`) are pinned to `fra1` (Frankfurt) in each `vercel.json`, next to the database *(PO)*. Only static, non-personal assets are served from Vercel's global CDN, as before.
- **AWS unchanged:** the one AWS account stays in `eu-north-1`. It holds Bedrock, called only through `eu.` inference profiles (ADR-0002, ADR-0014), the off-site backup bucket and the audit copy.
- **EU only, unchanged:** student data is stored and processed in the EU. The SRS C-08 and C-09 region text becomes `eu-central-1` (Frankfurt) *(PO)*.

## Alternatives
- **Keep functions in `arn1`.** Every database call would cross regions. Rejected.
- **Recreate `qmath-dev` in Stockholm.** Not done: Frankfurt meets the same EU-only rule, and dev already runs there.
- **Move the AWS account to `eu-central-1`.** Not needed: the Bedrock rules do not depend on where the database is, and `ops/aws/` is already set up for `eu-north-1`.

## Consequences
- The nightly off-site dump is in S3 `eu-north-1`, a different EU region from the database. This is accepted, and a Frankfurt outage no longer reaches the off-site copy (README §12.2, §16 Q12).
- RB-11 (Supabase region outage) watches `eu-central-1`. Its fallback is another EU region, still with PO approval.
- The Supabase Storage S3 clients default to region `eu-central-1`. The Semgrep rule `qmath-non-eu-region-literal` allows `eu-central-1` (Supabase) and `eu-north-1` (the AWS account).
- The function region is also checked in each Vercel project's settings (platform-setup §2 step 3).
