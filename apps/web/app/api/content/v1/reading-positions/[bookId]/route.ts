import { contentApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ bookId: string }> };

export const GET = route(async (request, ctx, { params }: Params) => contentApi().getReadingPosition(request, ctx, await params));
export const PUT = route(async (request, ctx, { params }: Params) => contentApi().putReadingPosition(request, ctx, await params));
