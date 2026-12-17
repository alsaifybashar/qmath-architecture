import { examsApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ attemptId: string }> };

export const GET = route(async (request, ctx, { params }: Params) => examsApi().getExamReview(request, ctx, await params));
