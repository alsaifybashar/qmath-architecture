import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports its planner module, as for content.
import { createPlannerApi } from '../../../../../packages/modules/dist/planner/index.js';
import type { PlannerApi } from '../../../../../packages/modules/dist/planner/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: PlannerApi | undefined;

function build(): PlannerApi {
  const db = createModuleDb('planner');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  return createPlannerApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'planner', load: maintenanceSource(db, 'planner') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'planner') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    configured: () => Boolean(process.env['PLANNER_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
}

/** Built on first use so `next build` needs no database settings. */
export function plannerApi(): PlannerApi {
  api ??= build();
  return api;
}

export { route };
