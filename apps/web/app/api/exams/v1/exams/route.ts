import { examsApi, route } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => examsApi().listExams(request, ctx, undefined));
export const POST = route((request, ctx) => examsApi().startExam(request, ctx, undefined));
