import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  await createSessionClient(await cookies()).auth.signOut({ scope: 'local' });
  return NextResponse.redirect(new URL('/', request.nextUrl.origin), 303);
}
