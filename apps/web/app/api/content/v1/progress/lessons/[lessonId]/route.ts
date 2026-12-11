import { contentApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ lessonId: string }> };

export const PUT = route(async (request, ctx, { params }: Params) =>
  contentApi().putLessonProgress(request, ctx, await params),
);
