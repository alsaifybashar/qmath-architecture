import { route, tutorApi } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => tutorApi().getQuota(request, ctx, undefined));
