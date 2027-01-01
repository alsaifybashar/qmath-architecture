import { contentApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ annotationId: string }> };

export const PUT = route(async (request, ctx, { params }: Params) => contentApi().putAnnotation(request, ctx, await params));
export const DELETE = route(async (request, ctx, { params }: Params) => contentApi().deleteAnnotation(request, ctx, await params));
