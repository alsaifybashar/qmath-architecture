import { examsApi, route } from '../../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

type Params = { params: Promise<{ exerciseId: string }> };

export const GET = route(async (request, ctx, { params }: Params) => examsApi().listExerciseAttempts(request, ctx, await params));
export const POST = route(async (request, ctx, { params }: Params) => examsApi().submitExerciseAttempt(request, ctx, await params));
