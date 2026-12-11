import { contentApi, route } from '../../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ courseId: string; lessonId: string }> };

export const GET = route(async (request, ctx, { params }: Params) =>
  contentApi().getLesson(request, ctx, await params),
);
