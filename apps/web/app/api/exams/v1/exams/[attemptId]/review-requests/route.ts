import { examsApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ attemptId: string }> };

export const POST = route(async (request, ctx, { params }: Params) => examsApi().requestExamReview(request, ctx, await params));
