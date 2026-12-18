import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports its content module (see .factory/notes.md).
import { createContentApi, usableEntitlementKey } from '../../../../../packages/modules/dist/content/index.js';
import type { ContentApi } from '../../../../../packages/modules/dist/content/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';
import { premiumReadTokenProblem } from '@qmath/modules/content/premium-access';
import { entitlementKeys } from '../../content/v1/premium';

let api: ContentApi | undefined;

function build(): ContentApi {
  const db = createModuleDb('content');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  const verifyToken = createTokenVerifier({ supabaseUrl });
  return createContentApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'content', load: maintenanceSource(db, 'content') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'content') }),
    verifyToken,
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    entitlementKeys,
    configured: () =>
      Boolean(process.env['CONTENT_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']) &&
      entitlementKeys().length > 0 &&
      entitlementKeys().every(usableEntitlementKey) &&
      premiumReadTokenProblem(process.env['CONTENT_PREMIUM_READ_TOKEN'], Date.now()) === undefined,
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
}

/** Built on first use so `next build` needs no database settings. */
export function contentApi(): ContentApi {
  api ??= build();
  return api;
}

export { route };
