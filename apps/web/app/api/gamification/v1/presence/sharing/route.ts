import { gamificationApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => gamificationApi().getCampusSharing(request, ctx, undefined));
export const PUT = route((request, ctx) => gamificationApi().setCampusSharing(request, ctx, undefined));
