import { NextResponse } from 'next/server';
import { createPlaneMiddleware } from '../../packages/server/dist/next/index.js';

// Relative path until @qmath/server exports `./next` (see .factory/notes.md). Admin routes are exempt from maintenance mode.
export const middleware = createPlaneMiddleware({
  plane: 'admin',
  forward: (headers) => NextResponse.next({ request: { headers } }),
  supabaseUrl: process.env['NEXT_PUBLIC_SUPABASE_URL'],
  reportOnly: process.env['QMATH_CSP_REPORT_ONLY'] === 'true',
  development: process.env.NODE_ENV === 'development',
});

export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/|favicon\\.ico|robots\\.txt).*)'],
};
