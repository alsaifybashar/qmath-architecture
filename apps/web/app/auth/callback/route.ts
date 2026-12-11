import { completeSignIn, createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

/** OAuth, e-mail confirmation and invite links land here with a PKCE `code`; the session goes into HttpOnly cookies. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const target = await completeSignIn(createSessionClient(await cookies()), searchParams);
  return NextResponse.redirect(new URL(target, origin), 303);
}
