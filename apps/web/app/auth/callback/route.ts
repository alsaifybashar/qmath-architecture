import { completeSignIn, createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

/** OAuth, e-mail confirmation and invite links land here with a PKCE `code`; the session goes into HttpOnly cookies. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const target = await completeSignIn(createSessionClient(await cookies()), request.nextUrl.searchParams);
  // A relative Location keeps the host the browser used; nextUrl.origin can name another host (localhost vs 127.0.0.1) than the one holding the cookies.
  return new NextResponse(null, { status: 303, headers: { location: target } });
}
