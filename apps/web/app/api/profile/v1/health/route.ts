import { route } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { profileHealth } from '@qmath/modules/profile/ops';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

let health: ReturnType<typeof profileHealth> | undefined;

/** Postgres and configuration only (api.md §2.7). Built on first use so `next build` needs no database settings. */
export const GET = route(() => {
  health ??= profileHealth({
    db: createModuleDb('profile'),
    configured: () => Boolean(process.env['PROFILE_DATABASE_URL'] && process.env['NEXT_PUBLIC_SUPABASE_URL']),
    version: process.env['VERCEL_GIT_COMMIT_SHA'] ?? 'dev',
  });
  return health();
});
