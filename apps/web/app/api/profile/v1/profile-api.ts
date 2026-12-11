import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { createIdempotencyRunner, MaintenanceChecker, problems } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
import { createProfileApi, type ProfileApi } from '@qmath/modules/profile';
import { errorFields, logJson } from '@qmath/server/next';
import { cookies } from 'next/headers';

let api: ProfileApi | undefined;

/** Built on first request: environment variables are read at run time, not at build. */
export function profileApi(): ProfileApi {
  if (api) return api;
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  if (!supabaseUrl) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not set');
  const db = createModuleDb('profile');
  api = createProfileApi({
    db,
    verify: createTokenVerifier({ supabaseUrl }),
    token: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') }),
    maintenance: new MaintenanceChecker({
      module: 'profile',
      load: maintenanceSource(db, 'profile'),
      onError: (error) => logJson({ level: 'warn', msg: 'maintenance lookup failed', module: 'profile', ...errorFields(error) }),
    }),
    // shortcut: no export bucket yet, so a READY export answers 503 until PRF-03 (GDPR orchestrator) adds signing.
    signExportUrl: async () => {
      throw problems.dependencyUnavailable();
    },
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}
