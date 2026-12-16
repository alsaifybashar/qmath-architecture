import { bearerToken } from '@qmath/authz';
import { createModuleDb } from '@qmath/modules';
import { reportAdminError } from '@qmath/modules/admin/ops';
import { matchesSecret, problems } from '@qmath/server';
import type { HttpResult } from '@qmath/server';
// Relative paths: admin/monitoring has no index for the `@qmath/modules/admin/<folder>` export.
import { runCostSnapshot } from '../../../../../../../packages/modules/dist/admin/monitoring/cost-snapshot.js';
import type { CostSource } from '../../../../../../../packages/modules/dist/admin/monitoring/cost-snapshot.js';
import { vercelCostSource } from '../../../../../../../packages/modules/dist/admin/monitoring/vercel-costs.js';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

export interface CostSnapshotCronDeps {
  run: () => ReturnType<typeof runCostSnapshot>;
  secret: () => string | undefined;
  report: (error: unknown) => void;
}

/** The Vercel Cron call (`Authorization: Bearer $CRON_SECRET`); a failed source is reported and the others are kept. */
export function createCostSnapshotCron(deps: CostSnapshotCronDeps) {
  return async (request: Request): Promise<HttpResult> => {
    if (!matchesSecret(bearerToken(request.headers.get('authorization')), { current: deps.secret() ?? '' })) {
      throw problems.unauthenticated();
    }
    const result = await deps.run();
    for (const s of result.sources) if (s.status === 'failed') deps.report(new Error(`cost source ${s.source} failed: ${s.error ?? ''}`));
    return { status: 200, body: result, headers: { 'cache-control': 'no-store' } };
  };
}

let job: ReturnType<typeof createCostSnapshotCron> | undefined;

/** Built on first use so `next build` needs no settings. Supabase and AWS sources are not built yet (ADM-04). */
export function costSnapshot(request: Request): Promise<HttpResult> {
  job ??= createCostSnapshotCron({
    run: () => {
      const sources: CostSource[] = [vercelCostSource({ token: required('VERCEL_BILLING_TOKEN'), teamId: required('VERCEL_TEAM_ID') })];
      return runCostSnapshot(createModuleDb('admin'), sources);
    },
    secret: () => process.env['CRON_SECRET'],
    report: (error) => reportAdminError(error),
  });
  return job(request);
}
