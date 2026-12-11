import { NextResponse, type NextRequest } from 'next/server';
import { sessionClient } from '../session';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  await (await sessionClient()).auth.signOut({ scope: 'local' });
  return NextResponse.redirect(new URL('/', request.nextUrl.origin), 303);
}
