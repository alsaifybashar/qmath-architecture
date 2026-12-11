import { contentApi, route } from '../../../api';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ courseId: string }> };

export const GET = route(async (request, ctx, { params }: Params) =>
  contentApi().getCourseOutline(request, ctx, await params),
);
