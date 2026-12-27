import { examsApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => examsApi().listExerciseDraws(request, ctx, undefined));
