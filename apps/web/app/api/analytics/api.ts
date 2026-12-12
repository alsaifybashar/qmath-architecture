import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createLogger, createMetrics, logMetricSink } from '@qmath/server/obs';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports its analytics module, as for tutor.
import { createAnalyticsApi } from '../../../../../packages/modules/dist/analytics/index.js';
import type { AnalyticsApi } from '../../../../../packages/modules/dist/analytics/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: AnalyticsApi | undefined;

function build(): AnalyticsApi {
  const db = createModuleDb('analytics');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  const logger = createLogger({ service: 'web', module: 'analytics' });
  return createAnalyticsApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'analytics', load: maintenanceSource(db, 'analytics') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'analytics') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    metrics: createMetrics({ sink: logMetricSink(logger), logger }),
    logger,
    configured: () => Boolean(process.env['ANALYTICS_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
}

/** Built on first use so `next build` needs no database settings. */
export function analyticsApi(): AnalyticsApi {
  api ??= build();
  return api;
}

export { route };
