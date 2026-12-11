import { contentApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ lessonId: string }> };

export const PUT = route(async (request, ctx, { params }: Params) =>
  contentApi().putLessonProgress(request, ctx, await params),
);
