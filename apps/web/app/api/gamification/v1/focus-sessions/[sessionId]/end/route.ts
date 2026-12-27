import { gamificationApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ sessionId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => gamificationApi().endFocusSession(request, ctx, await params));
