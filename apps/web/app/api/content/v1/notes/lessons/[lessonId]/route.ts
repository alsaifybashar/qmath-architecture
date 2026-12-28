import { contentApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ lessonId: string }> };

export const GET = route(async (request, ctx, { params }: Params) => contentApi().getLessonNote(request, ctx, await params));
export const PUT = route(async (request, ctx, { params }: Params) => contentApi().putLessonNote(request, ctx, await params));
