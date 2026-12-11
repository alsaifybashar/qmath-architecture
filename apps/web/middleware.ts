import { NextResponse } from 'next/server';
import { createPlaneMiddleware, postgrestMaintenanceSource } from '../../packages/server/dist/next/index.js';
import { LOCALE_HEADER } from './i18n/config';
import { localeRedirectPath, requestLocale } from './i18n/routing';

// Relative path until @qmath/server exports `./next` (see .factory/notes.md).
export const middleware = createPlaneMiddleware({
  plane: 'web',
  forward: (headers) => NextResponse.next({ request: { headers } }),
  maintenanceSource: postgrestMaintenanceSource({
    url: process.env['NEXT_PUBLIC_SUPABASE_URL'],
    anonKey: process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  }),
  intercept: (request) => {
    const url = new URL(request.url);
    const target = localeRedirectPath(url.pathname, url.search, request.headers.get('accept-language'));
    if (target === undefined) return undefined;
    return new Response(null, { status: 307, headers: { location: new URL(target, url).toString(), vary: 'Accept-Language' } });
  },
  requestHeaders: (request) => ({ [LOCALE_HEADER]: requestLocale(new URL(request.url).pathname) }),
  supabaseUrl: process.env['NEXT_PUBLIC_SUPABASE_URL'],
  reportOnly: process.env['QMATH_CSP_REPORT_ONLY'] === 'true',
  development: process.env.NODE_ENV === 'development',
});

// Lesson bundles, config JSON and framework assets skip the middleware: lessons must render with every backend down.
export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/|content/|config/|favicon\\.ico|health\\.json|robots\\.txt).*)'],
};
