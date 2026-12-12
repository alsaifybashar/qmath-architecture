import { route, tutorApi } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ conversationId: string }> };

export const GET = route(async (request, ctx, { params }: Params) => tutorApi().getConversation(request, ctx, await params));
export const DELETE = route(async (request, ctx, { params }: Params) => tutorApi().deleteConversation(request, ctx, await params));
