import { route, tutorApi } from '../../../../api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// api.md §5: the stream may run for 60 s of generation; the function gets 120 s.
export const maxDuration = 120;

type Params = { params: Promise<{ conversationId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => tutorApi().askTutor(request, ctx, await params));
