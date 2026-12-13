import { route, tutorApi } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ messageId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => tutorApi().giveFeedback(request, ctx, await params));
