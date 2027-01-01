import { completeSignIn, createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { moveSignUpDetails } from '../../../features/account/details';
import { applySavedTheme } from '../../../features/account/profile-theme';
import { localeFromPath } from '../../../i18n/routing';

export const dynamic = 'force-dynamic';

/** OAuth, e-mail confirmation and invite links land here with a PKCE `code`; the session goes into HttpOnly cookies. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  // `next` carries the language of the page that sent the link; without one the middleware picks it.
  const next = params.get('next') ?? '';
  const locale = localeFromPath(next);
  const kind = next.includes('reset-password') ? 'reset' : next.includes('setup-mfa') ? 'confirmation' : 'sign-in';
  const failed = `${locale === undefined ? '' : `/${locale}`}/auth-link-error?kind=${kind}`;
  const target = await completeSignIn(createSessionClient(await cookies()), params, failed);
  if (target !== failed) {
    await moveSignUpDetails();
    await applySavedTheme();
  }
  // A relative Location keeps the host the browser used; nextUrl.origin can name another host (localhost vs 127.0.0.1) than the one holding the cookies.
  return new NextResponse(null, { status: 303, headers: { location: target } });
}
