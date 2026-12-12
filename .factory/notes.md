# ADM-04 notes: work outside the owned paths

ADM-04 owns only `packages/modules/src/admin/monitoring/**`. The pieces below are needed before the daily `cost-snapshot` job (README §7, 07:00) runs in an environment.

1. **Trigger.** An internal job route (`POST /api/internal/jobs/cost-snapshot` per api.md, or the admin app's cron route that ADM-03 adds) calls `runCostSnapshot(createModuleDb('admin'), sources)`. It should log each `sources[]` outcome and alert when any is `failed`.
2. **Export.** `runCostSnapshot`, `vercelCostSource` and the `CostSource` type need exporting from `packages/modules/src/admin/index.ts`, which ADM-02 owns.
3. **Vercel.** The route builds `vercelCostSource({ token, teamId })` from environment variables (suggested names: `VERCEL_BILLING_TOKEN`, `VERCEL_TEAM_ID`). The token needs billing read access for the team.
4. **AWS Bedrock.** Cost Explorer `GetCostAndUsage` (filter `SERVICE = Amazon Bedrock`, `DAILY`, `UnblendedCost`) needs `@aws-sdk/client-cost-explorer` in `packages/modules/package.json`. That file is outside the owned paths. It also needs `ce:GetCostAndUsage` on the Vercel OIDC role in `ops/aws/`. The source then implements `CostSource` with `name: 'bedrock'`.
5. **Supabase.** The Management API has no billing or cost endpoint. Until there is one, the Supabase line stays absent: the view shows no Supabase total, and nothing fails. A fixed plan amount from an env var would be a product decision, not code.
6. **Health aggregation.** This already exists in `admin/domain/health.ts` (ADM-02): per-source failure isolation and a 5-minute cache. Its sources are `HealthPorts` implemented by the owning modules and platform jobs, never by reading their schemas.
7. **Circuit breaker (CLAUDE.md §2.10).** For a once-a-day call the breaker is the run itself: bounded attempts, no retry on a permanent failure (4xx, bad format), and nothing carried over between runs. If reviewers want a breaker that persists across runs, the trigger route can skip a source whose last run failed, using `admin.jobs`.
