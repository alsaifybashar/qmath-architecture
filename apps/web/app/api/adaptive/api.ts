import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, pgIdempotencyStore } from '@qmath/modules';
import { adaptiveMaintenance, reportAdaptiveError } from '@qmath/modules/adaptive/ops';
import { createCoursePlan } from '@qmath/modules/content/course-plan';
import { createAnswerHistory } from '@qmath/modules/exams/answer-history';
// Relative path until @qmath/modules exports its adaptive module, as for content.
import { createAdaptiveApi } from '../../../../../packages/modules/dist/adaptive/index.js';
import type { AdaptiveApi } from '../../../../../packages/modules/dist/adaptive/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: AdaptiveApi | undefined;

function build(): AdaptiveApi {
  const db = createModuleDb('adaptive');
  // On exams' own role: adaptive never reads exams tables (README §4.3).
  const { answers, openMistakes } = createAnswerHistory(createModuleDb('exams'));
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  return createAdaptiveApi({
    db,
    maintenance: adaptiveMaintenance(db),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'adaptive') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    // On content's own role: adaptive never reads content tables (README §4.3).
    exerciseOrder: createCoursePlan(createModuleDb('content')).exerciseOrder,
    answers,
    openMistakes,
    onError: reportAdaptiveError,
    configured: () => Boolean(process.env['ADAPTIVE_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
}

/** Built on first use so `next build` needs no database settings. */
export function adaptiveApi(): AdaptiveApi {
  api ??= build();
  return api;
}

export { route };
