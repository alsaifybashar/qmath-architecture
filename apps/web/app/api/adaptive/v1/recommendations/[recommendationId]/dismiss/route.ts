import { adaptiveApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ recommendationId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => adaptiveApi().dismissRecommendation(request, ctx, await params));
