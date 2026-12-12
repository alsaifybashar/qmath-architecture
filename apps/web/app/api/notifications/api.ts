import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker, createIdempotencyRunner } from '@qmath/server';
import { createModuleDb, maintenanceSource, pgIdempotencyStore } from '@qmath/modules';
// Relative path until @qmath/modules exports ./notifications (its package.json is outside this task).
import { createNotificationsApi } from '../../../../../packages/modules/dist/notifications/index.js';
import type { NotificationsApi } from '../../../../../packages/modules/dist/notifications/index.js';
import { route } from '../../../../../packages/server/dist/next/index.js';

let api: NotificationsApi | undefined;

/** Built on first use so `next build` needs no database settings. */
export function notificationsApi(): NotificationsApi {
  if (api) return api;
  const db = createModuleDb('notifications');
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '';
  api = createNotificationsApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: maintenanceSource(db, 'notifications') }),
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'notifications') }),
    verifyToken: createTokenVerifier({ supabaseUrl }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
    configured: () => Boolean(process.env['NOTIFICATIONS_DATABASE_URL'] && supabaseUrl && process.env['SUPABASE_ANON_KEY']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return api;
}

export { route };
