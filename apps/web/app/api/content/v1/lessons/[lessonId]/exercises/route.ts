import { contentApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ lessonId: string }> };

export const GET = route(async (request, ctx, { params }: Params) =>
  contentApi().listLessonExercises(request, ctx, await params),
);
