import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports ./exams (its package.json is outside this task).
import { createExamsApi } from '../../../../../packages/modules/dist/exams/index.js';
import { createWeakTopics } from '@qmath/modules/adaptive/weak-topics';
import { reportAdaptiveError } from '@qmath/modules/adaptive/ops';
import { httpSymbolicGrader } from '@qmath/modules/exams/symbolic';
import type { ExamsApi } from '../../../../../packages/modules/dist/exams/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: ExamsApi | undefined;

/** Built on first use so `next build` needs no database settings. */
export function examsApi(): ExamsApi {
  if (api) return api;
  const db = createModuleDb('exams');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  api = createExamsApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'exams', load: maintenanceSource(db, 'exams') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'exams') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    grader: httpSymbolicGrader({ url: process.env['GRADER_URL'] ?? '', secret: process.env['GRADER_SECRET'] ?? '' }),
    // On adaptive's own role: exams never reads the adaptive schema (README §4.3).
    weakTopics: createWeakTopics(createModuleDb('adaptive')).weakTopicIds,
    onError: reportAdaptiveError,
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    configured: () =>
      Boolean(
        process.env['EXAMS_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY'] && process.env['GRADER_URL'] && process.env['GRADER_SECRET'],
      ),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}

export { route };
