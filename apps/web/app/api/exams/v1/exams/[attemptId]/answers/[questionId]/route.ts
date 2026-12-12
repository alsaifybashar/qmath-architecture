import { examsApi, route } from '../../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ attemptId: string; questionId: string }> };

export const PUT = route(async (request, ctx, { params }: Params) => examsApi().saveExamAnswer(request, ctx, await params));
