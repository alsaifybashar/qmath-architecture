import { bearerToken, createSessionClient, createTokenVerifier, sessionAccessToken } from '@qmath/authz';
import { cookies } from 'next/headers';
import { MaintenanceChecker } from '@qmath/server';
import { route } from '@qmath/server/next';
import { createModuleDb, maintenanceSource } from '@qmath/modules';
import { createTutorStream } from '@qmath/modules/tutor/stream';

// api.md §5: SSE on the Node runtime in arn1 (vercel.json), 120 s for up to 60 s of generation (ADR-0032).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Ask = ReturnType<typeof createTutorStream>;
let ask: Ask | undefined;

/** Built on first use so `next build` needs no database or AWS settings. */
function tutorStream(): Ask {
  if (ask) return ask;
  const db = createModuleDb('tutor');
  ask = createTutorStream({
    db,
    maintenance: new MaintenanceChecker({ module: 'tutor', load: maintenanceSource(db, 'tutor') }),
    verifyToken: createTokenVerifier({ supabaseUrl: process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? '' }),
    accessToken: async (request) =>
      bearerToken(request.headers.get('authorization')) ?? (await sessionAccessToken(createSessionClient(await cookies()))),
  });
  return ask;
}

type Params = { params: Promise<{ conversationId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => tutorStream()(request, ctx, await params));
