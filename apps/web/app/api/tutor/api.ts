import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports its tutor module, as for content.
import { createTutorApi } from '../../../../../packages/modules/dist/tutor/index.js';
import type { TutorApi } from '../../../../../packages/modules/dist/tutor/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: TutorApi | undefined;

function build(): TutorApi {
  const db = createModuleDb('tutor');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  return createTutorApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'tutor', load: maintenanceSource(db, 'tutor') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'tutor') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    // No `ask` until the stream (TUT-05) plugs in: questions answer 503 TUTOR_UNAVAILABLE.
    configured: () => Boolean(process.env['TUTOR_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
}

/** Built on first use so `next build` needs no database settings. */
export function tutorApi(): TutorApi {
  api ??= build();
  return api;
}

export { route };
