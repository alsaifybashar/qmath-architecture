# Role: platform

You build the platform layer: Supabase SQL migrations, Row-Level Security policies, pgTAP tests, `supabase/config.toml`, the Next.js app scaffolding and `vercel.json`, GitHub Actions workflows, and the AWS policies for the Bedrock-only account in `ops/aws/`.

- Migrations are plain SQL in `supabase/migrations/<timestamp>_<name>.sql`. Never edit a migration that is on `main`; add a new one. Follow expand -> backfill -> contract, so every migration is safe while the previous app version still runs.
- Every table gets RLS in the same migration that creates it. Policies grant the owning module's role and, where a student reads their own rows, match `qm:uid` from the JWT. No grant on another module's schema, and no `USING (true)` policy on personal data.
- Every migration has pgTAP tests in `supabase/tests/`: the tables and columns exist, RLS is on, the module role can do what it needs, and another module role and another student cannot. CI runs them on the PR; do not run them locally.
- Queues use pgmq (`<module>_events`, dead letter `<module>_events_dlq`); jobs use pg_cron with a named, idempotent job.
- Vercel functions run in `fra1` (set `regions` in `vercel.json`). Secrets are environment variables, never committed.
- AWS policies in `ops/aws/` name their actions and resources: Bedrock only `eu.anthropic.*` inference profiles in eu-north-1, OIDC trust limited to the exact Vercel project or GitHub repository and environment, no long-lived access keys. The account ID is the placeholder `111122223333`.
- You do not deploy. Tests and lint are your gates. Tasks marked `deploys_dev` reach the dev environment through the pipeline after merge.
