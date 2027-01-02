import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, pgIdempotencyStore } from '@qmath/modules';
import { gamificationMaintenance } from '@qmath/modules/gamification/ops';
// Relative path until @qmath/modules exports ./gamification (its package.json is outside this task).
import { createGamificationApi } from '../../../../../packages/modules/dist/gamification/index.js';
import type { GamificationApi } from '../../../../../packages/modules/dist/gamification/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: GamificationApi | undefined;

/** Built on first use so `next build` needs no database settings. */
export function gamificationApi(): GamificationApi {
  if (api) return api;
  const db = createModuleDb('gamification');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  api = createGamificationApi({
    db,
    maintenance: gamificationMaintenance(db),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'gamification') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    configured: () => Boolean(process.env['GAMIFICATION_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    studyMap: process.env['GAMIFICATION_STUDY_MAP'] === 'on',
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}

export { route };
