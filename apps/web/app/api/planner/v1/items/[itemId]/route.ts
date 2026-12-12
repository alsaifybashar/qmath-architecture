import { plannerApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ itemId: string }> };

export const PATCH = route(async (request, ctx, { params }: Params) => plannerApi().updateItem(request, ctx, await params));
export const DELETE = route(async (request, ctx, { params }: Params) => plannerApi().deleteItem(request, ctx, await params));
