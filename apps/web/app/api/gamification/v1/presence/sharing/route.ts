import { gamificationApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const PUT = route((request, ctx) => gamificationApi().setCampusSharing(request, ctx, undefined));
