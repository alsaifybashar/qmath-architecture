import { safeNextPath } from '@qmath/authz';
import { NextResponse, type NextRequest } from 'next/server';
import { sessionClient } from '../session';

export const dynamic = 'force-dynamic';

/** OAuth, e-mail confirmation and invite links land here with a PKCE `code`; the session goes into HttpOnly cookies. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  if (code !== null) {
    const { error } = await (await sessionClient()).auth.exchangeCodeForSession(code);
    if (error === null) return NextResponse.redirect(new URL(safeNextPath(searchParams.get('next')), origin), 303);
  }
  return NextResponse.redirect(new URL('/?auth=failed', origin), 303);
}
