import { refreshSession } from '@qmath/authz';
import { NextResponse } from 'next/server';
import { createPlaneMiddleware } from '../../packages/server/dist/next/index.js';
import { LOCALE_HEADER } from './i18n/config';
import { localeRedirectPath, requestLocale } from './i18n/routing';

// Relative path until @qmath/server exports `./next` (see .factory/notes.md).
export const middleware = createPlaneMiddleware({
  plane: 'web',
  forward: (headers) => NextResponse.next({ request: { headers } }),
  // No maintenanceSource here: each module's route handlers check its own maintenance_state copy, kept from
  // config.deployed events (README §4.5, api.md §2.6).
  intercept: (request) => {
    const url = new URL(request.url);
    const target = localeRedirectPath(url.pathname, url.search, request.headers.get('accept-language'));
    if (target === undefined) return undefined;
    return new Response(null, { status: 307, headers: { location: new URL(target, url).toString(), vary: 'Accept-Language' } });
  },
  requestHeaders: (request) => ({ [LOCALE_HEADER]: requestLocale(new URL(request.url).pathname) }),
  session: refreshSession,
  supabaseUrl: process.env['NEXT_PUBLIC_SUPABASE_URL'],
  reportOnly: process.env['QMATH_CSP_REPORT_ONLY'] === 'true',
  development: process.env.NODE_ENV === 'development',
});

// Public lesson bundles, config JSON and framework assets skip the middleware: lessons must render with every backend
// down. Premium bundles (/content/v1/premium/*) still pass through it for the entitlement check (README §5.2).
export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/|content/(?!v1/premium/)|config/|favicon\\.ico|health\\.json|robots\\.txt).*)'],
};
