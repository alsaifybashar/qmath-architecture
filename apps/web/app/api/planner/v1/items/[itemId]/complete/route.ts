import { plannerApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ itemId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => plannerApi().completeItem(request, ctx, await params));
