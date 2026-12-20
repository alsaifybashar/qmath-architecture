import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(): Promise<NextResponse> {
  await createSessionClient(await cookies()).auth.signOut({ scope: 'local' });
  return new NextResponse(null, { status: 303, headers: { location: '/' } });
}
