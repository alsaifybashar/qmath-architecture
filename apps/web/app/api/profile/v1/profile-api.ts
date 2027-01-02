import { bearerToken, createFactorCheck, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { createIdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
import { createProfileApi, type ProfileApi } from '@qmath/modules/profile';
import { archiveKey, s3ExportStore } from '@qmath/modules/profile/gdpr-orchestrator';
import { errorFields, logJson } from '@qmath/server/next';
import { cookies } from 'next/headers';

let api: ProfileApi | undefined;

/** Built on first request: environment variables are read at run time, not at build. */
export function profileApi(): ProfileApi {
  if (api) return api;
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  if (!supabaseUrl) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not set');
  const db = createModuleDb('profile');
  const exports = s3ExportStore();
  api = createProfileApi({
    db,
    verify: createTokenVerifier({ supabaseUrl }),
    token: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    hasVerifiedFactor: createFactorCheck(),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'profile') }),
    maintenance: new MaintenanceChecker({
      module: 'profile',
      load: maintenanceSource(db, 'profile'),
      onError: (error) => logJson({ level: 'warn', msg: 'maintenance lookup failed', module: 'profile', ...errorFields(error) }),
    }),
    // getExport signs only a READY, unexpired tracker it found under the caller's RLS (qm:uid), so the key is theirs.
    signExportUrl: (_userId, exportRequestId, ttlSec) => exports.sign(archiveKey(exportRequestId), ttlSec),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}
